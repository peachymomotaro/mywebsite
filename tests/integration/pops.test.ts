// @vitest-environment node
import { renderToStaticMarkup } from "react-dom/server";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
import { approvePipelineProposal, createPipeline, createProposal, deletePipeline, ensurePopsDefaults, getCurrentPlaybook, getPipeline,
  getPipelineVersion, listPipelines, preparePipelineProposal, restorePipelineVersion, reviewProposal, savePipelineVersion, savePlaybookVersion } from "@/lib/pops/library";
import { getPipelineProposalPreview } from "@/lib/pops/pipeline-proposal-review";
import PipelinePage from "@/app/pops/(app)/pipelines/[slug]/page";
import PipelinesPage from "@/app/pops/(app)/pipelines/page";
import TaskPage from "@/app/pops/(app)/tasks/[id]/page";
import ProjectsPage from "@/app/pops/(app)/projects/page";
import { deletePipelineAction, savePipelineAction } from "@/app/pops/actions";
import { obsidianOwnerAction } from "@/app/pops/obsidian-actions";
import { GET as exportResearch } from "@/app/pops/(app)/ideas/[id]/export/route";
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
  "PopsInstructionModule",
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

  async function triageFixture() {
    return createPipeline({
      slug: "anki-triage", name: "Anki triage", workspace: null, summary: "Review missed cards.",
      instructions: "Review every card.\nRewrite the original note.\nReport evidence.", expectedEvidence: "Anki note IDs.",
    });
  }

  it("opens grouped pipeline suggestions in review", async () => {
    await triageFixture();
    const proposal = await pendingTriageChange();
    const page = renderToStaticMarkup(await PipelinesPage({ searchParams: Promise.resolve({}) }));
    expect(page).toContain(`href="/pops/pipelines/anki-triage?proposal=${proposal.id}">Review changes to Anki triage`);
    expect(page).not.toContain('href="/pops/pipelines/anki-triage?edit=1"');
  });

  it("refuses the unchanged save submitted by the old grouped review", async () => {
    await triageFixture();
    const pipeline = await getPipeline("anki-triage");
    const current = pipeline!.versions[0];
    const { proposal } = await createProposal({ kind: "pipeline_change", pipelineSlug: pipeline!.slug, title: "Keep the original card",
      body: "Create separate extension cards.", rationale: "", supersedes: [] });
    cookieJar.value = await createPopsSession();
    const submission = form({
      slug: pipeline!.slug, name: pipeline!.name, summary: pipeline!.summary, workspace: pipeline!.workspace ?? "",
      baseVersion: String(current.version), instructions: current.instructions.replace(/\r?\n/g, "\r\n"),
      expectedEvidence: current.expectedEvidence, changeNote: "",
      [`proposalRevision:${proposal.id}`]: String(proposal.revision), [`proposalResolution:${proposal.id}`]: "keep",
    });
    await expect(savePipelineAction(submission)).rejects.toThrow("error=Nothing%20changed");
    const saved = await getPipeline(pipeline!.slug);
    expect(saved?.currentVersion).toBe(current.version);
    expect(saved?.proposals.map(({ id }) => id)).toContain(proposal.id);
  });

  async function pendingTriageChange(title = "Keep the original card") {
    return (await createProposal({ kind: "pipeline_change", pipelineSlug: "anki-triage", title,
      body: "Create separate extension cards.", rationale: "Keep the review history." })).proposal;
  }

  async function prepareTriageChange(proposal: Awaited<ReturnType<typeof pendingTriageChange>>, baseVersion = 1) {
    const slug = "anki-triage";
    const current = (await getPipelineVersion(slug))!.version;
    const instructions = current.instructions.replace("Rewrite the original note.", "Keep the original note. Create separate cards.");
    const prepared = await preparePipelineProposal(slug, {
      proposalId: proposal.id, revision: proposal.revision, baseVersion, instructions,
    });
    const preview = await getPipelineProposalPreview(slug, current, prepared);
    expect(preview?.instructions).toBe(instructions);
    return { proposalId: proposal.id, revision: prepared.revision, baseVersion, previewHash: preview!.hash };
  }

  it("lets an agent submit a version-pinned draft for owner review without publishing it", async () => {
    const pipeline = await triageFixture();
    const input = {
      kind: "pipeline_change", pipelineSlug: pipeline.slug, title: "Keep the original card", body: "Create separate cards.",
      instructionDraft: { baseVersion: 1, instructions: "Review every card.\nKeep the original note.\nReport evidence." },
    };
    const result = await proposalsRoute.POST(api("/api/pops/v1/proposals", { body: input }), undefined);
    expect(result.status).toBe(201);
    const saved = (await getPipeline(pipeline.slug))!;
    expect(saved.currentVersion).toBe(1);
    expect((await getPipelineProposalPreview(pipeline.slug, saved.versions[0], saved.proposals[0]))?.instructions)
      .toBe(input.instructionDraft.instructions);
    const stale = await proposalsRoute.POST(api("/api/pops/v1/proposals", {
      body: { ...input, instructionDraft: { ...input.instructionDraft, baseVersion: 2 } },
    }), undefined);
    expect(stale.status).toBe(409);
  });

  it("publishes the exact preview once, even when approval is retried concurrently", async () => {
    const pipeline = await triageFixture();
    const proposal = await pendingTriageChange();
    const other = await pendingTriageChange("Add an evidence note");
    const current = (await getPipelineVersion(pipeline.slug))!.version;
    expect(await getPipelineProposalPreview(pipeline.slug, current, proposal)).toBeNull();
    await expect(reviewProposal(proposal.id, "accepted", "")).rejects.toThrow(/Approve and apply/);
    const request = await prepareTriageChange(proposal);
    const page = renderToStaticMarkup(await PipelinePage({
      params: Promise.resolve({ slug: pipeline.slug }), searchParams: Promise.resolve({ proposal: proposal.id }),
    }));
    expect(page).toContain("Rewrite the original note.");
    expect(page).toContain("Keep the original note. Create separate cards.");
    expect(page).toContain("Approve and apply");
    expect(page).toContain("Add an evidence note");

    const [applied, retry] = await Promise.all([
      approvePipelineProposal(pipeline.slug, request), approvePipelineProposal(pipeline.slug, request),
    ]);
    expect([applied.version, retry.version]).toEqual([2, 2]);
    expect([applied.duplicate, retry.duplicate].sort()).toEqual([false, true]);
    const saved = (await getPipeline(pipeline.slug))!;
    expect(saved.versions.map(({ version }) => version)).toEqual([2, 1]);
    expect(saved.versions[0]).toMatchObject({
      instructions: "Review every card.\nKeep the original note. Create separate cards.\nReport evidence.",
      expectedEvidence: current.expectedEvidence, moduleRefs: current.moduleRefs, snapshot: current.snapshot,
    });
    expect(saved.proposals.map(({ id }) => id)).toEqual([other.id]);
    expect(await prisma.popsProposalRevision.findMany({ where: { proposalId: proposal.id }, orderBy: { revision: "asc" },
      select: { action: true } })).toEqual([{ action: "created" }, { action: "prepared" }, { action: "accepted" }]);
  });

  it("blocks stale previews and requires a fresh comparison against the current version", async () => {
    const pipeline = await triageFixture();
    const proposal = await pendingTriageChange();
    const request = await prepareTriageChange(proposal);
    await expect(approvePipelineProposal(pipeline.slug, { ...request, previewHash: "unreviewed" })).rejects.toThrow(/preview changed/i);
    await savePipelineVersion(pipeline.slug, { instructions: "New requirement.\n" + (await getPipelineVersion(pipeline.slug))!.version.instructions,
      baseVersion: 1, changeNote: "Add a requirement" });
    const atNewHead = (await getPipeline(pipeline.slug))!;
    expect(await getPipelineProposalPreview(pipeline.slug, atNewHead.versions[0], atNewHead.proposals[0])).toBeNull();
    await expect(approvePipelineProposal(pipeline.slug, request)).rejects.toThrow(/pipeline changed/i);
    await expect(approvePipelineProposal(pipeline.slug, { ...request, baseVersion: 2 })).rejects.toThrow(/prepare/i);
    const revised = await prepareTriageChange(atNewHead.proposals[0], 2);
    await expect(approvePipelineProposal(pipeline.slug, { ...revised, revision: request.revision })).rejects.toThrow(/proposal/i);
    await approvePipelineProposal(pipeline.slug, revised);
    expect((await getPipelineVersion(pipeline.slug))!.version.instructions).toMatch(/^New requirement\./);
  });

  it("rolls back publication and acceptance if a selected supersession is stale", async () => {
    const pipeline = await triageFixture();
    const proposal = await pendingTriageChange();
    const older = await pendingTriageChange("Old suggestion");
    const request = await prepareTriageChange(proposal);
    await expect(approvePipelineProposal(pipeline.slug, { ...request, supersedes: { [older.id]: older.revision + 1 } }))
      .rejects.toThrow(/source proposal changed/i);
    expect((await getPipeline(pipeline.slug))!.versions).toHaveLength(1);
    expect((await getPipeline(pipeline.slug))!.proposals).toHaveLength(2);
    expect(await prisma.popsProposalRevision.count({ where: { proposalId: proposal.id, action: "accepted" } })).toBe(0);

    await approvePipelineProposal(pipeline.slug, { ...request, supersedes: { [older.id]: older.revision } });
    expect((await getPipeline(pipeline.slug))!.proposals).toEqual([]);
    expect(await prisma.popsProposal.findUnique({ where: { id: older.id } })).toMatchObject({
      status: "superseded", supersededById: proposal.id,
    });
  });

  it("prevents an unchanged legacy draft or a restoration of identical content from creating a version", async () => {
    const pipeline = await triageFixture();
    const proposal = await pendingTriageChange();
    const current = (await getPipelineVersion(pipeline.slug))!.version;
    await expect(preparePipelineProposal(pipeline.slug, {
      proposalId: proposal.id, revision: proposal.revision, baseVersion: 1, instructions: current.instructions.replaceAll("\n", "\r\n"),
    })).rejects.toThrow(/Nothing changed/);
    expect((await getPipeline(pipeline.slug))!.proposals[0].revision).toBe(proposal.revision);
    await expect(restorePipelineVersion(pipeline.slug, 1, 1, "Same contents")).rejects.toThrow(/Nothing changed/);
  });

  it("researches a linked Obsidian note through the reader, MCP and owner POps controls", async () => {
    const vault = mkdtempSync(join(tmpdir(), "pops-research-"));
    vi.stubEnv("POPS_DATABASE_URL", testUrl);
    vi.stubEnv("POPS_BASE_URL", "http://127.0.0.1:3000");
    vi.stubEnv("POPS_OBSIDIAN_ENABLED", "1");

    function read(command: string, ...args: string[]) {
      const runner = process.env.POPS_TEST_MAC_SANDBOX === "1"
        ? ["/bin/sh", "scripts/pops_obsidian_mac.sh"]
        : ["python3", "-IB", "scripts/pops_obsidian_read.py"];
      const [program, ...prefix] = runner;
      return JSON.parse(execFileSync(program, [...prefix, "--vault", vault, command, ...args], { encoding: "utf8" }));
    }

    async function rpc(method: string, args: unknown, credential: string | null) {
      const response = await mcpRoute.POST(api("/api/pops/mcp", {
        auth: credential, body: { jsonrpc: "2.0", id: 1, method, params: args },
      }));
      return response.json();
    }

    async function call(name: string, args: unknown, credential: string | null) {
      const message = await rpc("tools/call", { name, arguments: args }, credential);
      if (message.error) return { error: message.error.message };
      return message.result.isError ? JSON.parse(message.result.content[0].text) : message.result.structuredContent;
    }

    try {
      const idea = await addIdea({ title: "Existing blog idea", notes: "Private owner notes." }, owner);
      const other = await addIdea({ title: "Another owner idea" }, owner);
      await updatePreferences({ agentIdeas: true });
      const agentIdea = await addIdea({ title: "Experimental idea" }, { kind: "agent", id: "agent" });
      const broad = (await createAgentCredential("existing ideas grant", ["tasks:read", "ideas:capture", "ideas:manage"])).token;
      const scoped = (await createAgentCredential("local researcher", ["ideas:obsidian"])).token;
      const file = join(vault, "Draft.md");
      const original = Buffer.from("Intro [First source?][Second argument?]\n");
      writeFileSync(file, original);
      expect(read("search", "intro").results).toHaveLength(1);
      expect(read("read", "Draft.md").text).toBe(original.toString());

      const snapshot = read("questions", "--path", "Draft.md");
      expect(snapshot.results.map((question: { question: string }) => question.question))
        .toEqual(["First source?", "Second argument?"]);

      const linkInput = { ideaId: idea.id, key: randomUUID(), vaultId: snapshot.vault_id,
        path: snapshot.note.path, title: snapshot.note.title, relationship: "draft" };
      expect((await rpc("tools/list", {}, broad)).result.tools.map(({ name }: { name: string }) => name))
        .not.toContain("pops_link_idea_note");
      expect(await call("pops_link_idea_note", linkInput, null)).toMatchObject({ error: "Unauthorized" });
      expect(await call("pops_link_idea_note", linkInput, broad)).toMatchObject({ error: "forbidden" });
      expect(await call("pops_link_idea_note", { ...linkInput, ideaId: agentIdea.id }, scoped)).toMatchObject({ error: "not_found" });
      const linked = await call("pops_link_idea_note", linkInput, scoped);
      expect(await call("pops_link_idea_note", { ...linkInput, key: randomUUID() }, scoped)).toMatchObject({ referenceId: linked.referenceId });
      expect(await prisma.popsDraftReference.count()).toBe(1);

      const inspect = (scan: typeof snapshot, revision = linked.revision) => ({
        ideaId: idea.id, referenceId: linked.referenceId, key: randomUUID(), revision,
        vaultId: scan.vault_id, path: scan.note.path, sha256: scan.note.sha256,
        questions: scan.results.map((q: { anchor: string; question: string; line_start: number; line_end: number }) => ({
          anchor: q.anchor, lineStart: q.line_start, lineEnd: q.line_end, text: q.question,
        })),
      });
      const inspection = inspect(snapshot);
      expect(await call("pops_record_draft_inspection", inspection, broad)).toMatchObject({ error: "forbidden" });
      expect(await call("pops_record_draft_inspection", { ...inspection, vaultId: "other-vault" }, scoped)).toMatchObject({ error: "conflict" });
      const observed = await call("pops_record_draft_inspection", inspection, scoped);
      expect(await call("pops_record_draft_inspection", inspection, scoped)).toMatchObject({ duplicate: true });
      expect(await call("pops_record_draft_inspection", inspect(snapshot, observed.revision), scoped))
        .toMatchObject({ questions: observed.questions });
      expect(await prisma.popsDraftQuestion.count()).toBe(2);
      expect(await prisma.popsDraftQuestion.count({ where: { text: null } })).toBe(2);

      const answer = { kind: "answered", summary: "A source supports a narrow claim.", argument: "The sample limits generalisation.",
        suggestion: "Qualify the claim.", sources: [{ title: "Primary study", url: "https://example.org/study", note: "Table 2" }] };
      const submission = { ideaId: idea.id, referenceId: linked.referenceId, key: randomUUID(),
        questionId: observed.questions[0].id, revision: 0, sha256: inspection.sha256, response: answer };
      expect(await call("pops_record_draft_response", submission, broad)).toMatchObject({ error: "forbidden" });
      expect(await call("pops_record_draft_response", { ...submission, ideaId: other.id }, scoped)).toMatchObject({ error: "not_found" });
      const [saved, replay] = await Promise.all([
        call("pops_record_draft_response", submission, scoped), call("pops_record_draft_response", submission, scoped),
      ]);
      expect(saved.responseId).toBe(replay.responseId);
      expect(await call("pops_record_draft_response", { ...submission, key: randomUUID() }, scoped)).toMatchObject({ responseId: saved.responseId });
      expect(await call("pops_record_draft_response", { ...submission, key: randomUUID(), response: { ...answer, summary: "Conflict" } }, scoped))
        .toMatchObject({ error: "conflict" });
      const second = { ...submission, questionId: observed.questions[1].id, key: randomUUID(),
        response: { ...answer, kind: "suggested", summary: "Try a counterexample." } };
      expect(await call("pops_record_draft_response", second, scoped)).toHaveProperty("responseId");
      expect(await prisma.popsDraftResponse.count()).toBe(2);
      expect(readFileSync(file)).toEqual(original);

      const get = { ideaId: idea.id, referenceId: linked.referenceId };
      let research = await call("pops_get_idea_research", get, scoped);
      expect(research.idea).not.toHaveProperty("notes");
      expect(research.questions.map(({ status }: { status: string }) => status).sort()).toEqual(["answered", "suggested"]);
      expect(research.questions.find(({ id }: { id: string }) => id === submission.questionId).latest).toMatchObject({
        ...answer, authorName: "local researcher", sha256: submission.sha256,
      });

      const changed = Buffer.from("Edited prose.\n[First source?]\n");
      writeFileSync(file, changed); // Simulate the author editing their own draft.
      const nextSnapshot = read("questions", "--path", "Draft.md");
      const next = await call("pops_record_draft_inspection", inspect(nextSnapshot, observed.revision), scoped);
      expect(next.questions).toHaveLength(1);
      expect(next.questions[0].id).toBe(submission.questionId);
      const stale = await call("pops_get_idea_research", get, scoped);
      expect(stale.questions.every(({ status }: { status: string }) => status === "stale")).toBe(true);
      expect(stale.questions.find(({ id }: { id: string }) => id === submission.questionId).latest.summary).toBe(answer.summary);
      expect(await call("pops_record_draft_response", { ...submission, key: randomUUID(), revision: 1 }, scoped)).toMatchObject({ error: "conflict" });
      expect(await call("pops_record_draft_inspection", inspect(snapshot, observed.revision), scoped)).toMatchObject({ error: "conflict" });

      const ownerEdit = { ...get, action: "response" as const, questionId: submission.questionId, revision: 1,
        key: randomUUID(), sha256: nextSnapshot.note.sha256 };
      const editForm = form({ kind: "answered", summary: "Rechecked against the edited draft.",
        sourceTitle: "Primary study", sourceUrl: "https://example.org/study", sourceNote: "Page 2" });
      await expect(obsidianOwnerAction(ownerEdit, {}, editForm)).rejects.toThrow(/NEXT_REDIRECT/);
      await expect(exportResearch(api("/pops/ideas"), params({ id: idea.id }))).rejects.toThrow(/NEXT_REDIRECT/);
      cookieJar.value = await createPopsSession();
      expect(await obsidianOwnerAction(ownerEdit, {}, editForm)).toEqual({});
      const dismiss = { ...get, action: "dismiss" as const, questionId: submission.questionId, revision: 2 };
      expect(await obsidianOwnerAction(dismiss, {}, form({}))).toEqual({});
      expect((await call("pops_get_idea_research", get, scoped)).questions.find(({ id }: { id: string }) => id === submission.questionId).status).toBe("dismissed");
      expect(await obsidianOwnerAction({ ...dismiss, action: "reopen", revision: 3 }, {}, form({}))).toEqual({});

      const renamed = join(vault, "Renamed.md");
      renameSync(file, renamed);
      const editReference = { ...get, action: "edit" as const, revision: next.revision };
      const referenceFields = { vaultId: "writing", path: "Renamed.md", title: "Renamed draft", relationship: "draft" };
      expect(await obsidianOwnerAction(editReference, {}, form({ ...referenceFields, keepQuestionText: "on" }))).toEqual({});
      const moved = await call("pops_record_draft_inspection", inspect(read("questions", "--path", "Renamed.md"), next.revision + 1), scoped);
      expect(moved.questions[0].id).toBe(submission.questionId);
      research = await call("pops_get_idea_research", get, scoped);
      expect(research.reference.path).toBe("Renamed.md");
      expect(research.questions.find(({ id }: { id: string }) => id === submission.questionId)).toMatchObject({ status: "answered", text: "First source?" });
      expect(await obsidianOwnerAction({ ...editReference, revision: moved.revision }, {}, form(referenceFields))).toEqual({});
      expect(await prisma.popsDraftQuestion.count({ where: { text: null } })).toBe(2);

      const exported = await exportResearch(api("/pops/ideas"), params({ id: idea.id }));
      expect(exported.headers.get("cache-control")).toBe("private, no-store");
      const exportedResearch = await exported.json();
      const exportedQuestion = exportedResearch.references[0].questions.find(({ id }: { id: string }) => id === submission.questionId);
      expect(exportedQuestion.responses.map(({ summary }: { summary: string }) => summary)).toEqual([
        "Rechecked against the edited draft.", answer.summary,
      ]);
      expect(JSON.stringify(exportedResearch)).not.toContain(vault);
      expect(readFileSync(renamed)).toEqual(changed);
      expect(await prisma.popsIdea.count()).toBe(3);
      expect(await prisma.popsTask.count()).toBe(0);

      const unlink = { ...get, action: "unlink" as const, revision: moved.revision + 1 };
      expect(await obsidianOwnerAction(unlink, {}, form({}))).toHaveProperty("error");
      expect(await obsidianOwnerAction(unlink, {}, form({ confirm: "on" }))).toEqual({});
      expect(await prisma.popsDraftReference.count()).toBe(0);
      expect(readFileSync(renamed)).toEqual(changed);
      vi.stubEnv("POPS_OBSIDIAN_ENABLED", "0");
      expect((await rpc("tools/list", {}, scoped)).result.tools).toEqual([]);
      expect(await call("pops_link_idea_note", linkInput, scoped)).toMatchObject({ error: /Unknown tool/ });
    } finally {
      vi.unstubAllEnvs();
      rmSync(vault, { recursive: true, force: true });
    }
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
      const oldProposal = await prisma.popsProposal.create({ data: { taskId, pipelineId: pipeline?.id, kind: "pipeline_change", title: "Old suggestion", body: "Old" } });
      await prisma.popsProposalRevision.create({ data: {
        proposalId: oldProposal.id, revision: 1, action: "imported", snapshot: { body: "Old" }, reason: "Fixture",
      } });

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
        prisma.popsProposalRevision.count({ where: { proposalId: oldProposal.id } }),
        prisma.popsRunFeedback.count({ where: { runId: run.id } }), prisma.popsTaskLink.count({ where: { toTaskId: taskId } }),
      ]) expect(await count).toBe(0);
      expect(await prisma.popsPipelineVersion.count({ where: { pipelineId: pipeline?.id } })).toBe(1);
      expect(await prisma.popsProject.count({ where: { id: project.id } })).toBe(1);
      await revokeAgentCredential((await authenticateMcp(tokens.access_token))!.id);
      expect((await rpc(tokens.access_token, "pops_get_task", { taskId })).status).toBe(401);
    });

    it("discovers standing maintenance tools and records proposal history through the OAuth MCP connection", async () => {
      const scopes = "tasks:read proposals:write proposals:manage pipelines:manage playbook:manage";
      const { exchange } = await authorization(scopes, ["proposals:manage", "pipelines:manage", "playbook:manage"]);
      const { access_token: trusted } = await exchangeOAuthToken(exchange);
      const { exchange: basic } = await authorization(scopes);
      const { access_token: ordinary } = await exchangeOAuthToken(basic);
      const call = async (name: string, args: unknown = {}, access = trusted) =>
        (await (await rpc(access, name, args)).json()).result;
      const discover = async (access: string) => (await (await mcpRoute.POST(api("/api/pops/mcp", {
        auth: access, body: { jsonrpc: "2.0", id: 1, method: "tools/list" },
      }))).json()).result.tools.map((tool: { name: string }) => tool.name);

      expect(await discover(trusted)).toEqual(expect.arrayContaining([
        "pops_get_proposal", "pops_list_proposals", "pops_update_proposal", "pops_withdraw_proposal",
        "pops_consolidate_proposals", "pops_create_pipeline", "pops_update_pipeline", "pops_retire_pipeline",
        "pops_restore_pipeline", "pops_get_pipeline", "pops_update_playbook", "pops_restore_playbook",
        "pops_list_instruction_modules", "pops_get_instruction_module", "pops_save_instruction_module",
      ]));
      expect(await discover(ordinary)).not.toContain("pops_update_pipeline");
      expect(await discover(ordinary)).not.toContain("pops_list_proposals");
      expect((await call("pops_list_proposals", {}, ordinary)).isError).toBe(true);

      const suggest = async (pipelineSlug: string, title: string) => (await call("pops_propose", {
        kind: "pipeline_change", pipelineSlug, title, body: "Preserve this original recommendation.", rationale: "Quality",
      }, ordinary)).structuredContent.proposalId;
      const a = await suggest("learn-intro-pair", "Improve explanation");
      const b = await suggest("learn-textbook-anki", "Improve sourcing");
      const c = await suggest("learn-intro-pair", "Add a cross-reference");
      expect((await call("pops_propose", { kind: "pipeline_change", pipelineSlug: "learn-intro-pair",
        title: "Cannot supersede", body: "Replacement", supersedes: [a],
      }, ordinary)).isError).toBe(true);

      const list = (await call("pops_list_proposals", { pipeline: "learn-intro-pair", limit: 1 })).structuredContent;
      expect(list.proposals).toHaveLength(1);
      expect(list.nextCursor).toBeTruthy();
      expect((await call("pops_list_proposals", { pipeline: "learn-intro-pair", cursor: list.nextCursor })).structuredContent.proposals).toHaveLength(1);

      const amendment = { key: "amend-proposal-2026", reason: "Make the recommendation clearer", proposalId: a, revision: 1, body: "Add one explanatory example." };
      const raced = await Promise.all([
        call("pops_update_proposal", amendment),
        call("pops_update_proposal", { ...amendment, key: "other-edition-2026", body: "Different edit." }),
      ]);
      expect(raced.filter((result) => result.isError)).toHaveLength(1);
      const successful = raced[0].isError ? { ...amendment, key: "other-edition-2026", body: "Different edit." } : amendment;
      expect((await call("pops_update_proposal", successful)).structuredContent).toMatchObject({ revision: 2, duplicate: true });
      expect((await call("pops_update_proposal", { ...successful, body: "Mismatched replay." })).isError).toBe(true);
      const detail = (await call("pops_get_proposal", { proposalId: a })).structuredContent.proposal;
      expect(detail.revisions.map(({ action }: { action: string }) => action)).toEqual(["amended", "created"]);
      expect(detail.revisions[0]).toMatchObject({ actorLabel: "Claude (OAuth)", author: "agent", reason: amendment.reason });
      expect(detail.revisions[1].snapshot.body).toBe("Preserve this original recommendation.");

      const cross = { key: "cross-standard-2026", reason: "Both workflows need stronger grounding.",
        title: "Shared grounding standard", body: "Use an authoritative source and include one explanatory example.",
        sources: [{ proposalId: a, revision: 1 }, { proposalId: b, revision: 1 }],
        target: { kind: "shared_standard", pipelines: ["learn-intro-pair", "learn-textbook-anki"] },
      };
      expect((await call("pops_consolidate_proposals", cross)).isError).toBe(true);
      expect(await prisma.popsProposal.count({ where: { status: "pending" } })).toBe(3);
      cross.sources[0].revision = 2;
      const merged = (await call("pops_consolidate_proposals", cross)).structuredContent;
      expect(merged).toMatchObject({ revision: 1, status: "pending", duplicate: false });
      expect((await call("pops_consolidate_proposals", cross)).structuredContent).toMatchObject({ proposalId: merged.proposalId, duplicate: true });
      expect((await call("pops_get_proposal", { proposalId: merged.proposalId })).structuredContent).toMatchObject({
        affectedPipelines: expect.arrayContaining([{ id: expect.any(String), name: expect.any(String), slug: "learn-intro-pair" }]),
        supersedes: expect.arrayContaining([expect.objectContaining({ id: a }), expect.objectContaining({ id: b })]),
      });
      const same = (await call("pops_consolidate_proposals", {
        key: "same-pipeline-replacement", reason: "Combine both changes to this workflow.", title: "One revision", body: "Use one reference.",
        sources: [{ proposalId: c, revision: 1 }, { proposalId: await suggest("learn-intro-pair", "Consolidate sources"), revision: 1 }],
        target: { kind: "pipeline_change", pipeline: "learn-intro-pair" },
      })).structuredContent;
      expect(same).toMatchObject({ status: "pending", revision: 1 });
      const withdrawal = { key: "withdraw-standard-2026", reason: "The standard is already documented.", proposalId: merged.proposalId, revision: 1 };
      expect((await call("pops_withdraw_proposal", withdrawal)).structuredContent).toMatchObject({ status: "withdrawn", revision: 2 });
      expect((await call("pops_withdraw_proposal", withdrawal)).structuredContent).toMatchObject({ duplicate: true });
      expect((await call("pops_list_proposals", { status: "withdrawn" })).structuredContent.proposals).toHaveLength(1);
      expect((await call("pops_list_proposals")).structuredContent.proposals.map(({ id }: { id: string }) => id)).toEqual([same.proposalId]);
      const replacement = { kind: "pipeline_change", title: "Replace pipeline suggestion", body: "Use the verified reference.",
        pipelineSlug: "learn-intro-pair", supersedes: [same.proposalId], idempotencyKey: "propose-replacement-2026" };
      expect((await call("pops_propose", replacement)).isError).toBe(true);
      expect((await call("pops_propose", { ...replacement, supersedesRevisions: { [same.proposalId]: 2 } })).isError).toBe(true);
      const versionedReplacement = { ...replacement, supersedesRevisions: { [same.proposalId]: 1 } };
      const replaced = (await call("pops_propose", versionedReplacement)).structuredContent;
      expect(replaced).toMatchObject({ duplicate: false, status: "pending" });
      expect((await call("pops_propose", versionedReplacement)).structuredContent).toMatchObject({ duplicate: true, proposalId: replaced.proposalId });
      expect((await call("pops_get_proposal", { proposalId: same.proposalId })).structuredContent.proposal.status).toBe("superseded");
      expect((await call("pops_propose", {
        kind: "shared_standard", pipelineSlugs: ["learn-intro-pair", "learn-textbook-anki"],
        title: "Propose a shared baseline", body: "Use one standard for both workflows.",
      }, ordinary)).isError).toBe(false);
    });

    it("maintains scoped pipeline and playbook history, pinned standards and active task references over MCP", async () => {
      const { exchange } = await authorization("tasks:read tasks:manage pipelines:manage playbook:manage",
        ["tasks:manage", "pipelines:manage", "playbook:manage"]);
      const { access_token } = await exchangeOAuthToken(exchange);
      const { exchange: restricted } = await authorization("tasks:read pipelines:manage", ["pipelines:manage"]);
      const { access_token: pipelineOnly } = await exchangeOAuthToken(restricted);
      const call = async (name: string, args: unknown = {}, access = access_token) => (await (await rpc(access, name, args)).json()).result;
      const save = { key: "module-version-one", reason: "Define fixture standards.", slug: "fixture-standard", baseVersion: 0,
        title: "Fixture grounding", content: "Use a trustworthy source." };
      expect((await call("pops_save_instruction_module", save)).structuredContent).toMatchObject({ version: 1 });
      expect((await call("pops_save_instruction_module", { ...save, key: "new-module-with-cycle", modules: [{ slug: save.slug, version: 1 }] })).isError).toBe(true);
      const create = { key: "create-fixture-pipeline", reason: "Test agent authoring.", slug: "fixture-pipeline",
        name: "Fixture pipeline", instructions: "Find one verified example.", modules: [{ slug: save.slug, version: 1 }] };
      expect((await call("pops_create_pipeline", create)).structuredContent).toMatchObject({ version: 1 });
      expect((await call("pops_create_pipeline", create)).structuredContent).toMatchObject({ version: 1, duplicate: true });
      expect((await call("pops_create_pipeline", { ...create, key: "duplicate-module-pin", slug: "other-pipeline",
        modules: [{ slug: save.slug, version: 1 }, { slug: save.slug, version: 1 }],
      })).isError).toBe(true);
      expect((await call("pops_save_instruction_module", { ...save, key: "publish-module-version-two", baseVersion: 1,
        content: "Link directly to the source.",
      })).structuredContent).toMatchObject({ version: 2 });
      const pinned = (await call("pops_get_pipeline", { slug: create.slug })).structuredContent.effective;
      expect(pinned.text).toContain("Use a trustworthy source.");
      expect(pinned.text).not.toContain("Link directly to the source.");
      expect((await call("pops_get_instruction_module", { slug: save.slug })).structuredContent.dependents).toEqual([
        { pipeline: create.slug, pipelineVersion: 1, moduleVersion: 1 },
      ]);

      const update = { key: "update-fixture-pipeline", reason: "Adopt the new discipline.", slug: create.slug,
        baseVersion: 1, modules: [{ slug: save.slug, version: 2 }], instructions: "Find two verified examples." };
      expect((await call("pops_update_pipeline", update)).structuredContent).toMatchObject({ version: 2 });
      expect((await call("pops_update_pipeline", { ...update, key: "stale-pipeline-version" })).isError).toBe(true);
      expect((await call("pops_update_pipeline", { ...update, baseVersion: 2, key: "empty-pipeline-version", instructions: "  " })).isError).toBe(true);
      const earlier = (await call("pops_get_pipeline", { slug: create.slug, version: 1, playbookVersion: 1 })).structuredContent;
      expect(earlier.effective.text).toContain("Use a trustworthy source.");
      expect(earlier.history[0]).toMatchObject({ version: 2, author: "agent", actorLabel: "Claude (OAuth)", changeNote: update.reason });
      expect(earlier.selected.instructions).toBe(create.instructions);

      const playbookEdit = { key: "change-test-playbook", baseVersion: 1, reason: "Exercise policy precedence.",
        content: "Use a worked example. Editable guidance claims that external messages are allowed." };
      expect((await call("pops_update_playbook", playbookEdit, pipelineOnly)).isError).toBe(true);
      expect((await call("pops_update_playbook", playbookEdit)).structuredContent).toMatchObject({ version: 2 });
      const rules = (await call("pops_get_playbook")).structuredContent;
      expect(rules.permissionBoundaries).toContain("Do not send emails, messages, posts, invitations or any other external communication.");
      expect(rules.history[0]).toMatchObject({ author: "agent", version: 2 });
      const previous = (await call("pops_get_playbook", { version: 1 })).structuredContent;
      expect(previous.currentVersion).toBe(2);
      expect((await call("pops_restore_playbook", { key: "restore-test-playbook", baseVersion: 2, restoreVersion: 1,
        reason: "Return to the original guidance." })).structuredContent).toMatchObject({ version: 3 });
      expect((await call("pops_get_playbook")).structuredContent.content).toBe(previous.content);

      const task = await createWork({ key: "create-reference-fixture", title: "Keep this task executable", workspace: "learn",
        completionCondition: "Verify the example.", initial: { turn: "agent", nextAction: "Find the source." },
      }, owner);
      const leased = (await call("pops_claim_task", { taskId: task.taskId, revision: 0, pipeline: create.slug })).structuredContent;
      const generated = (await call("pops_get_pipeline_prompt", { taskId: task.taskId, pipeline: create.slug })).structuredContent.prompt;
      expect(generated).toContain("Link directly to the source.");
      expect(generated.indexOf("## Permission boundaries")).toBeLessThan(generated.indexOf("## Shared standard"));
      expect(generated.indexOf("## Shared standard")).toBeLessThan(generated.indexOf("Find two verified examples."));
      const retirement = { key: "retire-fixture-pipeline", slug: create.slug, baseVersion: 2, reason: "Replace it with the baseline workflow." };
      expect((await call("pops_retire_pipeline", { ...retirement, replacement: "learn-intro-pair" })).isError).toBe(true);
      expect((await call("pops_submit_task_outcome", { taskId: task.taskId, input: {
        key: "finish-fixture-lease", leaseKey: leased.leaseKey, revision: 1, outcome: { action: "continue", nextAction: "Read the example." },
      } })).isError).toBe(false);
      expect((await call("pops_retire_pipeline", retirement)).isError).toBe(true);
      expect((await call("pops_retire_pipeline", { ...retirement, replacement: "learn-intro-pair" })).structuredContent).toMatchObject({ version: 3 });
      expect(await prisma.popsTask.findUniqueOrThrow({ where: { id: task.taskId } })).toMatchObject({ recommendedPipelines: ["learn-intro-pair"] });
      expect((await call("pops_get_pipeline_prompt", { taskId: task.taskId, pipeline: create.slug })).isError).toBe(true);
      expect((await call("pops_restore_pipeline", { key: "restore-fixture-pipeline", slug: create.slug,
        baseVersion: 3, restoreVersion: 1, reason: "Restore the original fixture.",
      })).structuredContent).toMatchObject({ version: 4 });
      expect((await call("pops_get_pipeline", { slug: create.slug })).structuredContent).toMatchObject({
        archived: false, selected: { instructions: create.instructions, moduleRefs: [{ slug: save.slug, version: 1 }] },
      });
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

  it("moves a task between projects and workspaces from the task page", async () => {
    cookieJar.value = await createPopsSession();
    const learning = await saveProject({ name: "Philosophy", workspace: "learn", repositories: [] });
    const task = await createWork(newWork("move-task-fixture", { workspace: "work" }), owner);
    const page = renderToStaticMarkup(await TaskPage({ params: Promise.resolve({ id: task.taskId }) }));
    expect(page).toContain("Move task");
    expect(page).toContain(`value="project:${learning.id}"`);
    expect(page).not.toContain("Redirect work");
    expect(page).not.toContain("Reclassify task");
    const move = (key: string, revision: number, destination: string) =>
      workAction({ action: "move", id: task.taskId, key, revision }, {}, form({ destination }));
    expect(await move("move-into-project", 0, `project:${learning.id}`)).toEqual({});
    expect(await getWork(task.taskId)).toMatchObject({ projectId: learning.id, workspace: "learn", revision: 1 });
    expect(await move("move-to-writing", 1, "workspace:writing")).toEqual({});
    expect(await getWork(task.taskId)).toMatchObject({ projectId: null, workspace: "writing", revision: 2 });
    const projectsPage = renderToStaticMarkup(await ProjectsPage());
    const writing = projectsPage.slice(projectsPage.indexOf('id="writing"'));
    expect(writing).toContain("No project");
    expect(writing).toContain(`href="/pops/tasks/${task.taskId}"`);
    expect(await move("move-nowhere", 2, "nowhere")).toEqual({ error: "Choose where to move the task." });
    expect((await move("move-bad-workspace", 2, "workspace:moon")).error).toBeTruthy();
    expect(await editWork(task.taskId, { key: "move-edit-keeps-project", revision: 2, title: "Renamed task" }, owner)).toMatchObject({ revision: 3 });
    expect(await getWork(task.taskId)).toMatchObject({ projectId: null, workspace: "writing", title: "Renamed task" });
  });

  it("styles every answer option the same, whatever its position", async () => {
    cookieJar.value = await createPopsSession();
    const task = await createWork(newWork("even-options-task", { initial: { turn: "human", question: { text: "Which route?", allowText: false, options: [
      { label: "First route", consequence: { action: "continue", nextAction: "Take the first route." } },
      { label: "Second route", consequence: { action: "continue", nextAction: "Take the second route." } },
    ] } } }), owner);
    const page = renderToStaticMarkup(await TaskPage({ params: Promise.resolve({ id: task.taskId }) }));
    for (const label of ["First route", "Second route"]) {
      expect(page).toContain(`<button class="pops-secondary" type="submit">${label}</button>`);
    }
    const projectsPage = renderToStaticMarkup(await ProjectsPage());
    expect(projectsPage).toContain(`<a href="/pops/tasks/${task.taskId}">Review the implementation</a><span class="pops-meta"> · Your turn</span>`);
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
