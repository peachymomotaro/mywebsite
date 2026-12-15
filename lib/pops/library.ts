import type { PopsActor, PopsPipeline, PopsPipelineVersion, PopsWorkspace } from "@prisma/client";
import { getPopsDb } from "@/lib/pops/db";
import { DEFAULT_PIPELINES, DEFAULT_PLAYBOOK } from "@/lib/pops/defaults";
import { PopsConflictError, PopsNotFoundError } from "@/lib/pops/errors";
import { hashContent } from "@/lib/pops/hash";
import { resolveModules } from "@/lib/pops/instruction-modules";
import { ownerAuthor, type LibraryAuthor } from "@/lib/pops/library-author";
import { owner, workMutation, workTransaction, type WorkTx } from "@/lib/pops/lifecycle";
import { moduleRefsSchema, type ModuleRefs } from "@/lib/pops/maintenance-schema";
import { comparablePipelineText, getPipelineProposalPreview, prepareInstructionDraft } from "@/lib/pops/pipeline-proposal-review";
import { markProposal, recordPipelineProposalDraft, supersedePendingProposals } from "@/lib/pops/proposals";
export { createProposal, getProposal, listProposals, listReviewedPipelineProposals, reviewProposal, supersedePendingProposals } from "@/lib/pops/proposals";

type WriteOptions = { tx?: WorkTx; author?: LibraryAuthor };

function libraryWrite<T>(options: WriteOptions, write: (tx: WorkTx) => Promise<T>) {
  return options.tx ? write(options.tx) : workTransaction(write);
}

const snapshotFor = (pipeline: Pick<PopsPipeline, "name" | "workspace" | "summary" | "archived">) => ({
  name: pipeline.name, workspace: pipeline.workspace, summary: pipeline.summary, archived: pipeline.archived,
});

async function preservePipelineReferences(tx: WorkTx, pipeline: PopsPipeline, replacementSlug?: string, now = new Date()) {
  const where = { deletedAt: null, recommendedPipelines: { has: pipeline.slug }, OR: [
    { turn: { not: null } }, { turn: null, status: { in: ["active" as const, "paused" as const] } },
  ] };
  const tasks = await tx.popsTask.findMany({ where, select: { id: true, recommendedPipelines: true, leaseUntil: true } });
  if (tasks.some(({ leaseUntil }) => leaseUntil && leaseUntil > now)) {
    throw new PopsConflictError("Finish active pipeline executions before retiring it.");
  }
  if (!tasks.length && !replacementSlug) return;
  const replacement = replacementSlug && await tx.popsPipeline.findUnique({ where: { slug: replacementSlug, archived: false, deletedAt: null } });
  if (!replacement || replacement.id === pipeline.id) {
    throw new PopsConflictError("Supply a different active replacement for tasks that reference this pipeline.");
  }
  for (const task of tasks) await tx.popsTask.update({ where: { id: task.id }, data: {
    recommendedPipelines: [...new Set(task.recommendedPipelines.map((slug) => slug === pipeline.slug ? replacement.slug : slug))],
    revision: { increment: 1 },
  } });
}


/**
 * Seeds the template library and the first playbook version the first time
 * POps is used. It never recreates templates the owner has archived or edited.
 */
export async function ensurePopsDefaults() {
  const db = getPopsDb();
  const [pipelineCount, playbookCount] = await Promise.all([db.popsPipeline.count(), db.popsPlaybookVersion.count()]);

  // Explicit additive defaults reach existing installations without overwriting
  // versions the owner has edited or templates they have archived.
  const additions = ["work-implement-change", "work-review-implementation"];
  const templates = pipelineCount === 0
    ? DEFAULT_PIPELINES
    : DEFAULT_PIPELINES.filter((pipeline) => additions.includes(pipeline.slug));
  const existing = pipelineCount === 0
    ? new Set<string>()
    : new Set((await db.popsPipeline.findMany({
      where: { slug: { in: additions } },
      select: { slug: true },
    })).map((pipeline) => pipeline.slug));

  for (const template of templates) {
    if (existing.has(template.slug)) continue;
    await db.popsPipeline.upsert({
        where: { slug: template.slug },
        update: {},
        create: {
          slug: template.slug,
          name: template.name,
          workspace: template.workspace,
          summary: template.summary,
          currentVersion: 1,
          versions: {
            create: {
              version: 1,
              instructions: template.instructions,
              expectedEvidence: template.expectedEvidence,
              changeNote: "Initial template",
              author: "system",
              snapshot: snapshotFor({ ...template, archived: false }),
            },
          },
        },
    });
  }

  if (playbookCount === 0) {
    await db.popsPlaybookVersion.createMany({
      data: [{ version: 1, content: DEFAULT_PLAYBOOK, changeNote: "Initial playbook", author: "system" }],
      skipDuplicates: true,
    });
  }
}

export async function listPipelines(options: { includeArchived?: boolean } = {}) {
  await ensurePopsDefaults();
  return getPopsDb().popsPipeline.findMany({
    where: { deletedAt: null, ...(options.includeArchived ? {} : { archived: false }) },
    orderBy: [{ workspace: "asc" }, { name: "asc" }],
  });
}

export async function getPipeline(slug: string) {
  await ensurePopsDefaults();
  return getPopsDb().popsPipeline.findUnique({
    where: { slug, deletedAt: null },
    include: {
      versions: { orderBy: { version: "desc" } },
      proposals: { where: { status: "pending", taskId: null, runId: null }, orderBy: { createdAt: "asc" } },
    },
  });
}

export async function getPipelineVersion(slug: string, version?: number) {
  const pipeline = await getPipeline(slug);
  if (!pipeline || (version === undefined && pipeline.archived)) return null;
  const wanted = version ?? pipeline.currentVersion;
  const found = pipeline.versions.find((v) => v.version === wanted);
  return found ? { pipeline, version: found } : null;
}

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{2,59}$/;
const PIPELINE_ID_PATTERN = /^c[a-z0-9]{20,39}$/;

/** System templates remain protected even after the owner adds newer versions. */
export function isSystemPipeline(slug: string) {
  return DEFAULT_PIPELINES.some((pipeline) => pipeline.slug === slug);
}

/** A confirmed deletion is a tombstone: never remove immutable versions or runs. */
export async function deletePipeline(id: string, now = new Date()) {
  if (!PIPELINE_ID_PATTERN.test(id)) throw new Error("Invalid pipeline ID.");
  return workTransaction(async (tx) => {
    const pipeline = await tx.popsPipeline.findUnique({
      where: { id },
      include: { versions: { where: { version: 1 }, select: { author: true } } },
    });
    if (!pipeline || pipeline.deletedAt) throw new PopsNotFoundError("Pipeline");
    if (isSystemPipeline(pipeline.slug) || pipeline.versions.some((version) => version.author === "system")) {
      throw new PopsConflictError("System pipelines cannot be deleted.");
    }
    await preservePipelineReferences(tx, pipeline, undefined, now);
    const updated = await tx.popsPipeline.updateMany({
      where: { id, deletedAt: null },
      data: { deletedAt: now },
    });
    if (updated.count !== 1) throw new PopsConflictError("The pipeline changed. Reload and try again.");
    return pipeline.slug;
  });
}

export async function createPipeline(
  input: {
    slug: string;
    name: string;
    workspace: PopsWorkspace | null;
    summary: string;
    instructions: string;
    expectedEvidence: string;
    changeNote?: string;
    modules?: ModuleRefs;
    proposalId?: string;
    proposalRevision?: number;
  },
  now = new Date(),
  options: WriteOptions = {},
) {
  const slug = input.slug.trim().toLowerCase();
  if (!SLUG_PATTERN.test(slug)) throw new Error("Slug must be 3–60 lowercase letters, digits or hyphens.");
  if (!input.name.trim() || !input.instructions.trim()) throw new Error("Name and instructions are required.");
  return libraryWrite(options, async (tx) => {
    const versionFields = await pipelineVersionFields(tx, { ...input, instructions: input.instructions.trim(), expectedEvidence: input.expectedEvidence.trim() }, {
      name: input.name, workspace: input.workspace, summary: input.summary, archived: false,
    }, options.author ?? ownerAuthor);
    const existing = await tx.popsPipeline.findUnique({ where: { slug } });
    if (existing && !existing.deletedAt) throw new PopsConflictError("That slug is taken.");
    if (existing) {
      // Reusing a deleted slug starts a new active version of the same pipeline.
      // Keep its stable identity, immutable earlier versions and historical runs.
      const nextVersion = existing.currentVersion + 1;
      const restored = await tx.popsPipeline.updateMany({
        where: { id: existing.id, deletedAt: { not: null }, currentVersion: existing.currentVersion },
        data: {
          deletedAt: null,
          archived: false,
          name: input.name.trim().slice(0, 120),
          workspace: input.workspace,
          summary: input.summary.trim().slice(0, 400),
          currentVersion: nextVersion,
        },
      });
      if (restored.count !== 1) throw new PopsConflictError("That pipeline changed. Reload and try again.");
      await tx.popsPipelineVersion.create({
        data: {
          pipelineId: existing.id,
          version: nextVersion,
          ...versionFields,
          changeNote: input.changeNote?.trim() || "Recreated after deletion",
          createdAt: now,
        },
      });
      if (input.proposalId) await acceptNewPipelineProposal(tx, input.proposalId, input.proposalRevision, `Recreated as pipeline version ${nextVersion}`, now);
      return tx.popsPipeline.findUniqueOrThrow({ where: { id: existing.id } });
    }
    const pipeline = await tx.popsPipeline.create({
      data: {
        slug,
        name: input.name.trim().slice(0, 120),
        workspace: input.workspace,
        summary: input.summary.trim().slice(0, 400),
        currentVersion: 1,
        versions: {
          create: {
            version: 1,
            ...versionFields,
            changeNote: input.changeNote?.trim() || "Created",
            createdAt: now,
          },
        },
      },
    });
    if (input.proposalId) await acceptNewPipelineProposal(tx, input.proposalId, input.proposalRevision, "Applied as a new pipeline", now);
    return pipeline;
  });
}

async function acceptNewPipelineProposal(tx: WorkTx, id: string, revision: number | undefined, reason: string, now: Date) {
  const proposal = await tx.popsProposal.findUnique({ where: { id, kind: "new_pipeline" } });
  if (!proposal) throw new PopsConflictError("Choose a proposal for a new pipeline.");
  await markProposal(tx, id, "accepted", reason, now, { revision });
}

type PipelineSnapshot = ReturnType<typeof snapshotFor>;

async function pipelineVersionFields(
  tx: WorkTx,
  input: { instructions: string; expectedEvidence: string; modules?: ModuleRefs },
  snapshot: PipelineSnapshot,
  author: LibraryAuthor,
) {
  const { instructions, expectedEvidence } = input;
  if (!instructions.trim() || instructions.includes("\0") || expectedEvidence.includes("\0") || instructions.length > 32000 || expectedEvidence.length > 4000) {
    throw new PopsConflictError("Supply non-empty instructions of up to 32,000 characters and evidence guidance of up to 4,000.");
  }
  const moduleRefs = moduleRefsSchema.parse(input.modules ?? []);
  await resolveModules(tx, moduleRefs);
  return { instructions, expectedEvidence, moduleRefs, snapshot, ...author };
}

async function publishPipeline(
  tx: WorkTx, pipeline: PopsPipeline, current: PopsPipelineVersion, snapshot: PipelineSnapshot,
  content: { instructions: string; expectedEvidence: string; modules?: ModuleRefs },
  reason: string, author: LibraryAuthor, now: Date,
) {
  const previous = pipelineContent(current);
  if (comparablePipelineText(content.instructions) === comparablePipelineText(previous.instructions) &&
      comparablePipelineText(content.expectedEvidence) === comparablePipelineText(previous.expectedEvidence) &&
      hashContent(content.modules ?? []) === hashContent(previous.modules) &&
      hashContent(snapshot) === hashContent(snapshotFor(pipeline))) {
    throw new PopsConflictError("Nothing changed.");
  }
  const fields = await pipelineVersionFields(tx, content, snapshot, author);
  const currentVersion = pipeline.currentVersion + 1;
  await tx.popsPipelineVersion.create({ data: {
    pipelineId: pipeline.id, version: currentVersion,
    ...fields,
    changeNote: reason.trim().slice(0, 800) || "Edited", createdAt: now,
  } });
  const advanced = await tx.popsPipeline.updateMany({
    where: { id: pipeline.id, currentVersion: pipeline.currentVersion, deletedAt: null },
    data: { ...snapshot, currentVersion },
  });
  if (advanced.count !== 1) throw new PopsConflictError("The pipeline changed. Read its current version before retrying.");
  return currentVersion;
}

async function headAndVersion(tx: WorkTx, slug: string, baseVersion?: number) {
  const pipeline = await tx.popsPipeline.findUnique({ where: { slug, deletedAt: null } });
  if (!pipeline) throw new PopsNotFoundError("Pipeline");
  if (baseVersion !== undefined && pipeline.currentVersion !== baseVersion) throw new PopsConflictError("The pipeline changed. Read its current version before retrying.");
  const current = await tx.popsPipelineVersion.findUniqueOrThrow({
    where: { pipelineId_version: { pipelineId: pipeline.id, version: pipeline.currentVersion } },
  });
  return { pipeline, current };
}

function pipelineContent(version: PopsPipelineVersion) {
  return { instructions: version.instructions, expectedEvidence: version.expectedEvidence, modules: moduleRefsSchema.parse(version.moduleRefs) };
}

/** Saves a new immutable version. Earlier versions are never edited. */
export async function savePipelineVersion(
  slug: string,
  input: {
    name?: string; summary?: string; workspace?: PopsWorkspace | null;
    instructions?: string; expectedEvidence?: string; modules?: ModuleRefs;
    changeNote: string; baseVersion?: number;
  },
  author: PopsActor = "human",
  now = new Date(),
  options: WriteOptions = {},
) {
  return libraryWrite(options, async (tx) => {
    const { pipeline, current } = await headAndVersion(tx, slug, input.baseVersion);
    const snapshot = {
      ...snapshotFor(pipeline),
      name: input.name?.trim().slice(0, 120) || pipeline.name,
      summary: input.summary?.trim().slice(0, 400) ?? pipeline.summary,
      workspace: input.workspace === undefined ? pipeline.workspace : input.workspace,
    };
    const old = pipelineContent(current);
    const instructions = input.instructions ?? old.instructions;
    const evidence = input.expectedEvidence ?? old.expectedEvidence;
    const content = {
      instructions: comparablePipelineText(instructions) === comparablePipelineText(old.instructions) ? old.instructions : instructions.trim(),
      expectedEvidence: comparablePipelineText(evidence) === comparablePipelineText(old.expectedEvidence) ? old.expectedEvidence : evidence.trim(),
      modules: input.modules ?? old.modules,
    };
    const editor = options.author ?? (author === "human" ? ownerAuthor : { author });
    return publishPipeline(tx, pipeline, current, snapshot, content, input.changeNote, editor, now);
  });
}

type PipelineReview = { proposalId: string; revision: number; baseVersion: number };

async function pendingPipelineProposal(tx: WorkTx, pipelineId: string, review: PipelineReview) {
  const proposal = await tx.popsProposal.findUnique({
    where: { id: review.proposalId, pipelineId, kind: "pipeline_change", taskId: null, runId: null },
  });
  if (!proposal || proposal.status !== "pending" || proposal.revision !== review.revision) {
    throw new PopsConflictError("The proposal changed. Reload its review.");
  }
  return proposal;
}

export function preparePipelineProposal(slug: string, input: PipelineReview & { instructions: string }) {
  return workTransaction(async (tx) => {
    const { pipeline, current } = await headAndVersion(tx, slug, input.baseVersion);
    const proposal = await pendingPipelineProposal(tx, pipeline.id, input);
    const draft = prepareInstructionDraft(current.instructions, input.instructions, current.version);
    return recordPipelineProposalDraft(tx, proposal, draft);
  });
}

export function approvePipelineProposal(slug: string, input: PipelineReview & { previewHash: string; supersedes?: Record<string, number> }) {
  const { proposalId, revision } = input;
  const key = hashContent(["approve-pipeline-proposal", slug, proposalId, revision]);
  return workMutation(owner, "approve-pipeline-proposal", key, { slug, ...input }, async (tx) => {
    const { pipeline, current } = await headAndVersion(tx, slug, input.baseVersion);
    const proposal = await pendingPipelineProposal(tx, pipeline.id, input);
    const preview = await getPipelineProposalPreview(slug, current, proposal, tx);
    if (!preview) throw new PopsConflictError("Prepare a revision against the current pipeline before approving.");
    if (preview.hash !== input.previewHash) throw new PopsConflictError("The preview changed. Review the current revision.");
    const now = new Date();
    const version = await publishPipeline(tx, pipeline, current, snapshotFor(pipeline),
      { ...pipelineContent(current), instructions: preview.instructions }, proposal.title, ownerAuthor, now);
    await markProposal(tx, proposalId, "accepted", `Applied in pipeline v${version}`, now, { revision });
    await supersedePendingProposals(tx, Object.keys(input.supersedes ?? {}), { id: pipeline.id, kind: "pipeline_change" },
      proposalId, now, ownerAuthor, input.supersedes);
    return { version };
  });
}

export async function setPipelineArchived(
  slug: string, archived: boolean,
  input: { baseVersion?: number; reason?: string; replacement?: string } = {}, options: WriteOptions = {},
) {
  return libraryWrite(options, async (tx) => {
    const { pipeline, current } = await headAndVersion(tx, slug, input.baseVersion);
    if (pipeline.archived === archived) throw new PopsConflictError("This pipeline is already in that state.");
    if (archived) await preservePipelineReferences(tx, pipeline, input.replacement);
    return publishPipeline(tx, pipeline, current, { ...snapshotFor(pipeline), archived }, pipelineContent(current),
      input.reason ?? (archived ? "Retired" : "Restored"), options.author ?? ownerAuthor, new Date());
  });
}

export async function restorePipelineVersion(
  slug: string, baseVersion: number, restoreVersion: number, reason: string, options: WriteOptions = {},
) {
  return libraryWrite(options, async (tx) => {
    const { pipeline, current } = await headAndVersion(tx, slug, baseVersion);
    const earlier = await tx.popsPipelineVersion.findUnique({ where: { pipelineId_version: { pipelineId: pipeline.id, version: restoreVersion } } });
    if (!earlier) throw new PopsNotFoundError("Pipeline version");
    const snapshot = { ...(earlier.snapshot as PipelineSnapshot | null ?? snapshotFor(pipeline)), archived: false };
    return publishPipeline(tx, pipeline, current, snapshot, pipelineContent(earlier), `Restored v${restoreVersion}. ${reason}`, options.author ?? ownerAuthor, new Date());
  });
}

export async function getCurrentPlaybook(version?: number) {
  await ensurePopsDefaults();
  const current = await getPopsDb().popsPlaybookVersion.findFirst({ where: { version }, orderBy: { version: "desc" } });
  if (!current) throw new PopsNotFoundError("Playbook version");
  return current;
}

export async function listPlaybookVersions() {
  return getPopsDb().popsPlaybookVersion.findMany({ orderBy: { version: "desc" } });
}

export async function savePlaybookVersion(
  input: { content?: string; restoreVersion?: number; changeNote: string; baseVersion: number; proposalId?: string; proposalRevision?: number },
  now = new Date(),
  options: WriteOptions = {},
) {
  return libraryWrite(options, async (tx) => {
    const latest = await tx.popsPlaybookVersion.findFirst({ orderBy: { version: "desc" } });
    if ((latest?.version ?? 0) !== input.baseVersion) {
      throw new PopsConflictError("The playbook changed while you were editing. Reload and try again.");
    }
    const restore = input.restoreVersion === undefined ? null : await tx.popsPlaybookVersion.findUnique({ where: { version: input.restoreVersion } });
    if (input.restoreVersion !== undefined && !restore) throw new PopsNotFoundError("Playbook version");
    const content = (restore?.content ?? input.content ?? "").trim();
    if (!content || content.includes("\0") || content.length > 32000) throw new PopsConflictError("Supply a playbook of up to 32,000 characters.");
    const version = (latest?.version ?? 0) + 1;
    // The unique index on version rejects a concurrent save of the same number.
    await tx.popsPlaybookVersion.create({
      data: {
        version,
        content: content + "\n",
        changeNote: (restore ? `Restored v${restore.version}. ${input.changeNote}` : input.changeNote).trim().slice(0, 800) || "Edited",
        ...(options.author ?? ownerAuthor),
        proposalId: input.proposalId,
        createdAt: now,
      },
    });
    if (input.proposalId) {
      const proposal = await tx.popsProposal.findUnique({ where: { id: input.proposalId, kind: "playbook_change" } });
      if (!proposal) throw new PopsConflictError("Choose a playbook proposal.");
      await markProposal(tx, input.proposalId, "accepted", `Applied in playbook v${version}`, now, { revision: input.proposalRevision });
    }
    return version;
  });
}
