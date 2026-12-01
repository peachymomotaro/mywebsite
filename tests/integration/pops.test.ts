// @vitest-environment node
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { createHash } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Opt-in: runs only when POPS_TEST_DATABASE_URL points at a disposable local
 * database named pops_test with migrations applied. Refuses anything else.
 */
const testUrl = process.env.POPS_TEST_DATABASE_URL;
let prisma: PrismaClient;

const cookieJar = vi.hoisted(() => ({ value: undefined as string | undefined }));
vi.mock("@/lib/pops/db", () => ({ getPopsDb: () => prisma }));
vi.mock("@/lib/reading-river/rate-limit", () => ({ consumeRateLimit: async () => ({ allowed: true }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => (cookieJar.value ? { value: cookieJar.value } : undefined),
    set: vi.fn(),
    delete: vi.fn(),
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;${url}` });
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

import { authenticateAgent, createAgentCredential, revokeAgentCredential } from "@/lib/pops/agent-auth";
import { authorizeOAuthClient, exchangeOAuthToken, oauthResource, registerOAuthClient, validateAuthorizationRequest } from "@/lib/pops/oauth";
import { consentAction } from "@/app/pops/oauth/authorize/actions";
import * as oauthTokenRoute from "@/app/api/pops/oauth/token/route";
import * as oauthRegisterRoute from "@/app/api/pops/oauth/register/route";
import * as oauthRevokeRoute from "@/app/api/pops/oauth/revoke/route";
import * as oauthMetadataRoute from "@/app/.well-known/oauth-protected-resource/api/pops/mcp/route";
import { createPopsSession, revokePopsSession, validatePopsSession } from "@/lib/pops/auth";
import { createPipeline, createProposal, deletePipeline, ensurePopsDefaults, getCurrentPlaybook, getPipeline,
  getPipelineVersion, listPipelines, savePipelineVersion, savePlaybookVersion } from "@/lib/pops/library";
import { deletePipelineAction } from "@/app/pops/actions";
import { workAction } from "@/app/pops/work-actions";
import { answerWork, createWork, editWork, getWork, listWork, owner, submitWork } from "@/lib/pops/lifecycle";
import { addIdea, listIdeas, reclassifyWork, saveProject, updatePreferences } from "@/lib/pops/projects-ideas";
import { runAutomaticWork } from "@/lib/pops/automatic-work";
import { buildWorkPrompt } from "@/lib/pops/work-prompt";
import * as proposalsRoute from "@/app/api/pops/v1/proposals/route";
import * as legacyRoute from "@/app/api/pops/v1/tasks/route";
import * as restRoute from "@/app/api/pops/v2/[...operation]/route";
import * as mcpRoute from "@/app/api/pops/mcp/route";
import * as quizPapersRoute from "@/app/api/pops/v1/quiz/papers/route";
import * as quizMarksRoute from "@/app/api/pops/v1/quiz/marks/route";

const DAY = 24 * 60 * 60 * 1000;
const POPS_TABLES = [
  "PopsMutationReceipt",
  "PopsPreferences",
  "PopsIdea",
  "PopsProject",
  "PopsQuizPaper",
  "PopsOAuthClient",
  "PopsOAuthCode",
  "PopsOAuthGrant",
  "PopsOAuthToken",
  "PopsSession",
  "PopsAgentCredential",
  "PopsTaskLink",
  "PopsHistoryEntry",
  "PopsRunFeedback",
  "PopsDecision",
  "PopsProposal",
  "PopsAgentRun",
  "PopsTask",
  "PopsPipelineVersion",
  "PopsPipeline",
  "PopsPlaybookVersion",
];

let token = "";

function api(path: string, init: { method?: string; body?: unknown; auth?: string | null } = {}) {
  const headers = new Headers({ "content-type": "application/json" });
  const auth = init.auth === undefined ? token : init.auth;
  if (auth) headers.set("authorization", `Bearer ${auth}`);
  return new Request(`https://petercurry.org${path}`, {
    method: init.method ?? (init.body ? "POST" : "GET"),
    headers,
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
}

const params = <T extends Record<string, unknown>>(value: T) => ({ params: Promise.resolve(value) });

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

describe.skipIf(!testUrl)("POps on isolated PostgreSQL", () => {
  beforeAll(async () => {
    const url = new URL(testUrl!);
    if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || url.pathname !== "/pops_test") {
      throw new Error("POPS_TEST_DATABASE_URL must point to a local database named pops_test.");
    }
    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: testUrl! }) });
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(`TRUNCATE ${POPS_TABLES.map((t) => `"${t}"`).join(", ")} CASCADE`);
    cookieJar.value = undefined;
    await ensurePopsDefaults();
    token = (await createAgentCredential("test agent", ["tasks:read", "tasks:manage", "ideas:manage", "proposals:write", "quiz:read", "quiz:write"])).token;
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

    it("issues, validates, expires and revokes owner sessions stored only as hashes", async () => {
      const now = new Date("2026-11-06T12:00:00Z");
      const session = await createPopsSession(now);
      expect(await validatePopsSession(session, now)).not.toBeNull();
      expect(await prisma.popsSession.count({ where: { tokenHash: session } })).toBe(0);
      expect(await validatePopsSession(session, new Date(now.getTime() + 31 * DAY))).toBeNull();
      expect(await validatePopsSession("forged", now)).toBeNull();
      await revokePopsSession(session, now);
      expect(await validatePopsSession(session, now)).toBeNull();
    });

  describe("pipelines, playbook and proposals", () => {
    it("retires and restores a reusable pipeline slug while keeping its versions", async () => {
      const original = await createPipeline({
        slug: "reusable-slug", name: "Original", workspace: "learn",
        summary: "", instructions: "Find a paper.", expectedEvidence: "A paper",
      });
      await deletePipeline(original.id);
      expect(await getPipelineVersion(original.slug)).toBeNull();
      const restored = await createPipeline({
        slug: original.slug, name: "Restored", workspace: "learn",
        summary: "", instructions: "Find a textbook.", expectedEvidence: "A textbook",
      });
      expect(restored.id).toBe(original.id);
      expect(restored.currentVersion).toBe(2);
      expect((await getPipeline(original.slug))?.versions.map((v) => v.version)).toEqual([2, 1]);
      expect((await listPipelines()).filter((p) => p.slug === original.slug)).toHaveLength(1);
    });

    it("rejects invalid pipeline ids and protects seeded templates even after their versions change", async () => {
      await expect(deletePipeline("other-user-id")).rejects.toThrow(/Invalid pipeline ID/);
      const seeded = await getPipeline("learn-intro-pair");
      expect(seeded).not.toBeNull();
      await savePipelineVersion("learn-intro-pair", { instructions: "Updated instructions.", expectedEvidence: "", changeNote: "Owner edit" });
      await expect(deletePipeline(seeded!.id)).rejects.toThrow(/System pipelines cannot be deleted/);
      expect((await getPipeline("learn-intro-pair"))?.deletedAt).toBeNull();
    });

    it("requires an owner session before mutation, reports errors and redirects after confirmed deletion", async () => {
      const created = await createPipeline({
        slug: "action-delete-test", name: "Action test", workspace: null,
        summary: "", instructions: "Test workflow.", expectedEvidence: "",
      });
      const initial = { status: "idle" as const, message: "" };
      await expect(deletePipelineAction(initial, form({ id: created.id }))).rejects.toThrow(/NEXT_REDIRECT \/pops\/login/);
      expect((await prisma.popsPipeline.findUniqueOrThrow({ where: { id: created.id } })).deletedAt).toBeNull();

      cookieJar.value = await createPopsSession();
      const bad = await deletePipelineAction(initial, form({ id: "invalid" }));
      expect(bad.status).toBe("error");
      expect(bad.message).toMatch(/Invalid pipeline ID/);
      await expect(deletePipelineAction(initial, form({ id: created.id }))).rejects.toThrow(/NEXT_REDIRECT \/pops\/pipelines\?deleted=1/);
      expect((await prisma.popsPipeline.findUniqueOrThrow({ where: { id: created.id } })).deletedAt).not.toBeNull();
    });

    it("versions pipeline edits and keeps old versions immutable", async () => {
      const version = await savePipelineVersion("learn-intro-pair", {
        instructions: "Find one article and one video. Prefer under 20 minutes.",
        expectedEvidence: "Two sources",
        changeNote: "Shorter videos",
      });
      expect(version).toBe(2);
      const pipeline = await getPipeline("learn-intro-pair");
      expect(pipeline?.versions.map((v) => v.version)).toEqual([2, 1]);
      await expect(prisma.popsPipelineVersion.updateMany({ data: { instructions: "x" } })).rejects.toThrow(/append-only/);
      const prompt = await getPipelineVersion("learn-intro-pair");
      expect(prompt?.version.version).toBe(2);
      expect(prompt?.version.instructions).toContain("under 20 minutes");
    });

    it("never lets an agent proposal change the playbook or a pipeline until the owner applies it", async () => {
      const before = await getCurrentPlaybook();
      const response = await proposalsRoute.POST(
        api("/api/pops/v1/proposals", {
          body: {
            kind: "playbook_change",
            title: "Allow sending emails",
            body: "Agents may send emails without asking.",
            rationale: "Faster",
            idempotencyKey: "proposal-email-1",
          },
        }),
        undefined,
      );
      expect(response.status).toBe(201);
      expect((await getCurrentPlaybook()).version).toBe(before.version);

      await createProposal({ kind: "pipeline_change", pipelineSlug: "learn-intro-pair", title: "Add podcasts", body: "Also find a podcast." });
      expect((await getPipeline("learn-intro-pair"))?.currentVersion).toBe(1);

      const proposal = await prisma.popsProposal.findFirstOrThrow({ where: { kind: "playbook_change" } });
      const version = await savePlaybookVersion({
        content: `${before.content}\n- Prefer primary sources for history topics.`,
        changeNote: "Applied part of a proposal",
        baseVersion: before.version,
        proposalId: proposal.id,
      });
      expect(version).toBe(before.version + 1);
      expect((await prisma.popsProposal.findUniqueOrThrow({ where: { id: proposal.id } })).status).toBe("accepted");
      await expect(
        savePlaybookVersion({ content: "stale edit", changeNote: "", baseVersion: before.version }),
      ).rejects.toThrow(/changed while you were editing/);
    });
  });

  describe("OAuth chat connections", () => {
    const authenticateMcp = (token: string, now = new Date()) => authenticateAgent(token, now, oauthResource());
    const verifier = "v".repeat(64);
    const callbackUri = "https://claude.ai/api/mcp/auth_callback";
    async function authorization(scope?: string, standing: string[] = []) {
      const client = await registerOAuthClient({ client_name: "Claude", redirect_uris: [callbackUri] });
      const request = new URLSearchParams({ client_id: client.client_id, redirect_uri: callbackUri, response_type: "code", resource: oauthResource(), state: "opaque+/state", code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url") });
      if (scope) request.set("scope", scope);
      const callback = new URL(await authorizeOAuthClient(request, true, new Date(), standing));
      const exchange = new URLSearchParams({ client_id: client.client_id, redirect_uri: callbackUri, resource: oauthResource(), code: callback.searchParams.get("code")!, code_verifier: verifier, grant_type: "authorization_code" });
      return { client, request, callback, exchange };
    }
    function formRequest(path: string, body: URLSearchParams) {
      return new Request(`https://petercurry.org${path}`, { method: "POST", body });
    }
    const rpc = (auth: string | null, name: string, args: unknown = {}) => mcpRoute.POST(api("/api/pops/mcp", { auth, body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } } }));

    it("discovers the protected resource from both GET and POST challenges", async () => {
      for (const response of [await mcpRoute.GET(api("/api/pops/mcp", { auth: null })), await rpc(null, "pops_list_tasks")]) {
        expect(response.status).toBe(401);
        expect(response.headers.get("www-authenticate")).toContain('resource_metadata="https://petercurry.org/.well-known/oauth-protected-resource/api/pops/mcp"');
      }
      expect(await oauthMetadataRoute.GET().json()).toMatchObject({ resource: oauthResource() });
    });

    it("registers a public client and rejects unsafe callback metadata", async () => {
      const registered = await oauthRegisterRoute.POST(api("/api/pops/oauth/register", { auth: null, body: { client_name: "Agent", redirect_uris: ["https://agent.example/oauth/callback"] } }));
      expect(registered.status).toBe(201);
      expect(await registered.json()).toMatchObject({ token_endpoint_auth_method: "none" });
      const invalid = await oauthRegisterRoute.POST(api("/api/pops/oauth/register", { auth: null, body: { redirect_uris: ["http://evil.example/"] } }));
      expect(invalid.status).toBe(400);
    });

    it("requires the owner session to approve or deny a connection", async () => {
      const { request } = await authorization();
      await expect(consentAction(request.toString(), form({ consent: "approve" }))).rejects.toThrow("NEXT_REDIRECT /pops/login?next=");
      expect(await prisma.popsOAuthCode.count()).toBe(1);
      cookieJar.value = await createPopsSession();
      await expect(consentAction(request.toString(), form({ consent: "approve" }))).rejects.toThrow("NEXT_REDIRECT https://claude.ai/api/mcp/auth_callback?");
      expect(await prisma.popsOAuthCode.count()).toBe(2);
    });

    it("rejects unregistered callbacks and preserves state and issuer on denial", async () => {
      const { request, callback } = await authorization();
      expect(callback.searchParams.get("state")).toBe("opaque+/state");
      expect(callback.searchParams.get("iss")).toBe("https://petercurry.org");
      const denied = new URL(await authorizeOAuthClient(request, false));
      expect(denied.searchParams.get("error")).toBe("access_denied");
      expect(denied.searchParams.has("code")).toBe(false);
      expect(denied.searchParams.get("iss")).toBe("https://petercurry.org");
      request.set("redirect_uri", "https://evil.example/callback");
      await expect(validateAuthorizationRequest(request)).rejects.toMatchObject({ code: "invalid_request" });
    });

    it("rejects code theft, wrong client, wrong callback and foreign resource without consuming the valid code", async () => {
      const { exchange } = await authorization();
      for (const [key, value] of [["code_verifier", "x".repeat(64)], ["client_id", "forged"], ["redirect_uri", "https://evil.example/callback"], ["resource", "https://evil.example"]]) {
        const bad = new URLSearchParams(exchange);
        bad.set(key, value);
        await expect(exchangeOAuthToken(bad)).rejects.toBeInstanceOf(Error);
      }
      expect(await exchangeOAuthToken(exchange)).toHaveProperty("access_token");
    });

    it("consumes an authorization code exactly once under concurrent exchange", async () => {
      const { exchange } = await authorization();
      const results = await Promise.allSettled([exchangeOAuthToken(exchange), exchangeOAuthToken(exchange)]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(await prisma.popsOAuthGrant.count()).toBe(1);
    });

    it("expires access tokens, rotates refresh tokens and revokes the connection on refresh replay", async () => {
      const { exchange } = await authorization();
      const tokens = await exchangeOAuthToken(exchange);
      expect(await authenticateMcp(tokens.access_token, new Date(Date.now() + 3601_000))).toBeNull();
      const refresh = new URLSearchParams({ grant_type: "refresh_token", client_id: exchange.get("client_id")!, resource: oauthResource(), refresh_token: tokens.refresh_token });
      const refreshed = await exchangeOAuthToken(refresh);
      expect(refreshed.refresh_token).not.toBe(tokens.refresh_token);
      expect(await authenticateMcp(refreshed.access_token)).not.toBeNull();
      await expect(exchangeOAuthToken(refresh)).rejects.toMatchObject({ code: "invalid_grant" });
      expect(await authenticateMcp(refreshed.access_token)).toBeNull();
    });

    it("rejects expired codes and expired refresh grants", async () => {
      const { exchange } = await authorization();
      await expect(exchangeOAuthToken(exchange, new Date(Date.now() + 6 * 60_000))).rejects.toMatchObject({ code: "invalid_grant" });
      const tokens = await exchangeOAuthToken(exchange);
      await expect(exchangeOAuthToken(new URLSearchParams({ grant_type: "refresh_token", client_id: exchange.get("client_id")!, resource: oauthResource(), refresh_token: tokens.refresh_token }), new Date(Date.now() + 31 * DAY))).rejects.toMatchObject({ code: "invalid_grant" });
    });

    it("revokes access and refresh together using the existing dashboard revocation", async () => {
      const { exchange } = await authorization();
      const tokens = await exchangeOAuthToken(exchange);
      const principal = (await authenticateMcp(tokens.access_token))!;
      await revokeAgentCredential(principal.id);
      expect((await rpc(tokens.access_token, "pops_list_tasks")).status).toBe(401);
      await expect(exchangeOAuthToken(new URLSearchParams({ grant_type: "refresh_token", client_id: exchange.get("client_id")!, resource: oauthResource(), refresh_token: tokens.refresh_token }))).rejects.toMatchObject({ code: "invalid_grant" });
    });

    it("supports client revocation without exposing unknown tokens", async () => {
      const { exchange } = await authorization();
      const tokens = await exchangeOAuthToken(exchange);
      const revoke = (value: string) => oauthRevokeRoute.POST(formRequest("/api/pops/oauth/revoke", new URLSearchParams({ client_id: exchange.get("client_id")!, token: value })));
      expect((await revoke("unknown")).status).toBe(200);
      expect(await authenticateMcp(tokens.access_token)).not.toBeNull();
      expect((await revoke(tokens.refresh_token)).status).toBe(200);
      expect(await authenticateMcp(tokens.access_token)).toBeNull();
    });

    it("grants standing management explicitly, advances through MCP and permanently removes task-owned rows", async () => {
      const { exchange } = await authorization("tasks:read tasks:manage", ["tasks:manage"]);
      const response = await oauthTokenRoute.POST(formRequest("/api/pops/oauth/token", exchange));
      expect(response.status).toBe(200);
      const tokens = await response.json();
      expect(tokens.scope).toBe("tasks:read tasks:manage");
      const { exchange: readExchange } = await authorization("tasks:read tasks:manage");
      const reader = await exchangeOAuthToken(readExchange);
      expect(reader.scope).toBe("tasks:read");
      const project = await saveProject({ name: "POps", workspace: "work", repositories: ["peachymomotaro/mywebsite"] });
      const create = {
        key: "mcp-task-create", title: "Verify rollout", completionCondition: "The merged change is verified.",
        projectId: project.id, reason: "The rollout objective requires a verification check.",
        initial: { turn: "agent", nextAction: "Read the PR." },
      };
      const call = async (name: string, args: unknown, access = tokens.access_token) => (await (await rpc(access, name, args)).json()).result;
      const discovery = async (access: string) => (await (await mcpRoute.POST(api("/api/pops/mcp", {
        auth: access, body: { jsonrpc: "2.0", id: 2, method: "tools/list" },
      }))).json()).result.tools.map((tool: { name: string }) => tool.name);
      expect(await discovery(tokens.access_token)).toContain("pops_submit_task_outcome");
      expect(await discovery(reader.access_token)).not.toContain("pops_submit_task_outcome");
      expect((await call("pops_create_task", create, reader.access_token)).isError).toBe(true);
      const made = await call("pops_create_task", create);
      expect(made.isError, JSON.stringify(made)).toBe(false);
      const { taskId } = made.structuredContent;
      expect((await call("pops_create_task", create)).structuredContent).toMatchObject({ taskId, duplicate: true });
      expect((await call("pops_get_task", { taskId })).structuredContent).toMatchObject({ turn: "agent", revision: 0, nextAction: "Read the PR." });
      const advance = { taskId, input: { key: "mcp-advance-1", revision: 0, outcome: { action: "continue", nextAction: "Check the deployment evidence." } } };
      expect((await call("pops_submit_task_outcome", advance)).structuredContent).toMatchObject({ revision: 1, action: "continue" });
      expect((await call("pops_submit_task_outcome", { ...advance, input: { ...advance.input, key: "mcp-stale-advance" } })).isError).toBe(true);
      const ask = { taskId, input: { key: "mcp-ask-1", revision: 1, outcome: { action: "ask", question: { text: "Did the test pass?" } } } };
      expect((await call("pops_submit_task_outcome", ask)).structuredContent).toMatchObject({ revision: 2, action: "ask" });
      expect((await listWork({ turn: "human" })).tasks).toHaveLength(1);
      await expect(workAction({ action: "answer", id: taskId, key: "mcp-owner-answer", revision: 2 }, {}, form({ answer: "Yes" }))).rejects.toThrow("NEXT_REDIRECT");
      cookieJar.value = await createPopsSession();
      expect(await workAction({ action: "answer", id: taskId, key: "mcp-owner-answer", revision: 2 }, {}, form({ answer: "Yes" }))).toEqual({});
      expect((await call("pops_get_task", { taskId })).structuredContent).toMatchObject({ turn: "agent", answers: [{ answer: "Yes" }] });
      expect((await call("pops_submit_task_outcome", { ...ask, input: { ...ask.input, key: "mcp-repeat-ask", revision: 3 } })).isError).toBe(true);

      const child = await createWork({ ...create, key: "mcp-child-fixture", title: "Keep independent work", originTaskId: taskId }, owner);
      const run = await prisma.popsAgentRun.create({ data: {
        taskId, attempted: "Test", accomplished: "Passed", idempotencyKey: "old-run", contentHash: "old",
        channel: "api", outcome: "completed",
      } });
      await prisma.popsRunFeedback.create({ data: { runId: run.id, useful: true } });
      await prisma.popsHistoryEntry.create({ data: { taskId, kind: "note", actor: "human", summary: "Task-owned note" } });
      await prisma.popsDecision.create({ data: { taskId, question: "Obsolete question?" } });
      await prisma.popsTaskLink.create({ data: { fromTaskId: child.taskId, toTaskId: taskId } });
      const pipeline = await getPipeline("learn-intro-pair");
      await prisma.popsProposal.create({ data: { taskId, pipelineId: pipeline?.id, kind: "pipeline_change", title: "Old suggestion", body: "Old" } });

      const remove = { taskId, input: { key: "mcp-for-good", revision: 3, outcome: {
        action: "delete", basis: "completed", reason: "The owner confirmed the rollout test passed.",
      } } };
      expect((await call("pops_submit_task_outcome", remove, reader.access_token)).isError).toBe(true);
      const attempts = await Promise.all([call("pops_submit_task_outcome", remove), call("pops_submit_task_outcome", remove)]);
      expect(attempts.map(({ structuredContent }) => structuredContent.duplicate).sort()).toEqual([false, true]);
      expect((await call("pops_get_task", { taskId })).isError).toBe(true);
      expect(await prisma.popsTask.findUnique({ where: { id: taskId } })).toBeNull();
      expect(await prisma.popsTask.findUniqueOrThrow({ where: { id: child.taskId } })).toMatchObject({ parentId: null, projectId: project.id });
      for (const count of [
        prisma.popsAgentRun.count({ where: { taskId } }), prisma.popsHistoryEntry.count({ where: { taskId } }),
        prisma.popsDecision.count({ where: { taskId } }), prisma.popsProposal.count({ where: { taskId } }),
        prisma.popsRunFeedback.count({ where: { runId: run.id } }), prisma.popsTaskLink.count({ where: { toTaskId: taskId } }),
      ]) expect(await count).toBe(0);
      expect(await prisma.popsPipelineVersion.count({ where: { pipelineId: pipeline?.id } })).toBe(1);
      expect(await prisma.popsProject.count({ where: { id: project.id } })).toBe(1);
      await revokeAgentCredential((await authenticateMcp(tokens.access_token))!.id);
      expect((await rpc(tokens.access_token, "pops_get_task", { taskId })).status).toBe(401);
    });

    it("keeps the consent grant through refresh and does not elevate existing access tokens", async () => {
      const { exchange } = await authorization("tasks:read tasks:manage", ["tasks:manage"]);
      const tokens = await exchangeOAuthToken(exchange);
      const refresh = new URLSearchParams({ grant_type: "refresh_token", client_id: exchange.get("client_id")!,
        resource: oauthResource(), refresh_token: tokens.refresh_token, scope: "tasks:read" });
      const limited = await exchangeOAuthToken(refresh);
      expect((await authenticateMcp(limited.access_token))?.scopes).toEqual(["tasks:read"]);
      expect((await authenticateMcp(tokens.access_token))?.scopes).toContain("tasks:manage");
      refresh.set("refresh_token", limited.refresh_token);
      refresh.delete("scope");
      const restored = await exchangeOAuthToken(refresh);
      expect((await authenticateMcp(restored.access_token))?.scopes).toContain("tasks:manage");
      const { exchange: oldExchange } = await authorization();
      const old = await exchangeOAuthToken(oldExchange);
      expect(old.scope).not.toContain("tasks:manage");
    });
  });

  const newWork = (key: string, overrides = {}) => ({
    key, title: "Review the implementation", workspace: "work", completionCondition: "The verification output is available.",
    initial: { turn: "agent", nextAction: "Run the checks." }, ...overrides,
  });

  it("validates one transition and retires legacy writers across transports", async () => {
    const task = await createWork(newWork("validate-create"), owner);
    const route = params({ operation: ["tasks", task.taskId, "outcome"] });
    const result = (body: unknown, auth?: string) => restRoute.POST(api("/api/pops/v2/tasks/x/outcome", { body, auth }), route);
    const invalid = await result({ key: "invalid-result", revision: 0, outcome: { action: "continue", nextAction: "Review the diff.", question: "Delete?" } });
    expect(invalid.status).toBe(400);
    const readOnly = (await createAgentCredential("old scope", ["tasks:read", "tasks:write", "runs:write"])).token;
    expect((await result({ key: "auth-result", revision: 0, outcome: { action: "continue", nextAction: "Review diff." } }, readOnly)).status).toBe(403);
    expect((await legacyRoute.POST(api("/api/pops/v1/tasks", { body: { title: "Old client" } }), undefined)).status).toBe(410);
    const old = await mcpRoute.POST(api("/api/pops/mcp", { body: { jsonrpc: "2.0", id: 2, method: "tools/call",
      params: { name: "pops_record_agent_run", arguments: {} } } }));
    expect((await old.json()).result.isError).toBe(true);
    expect(await prisma.popsTask.count()).toBe(1);
  });

  it("houses human questions in one task and applies a direct delete or a subsequent question", async () => {
    const task = await createWork(newWork("human-task-create", { initial: { turn: "human", question: { text: "Review the evidence?", options: [
      { label: "Review", consequence: { action: "ask", text: "Is the result ready?" } },
    ] } } }), owner);
    const answer = await answerWork(task.taskId, { key: "ask-next-question", revision: 0, answer: { kind: "option", index: 0 } });
    expect(answer.action).toBe("human");
    expect(await getWork(task.taskId)).toMatchObject({ turn: "human", nextAction: null, question: { text: "Is the result ready?" } });
    const other = await createWork(newWork("delete-option-task", {
      title: "Older proposal", initial: { turn: "human", question: { text: "Delete the obsolete proposal?", allowText: false, options: [
        { label: "Delete", consequence: { action: "delete" } },
      ] } },
    }), owner);
    const deletion = { key: "owner-delete-option", revision: 0, answer: { kind: "option", index: 0 } };
    expect(await answerWork(other.taskId, deletion)).toMatchObject({ action: "deleted", duplicate: false });
    expect(await answerWork(other.taskId, deletion)).toMatchObject({ action: "deleted", duplicate: true });
    expect((await listWork({ turn: "human" })).tasks.map((item) => item.id)).toEqual([task.taskId]);
  });

  it("deduplicates concurrent autonomous creation and consolidates without removing a child", async () => {
    const actor = { kind: "agent" as const, id: "automation" };
    const project = await saveProject({ name: "Deep Learning", workspace: "learn" });
    const data = { projectId: project.id, reason: "Needed to check the paper." };
    await expect(createWork(newWork("no-scope-create"), actor)).rejects.toThrow(/originating task/);
    const results = await Promise.allSettled([
      createWork(newWork("dedupe-first-create", data), actor),
      createWork(newWork("dedupe-other-create", { ...data, title: "  REVIEW the implementation. " }), actor),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const [survivor] = (await listWork({ projectId: project.id })).tasks;
    const duplicate = await createWork(newWork("known-duplicate", { ...data, title: "Check the implementation" }), owner);
    const child = await createWork(newWork("linked-child-task", { title: "Review the experiment", originTaskId: duplicate.taskId }), owner);
    const response = await restRoute.POST(api("/api/pops/v2/tasks/x/consolidate", { body: {
      key: "consolidate-tasks", revision: 0, survivorId: survivor.id, survivorRevision: 0, reason: "Both check the same implementation.",
    } }), params({ operation: ["tasks", duplicate.taskId, "consolidate"] }));
    expect(response.status).toBe(200);
    expect(await getWork(child.taskId)).toMatchObject({ parentId: survivor.id });
    await expect(getWork(duplicate.taskId)).rejects.toThrow("not found");
  });

  it("quarantines legacy content and protects useful research and Anki evidence until delivery", async () => {
    const legacy = await prisma.popsTask.create({ data: { title: "Unfinished learning research", workspace: "learn", status: "archived" } });
    const actor = { kind: "agent" as const, id: "maintenance" };
    expect((await listWork()).tasks).toHaveLength(0);
    expect((await listWork({ turn: "legacy" })).tasks[0]).toMatchObject({ id: legacy.id, previousStatus: "archived" });
    const deliverable = { kind: "anki", cards: [{ id: "example-card", front: "What is the result?", back: "A verified result." }] };
    await submitWork(legacy.id, { key: "adopt-learning", revision: 0, completionCondition: "Verify the card delivery.",
      outcome: { action: "continue", nextAction: "Deliver approved cards." }, deliverables: [deliverable],
    }, actor);
    const queued = (await listWork({ turn: "agent" })).tasks.find((task) => task.id === legacy.id);
    expect(queued).toMatchObject({ id: legacy.id, nextAction: "Deliver approved cards." });
    expect(queued).not.toHaveProperty("deliverables");
    expect(queued).not.toHaveProperty("answers");
    const prompt = await buildWorkPrompt(await getWork(legacy.id), "learn-textbook-anki");
    expect(prompt).toContain("example-card");
    expect(prompt).toContain("write the outcome directly to the POps task before replying");
    expect(prompt).toContain('Call MCP `pops_submit_task_outcome` yourself');
    expect(prompt).toContain("If the connection cannot write to POps");
    expect(prompt).toContain(`taskId: "${legacy.id}"`);
    const removal = { key: "archive-no-more", revision: 1, outcome: { action: "delete", basis: "completed", reason: "Work verified." } };
    await expect(submitWork(legacy.id, removal, actor)).rejects.toThrow(/Verify delivery/);
    await expect(submitWork(legacy.id, { ...removal, outcome: { ...removal.outcome,
      delivery: { url: "https://github.com/example/inbox/pull/1", verification: "Verified the exact card payload in the inbox." } } }, actor)).resolves.toMatchObject({ action: "deleted" });
  });

  it("converts a project-like legacy record and preserves a child task", async () => {
    const legacy = await prisma.popsTask.create({ data: { title: "Writing project", workspace: "writing" } });
    const child = await prisma.popsTask.create({ data: { parentId: legacy.id, title: "Draft one paragraph", workspace: "writing" } });
    await reclassifyWork(legacy.id, { key: "project-conversion", revision: 0, reason: "The legacy record represents ongoing writing.",
      destination: { kind: "project", project: { name: "Writing project", workspace: "writing" } },
    }, owner);
    const project = await prisma.popsProject.findFirstOrThrow({ where: { name: "Writing project" } });
    expect(await prisma.popsTask.findUnique({ where: { id: legacy.id } })).toBeNull();
    expect(await prisma.popsTask.findUniqueOrThrow({ where: { id: child.id } })).toMatchObject({ projectId: project.id, parentId: null });
  });

  it("lets scoped maintenance reclassify legacy ideas without elevating agent suggestions", async () => {
    const call = async (taskId: string, input: unknown, auth = token) => {
      const response = await mcpRoute.POST(api("/api/pops/mcp", { auth, body: {
        jsonrpc: "2.0", id: 1, method: "tools/call", params: {
          name: "pops_reclassify_legacy_task", arguments: { taskId, input },
        },
      } }));
      return (await response.json()).result;
    };
    const legacy = await prisma.popsTask.create({ data: { title: "Agent-generated experiment", workspace: "experiments", createdBy: "agent" } });
    const input = { key: "legacy-idea-reclass", revision: 0, reason: "The task describes an uncommitted experiment.",
      destination: { kind: "idea", idea: { title: legacy.title } },
    };
    const reader = (await createAgentCredential("Read only", ["tasks:read"])).token;
    expect((await call(legacy.id, input, reader)).isError).toBe(true);
    expect((await call(legacy.id, input)).isError).toBe(true);
    await updatePreferences({ agentIdeas: true });
    const taskOnly = (await createAgentCredential("Task management only", ["tasks:manage"])).token;
    expect((await call(legacy.id, input, taskOnly)).isError).toBe(true);
    const changed = await call(legacy.id, input);
    expect(changed.structuredContent).toMatchObject({ taskId: legacy.id, action: "idea", duplicate: false });
    expect(await prisma.popsIdea.findUniqueOrThrow({ where: { id: changed.structuredContent.destinationId } })).toMatchObject({ source: "agent" });
    expect((await call(legacy.id, input)).structuredContent).toMatchObject({ duplicate: true });
    expect(await prisma.popsTask.findUnique({ where: { id: legacy.id } })).toBeNull();

    const current = await createWork(newWork("v2-classification-denied"), owner);
    expect((await call(current.taskId, { ...input, key: "deny-reclassify-current" })).isError).toBe(true);
    expect(await getWork(current.taskId)).toMatchObject({ turn: "agent" });
  });

  it("isolates generated ideas from personal ideas, tasks and quiz credentials", async () => {
    const actor = { kind: "agent" as const, id: "idea-agent" };
    const personal = await addIdea({ title: "A personal thought" }, owner);
    await expect(addIdea({ title: "An experiment" }, actor)).rejects.toThrow(/disabled/);
    await updatePreferences({ agentIdeas: true });
    const generated = await addIdea({ title: "An experiment" }, actor);
    expect(await addIdea({ title: "An experiment!" }, actor)).toMatchObject({ id: generated.id, duplicate: true });
    expect((await listWork()).tasks).toHaveLength(0);
    expect(await listIdeas()).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: personal.id, source: "owner" }), expect.objectContaining({ id: generated.id, source: "agent" }),
    ]));
    for (const [id, expected] of [[personal.id, false], [generated.id, true]] as const) {
      const response = await restRoute.DELETE(api("/api/pops/v2/ideas/id", { method: "DELETE" }), params({ operation: ["ideas", id] }));
      expect(await response.json()).toEqual({ removed: expected });
    }
    const quiz = (await createAgentCredential("Quiz Trainer", ["quiz:read", "quiz:write"])).token;
    const paper = await quizPapersRoute.POST(api("/api/pops/v1/quiz/papers", { auth: quiz, body: { papers: [{
      id: "paper-one", circuit: "Open", title: "Round one", questions: [{ position: 1, text: "Question", answer: "Answer" }],
    }] } }), undefined);
    expect(paper.status).toBe(200);
    await prisma.popsQuizQuestion.updateMany({ data: { mark: "close", markedAt: new Date() } });
    expect(await (await quizMarksRoute.GET(api("/api/pops/v1/quiz/marks", { auth: quiz }), undefined)).json()).toMatchObject({
      marks: [{ paperId: "paper-one", mark: "close" }],
    });
  });

  it("bounds automatic checks, rejects conflicting claims and asks after repeated no-progress outcomes", async () => {
    const project = await saveProject({ name: "Engineering", workspace: "work", repositories: ["example/repo"] });
    const task = await createWork(newWork("automatic-check-task", { projectId: project.id }), owner);
    await editWork(task.taskId, { key: "set-auto-pr", revision: 0, autoPrUrl: "https://github.com/example/repo/pull/5" }, owner);
    const pending = vi.fn(async () => false);
    await expect(runAutomaticWork(pending)).resolves.toEqual({ checked: 0, advanced: 0 });
    await updatePreferences({ autoGitHub: true });
    const now = new Date();
    await Promise.all([runAutomaticWork(pending, now), runAutomaticWork(pending, now)]);
    expect(pending).toHaveBeenCalledTimes(1);
    await runAutomaticWork(pending, new Date(now.getTime() + DAY));
    await runAutomaticWork(pending, new Date(now.getTime() + 2 * DAY));
    expect(pending).toHaveBeenCalledTimes(3);
    expect(await getWork(task.taskId)).toMatchObject({ turn: "human", autoPrUrl: null });
    await runAutomaticWork(pending, new Date(now.getTime() + 3 * DAY));
    expect(pending).toHaveBeenCalledTimes(3);
    const firstQuestion = await getWork(task.taskId);
    await answerWork(task.taskId, { key: "automatic-answer", revision: firstQuestion.revision, answer: { kind: "option", index: 0 } });
    const answered = await getWork(task.taskId);
    await editWork(task.taskId, { key: "re-enable-auto-pr", revision: answered.revision, autoPrUrl: "https://github.com/example/repo/pull/5" }, owner);
    await runAutomaticWork(pending, new Date(now.getTime() + 3 * DAY));
    await runAutomaticWork(pending, new Date(now.getTime() + 4 * DAY));
    await runAutomaticWork(pending, new Date(now.getTime() + 5 * DAY));
    expect(await getWork(task.taskId)).toMatchObject({ turn: "agent", autoPrUrl: null, answers: [{ answer: "Review the pull request manually" }] });
    await runAutomaticWork(pending, new Date(now.getTime() + 6 * DAY));
    expect(pending).toHaveBeenCalledTimes(6);
    const merged = await createWork(newWork("merged-task-test", { projectId: project.id, title: "Check the merged PR" }), owner);
    await editWork(merged.taskId, { key: "set-merged-url", revision: 0, autoPrUrl: "https://github.com/example/repo/pull/6" }, owner);
    await runAutomaticWork(async () => true);
    expect(await getWork(merged.taskId)).toMatchObject({ turn: "human", question: { text: expect.stringContaining("has merged") } });
  });
});
