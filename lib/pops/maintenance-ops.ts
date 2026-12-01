import type { PopsWorkspace } from "@prisma/client";
import type { AgentPrincipal } from "@/lib/pops/agent-auth";
import { WORKSPACES } from "@/lib/pops/constants";
import { PopsNotFoundError } from "@/lib/pops/errors";
import { assembleInstructions } from "@/lib/pops/instructions";
import { createPipeline, getCurrentPlaybook, getPipeline, restorePipelineVersion, savePipelineVersion, savePlaybookVersion, setPipelineArchived } from "@/lib/pops/library";
import { agentAuthor } from "@/lib/pops/library-author";
import { workMutation } from "@/lib/pops/lifecycle";
import { pipelineCreateSchema, pipelineRestoreSchema, pipelineRetireSchema, pipelineUpdateSchema, playbookRestoreSchema, playbookUpdateSchema } from "@/lib/pops/maintenance-schema";

export const maintenanceActor = (principal: AgentPrincipal) => ({ kind: "agent" as const, id: principal.id });

export async function readPipeline(slug: string, version?: number, playbookVersion?: number) {
  const [pipeline, playbook] = await Promise.all([getPipeline(slug), getCurrentPlaybook(playbookVersion)]);
  const selected = pipeline?.versions.find((row) => row.version === (version ?? pipeline.currentVersion));
  if (!pipeline || !selected) throw new PopsNotFoundError("Pipeline version");
  const metadata = selected.snapshot as { name: string; workspace: PopsWorkspace | null } | null;
  const workspace = metadata ? metadata.workspace : pipeline.workspace;
  const effective = await assembleInstructions(playbook, { name: metadata?.name ?? pipeline.name, selected },
    workspace ? WORKSPACES[workspace].boundaries : []);
  return {
    slug, name: pipeline.name, workspace: pipeline.workspace, summary: pipeline.summary,
    currentVersion: pipeline.currentVersion, archived: pipeline.archived, selected, effective,
    history: pipeline.versions.map(({ version, author, actorLabel, credentialId, changeNote, createdAt, moduleRefs, snapshot }) =>
      ({ version, author, actorLabel, credentialId, changeNote, createdAt, moduleRefs, snapshot })),
  };
}

export function createAgentPipeline(principal: AgentPrincipal, raw: unknown) {
  const { key, reason, ...input } = pipelineCreateSchema.parse(raw);
  return workMutation(maintenanceActor(principal), "pipeline-create", key, { reason, input }, async (tx) => {
    const pipeline = await createPipeline({ ...input, changeNote: reason }, new Date(), { tx, author: agentAuthor(principal) });
    return { slug: pipeline.slug, version: pipeline.currentVersion };
  });
}

export function updateAgentPipeline(principal: AgentPrincipal, raw: unknown) {
  const { key, reason, slug, ...input } = pipelineUpdateSchema.parse(raw);
  return workMutation(maintenanceActor(principal), "pipeline-update", key, { slug, reason, input }, async (tx) => ({
    slug, version: await savePipelineVersion(slug, { ...input, changeNote: reason }, "agent", new Date(), { tx, author: agentAuthor(principal) }),
  }));
}

export function retireAgentPipeline(principal: AgentPrincipal, raw: unknown) {
  const { key, reason, slug, ...input } = pipelineRetireSchema.parse(raw);
  return workMutation(maintenanceActor(principal), "pipeline-retire", key, { slug, reason, input }, async (tx) => ({
    slug, version: await setPipelineArchived(slug, true, { ...input, reason }, { tx, author: agentAuthor(principal) }),
  }));
}

export function restoreAgentPipeline(principal: AgentPrincipal, raw: unknown) {
  const { key, slug, baseVersion, restoreVersion, reason } = pipelineRestoreSchema.parse(raw);
  return workMutation(maintenanceActor(principal), "pipeline-restore", key, { slug, baseVersion, restoreVersion, reason }, async (tx) => ({
    slug, version: await restorePipelineVersion(slug, baseVersion, restoreVersion, reason, { tx, author: agentAuthor(principal) }),
  }));
}

export function changeAgentPlaybook(principal: AgentPrincipal, raw: unknown, restore = false) {
  const { key, reason, ...input } = (restore ? playbookRestoreSchema : playbookUpdateSchema).parse(raw);
  return workMutation(maintenanceActor(principal), restore ? "playbook-restore" : "playbook-update", key, { reason, input }, async (tx) => ({
    version: await savePlaybookVersion({ ...input, changeNote: reason }, new Date(), { tx, author: agentAuthor(principal) }),
  }));
}
