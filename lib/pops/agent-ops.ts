import { ZodError } from "zod";
import type { AgentPrincipal } from "@/lib/pops/agent-auth";
import type { AgentScope } from "@/lib/pops/constants";
import { createProposal, getCurrentPlaybook, listPipelines } from "@/lib/pops/library";
import { PopsConflictError, PopsNotFoundError } from "@/lib/pops/errors";
import { formatZodError, proposalSchema, type ProposalInput } from "@/lib/pops/validation";
import { getPopsDb } from "@/lib/pops/db";

export class PopsForbiddenError extends Error {
  constructor(scope: string) {
    super(`This credential lacks the ${scope} scope.`);
    this.name = "PopsForbiddenError";
  }
}

export function requireScope(principal: AgentPrincipal, scope: AgentScope) {
  if (!principal.scopes.includes(scope)) throw new PopsForbiddenError(scope);
}

export function describeError(error: unknown): { status: number; body: Record<string, unknown> } {
  if (error instanceof ZodError) return { status: 400, body: { error: "validation_failed", issues: formatZodError(error) } };
  if (error instanceof PopsNotFoundError) return { status: 404, body: { error: "not_found", message: error.message } };
  if (error instanceof PopsConflictError) return { status: 409, body: { error: "conflict", message: error.message } };
  if (error instanceof PopsForbiddenError) return { status: 403, body: { error: "forbidden", message: error.message } };
  if (error instanceof Error && /required|must|cannot|Choose/.test(error.message)) {
    return { status: 400, body: { error: "invalid_request", message: error.message } };
  }
  console.error("[pops] unexpected error", error);
  return { status: 500, body: { error: "internal_error" } };
}

export function siteBaseUrl() {
  return (process.env.POPS_BASE_URL || "https://petercurry.org").replace(/\/$/, "");
}

export const agentOps = {
  async propose(principal: AgentPrincipal, input: ProposalInput) {
    requireScope(principal, "proposals:write");
    const parsed = proposalSchema.parse(input);
    if (parsed.taskId || parsed.kind === "playbook_observation") {
      throw new PopsConflictError("Use a task outcome for task-specific work. Proposals are for reusable pipeline or playbook changes.");
    }
    const { proposal, duplicate } = await createProposal(parsed);
    return { proposalId: proposal.id, status: proposal.status, duplicate };
  },

  async getPlaybook(principal: AgentPrincipal) {
    requireScope(principal, "tasks:read");
    const playbook = await getCurrentPlaybook();
    return { version: playbook.version, content: playbook.content };
  },

  async listPipelines(principal: AgentPrincipal) {
    requireScope(principal, "tasks:read");
    const pipelines = await listPipelines();
    const versions = await getPopsDb().popsPipelineVersion.findMany({
      where: { OR: pipelines.map((p) => ({ pipelineId: p.id, version: p.currentVersion })) },
    });
    const byPipeline = new Map(versions.map((v) => [v.pipelineId, v]));
    return {
      pipelines: pipelines.map((p) => ({
        slug: p.slug,
        name: p.name,
        workspace: p.workspace,
        summary: p.summary,
        version: p.currentVersion,
        instructions: byPipeline.get(p.id)?.instructions ?? "",
        expectedEvidence: byPipeline.get(p.id)?.expectedEvidence ?? "",
      })),
    };
  },
};
