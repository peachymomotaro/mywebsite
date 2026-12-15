import type { PopsProposal, Prisma } from "@prisma/client";
import { getPopsDb } from "@/lib/pops/db";
import { PopsConflictError, PopsNotFoundError } from "@/lib/pops/errors";
import { workMutation, workTransaction, type WorkActor, type WorkTx } from "@/lib/pops/lifecycle";
import { ownerAuthor, type LibraryAuthor } from "@/lib/pops/library-author";
import { proposalConsolidateSchema, proposalListSchema, proposalUpdateSchema, proposalWithdrawSchema } from "@/lib/pops/maintenance-schema";
import { comparablePipelineText, prepareInstructionDraft, readInstructionDraft } from "@/lib/pops/pipeline-proposal-review";
import { proposalSchema, type PipelineDraft, type ProposalInput } from "@/lib/pops/validation";

const reusable = { taskId: null, runId: null } as const;
const pipelineInfo = { select: { slug: true, name: true, deletedAt: true } } as const;

export async function recordProposalRevision(tx: WorkTx, row: PopsProposal, action: string, reason: string, author: LibraryAuthor, instructionDraft?: PipelineDraft) {
  const { title, body, rationale, kind, status, pipelineId, affectedPipelineIds, baseVersion, supersededById, reviewNote } = row;
  await tx.popsProposalRevision.create({ data: {
    proposalId: row.id, revision: row.revision, action, reason,
    snapshot: { title, body, rationale, kind, status, pipelineId, affectedPipelineIds, baseVersion, supersededById, reviewNote, ...(instructionDraft && { instructionDraft }) },
    ...author,
  } });
}

async function stateChange(tx: WorkTx, row: PopsProposal, data: Prisma.PopsProposalUpdateManyMutationInput, action: string, reason: string, author: LibraryAuthor, instructionDraft?: PipelineDraft) {
  const changed = await tx.popsProposal.updateManyAndReturn({
    where: { id: row.id, revision: row.revision, status: "pending" },
    data: { ...data, revision: { increment: 1 } },
  });
  if (!changed.length) throw new PopsConflictError("The proposal changed. Read its current revision before retrying.");
  await recordProposalRevision(tx, changed[0], action, reason, author, instructionDraft);
  return changed[0];
}

export function recordPipelineProposalDraft(tx: WorkTx, row: PopsProposal, draft: PipelineDraft) {
  return stateChange(tx, row, {}, "prepared", `Prepared against pipeline v${draft.baseVersion}`, ownerAuthor, draft);
}

async function loadPending(tx: WorkTx, id: string, revision: number) {
  const row = await tx.popsProposal.findUnique({ where: { id, ...reusable } });
  if (!row) throw new PopsNotFoundError("Proposal");
  if (row.status !== "pending" || row.revision !== revision) {
    throw new PopsConflictError("The proposal is no longer pending at this revision.");
  }
  return row;
}

async function supersedeRows(tx: WorkTx, prior: PopsProposal[], replacementId: string, reason: string, author: LibraryAuthor, now: Date) {
  for (const row of prior) await stateChange(tx, row, {
    status: "superseded", supersededById: replacementId, reviewNote: reason, reviewedAt: now,
  }, "superseded", reason, author);
}

/** Legacy same-target replacement uses the same audit and transition as consolidation. */
export async function supersedePendingProposals(
  tx: WorkTx, ids: string[], target: { id: string; kind: "pipeline_change" | "playbook_change" },
  replacementId: string, now: Date, author: LibraryAuthor = ownerAuthor, revisions?: Record<string, number>,
) {
  const unique = [...new Set(ids)];
  if (!unique.length) return;
  const prior = await tx.popsProposal.findMany({ where: { id: { in: unique }, ...reusable, status: "pending", kind: target.kind } });
  if (prior.length !== unique.length || prior.some((p) => (p.pipelineId ?? "") !== target.id)) {
    throw new PopsConflictError("Supersession requires pending proposals for the same pipeline or playbook.");
  }
  if (revisions && prior.some((row) => revisions[row.id] !== row.revision)) {
    throw new PopsConflictError("A source proposal changed. Read its current revision.");
  }
  await supersedeRows(tx, prior, replacementId, `Replaced by ${replacementId}`, author, now);
}

async function pipelineTargets(tx: WorkTx, slugs: string[]) {
  if (slugs.length < 2 || new Set(slugs).size !== slugs.length) {
    throw new PopsConflictError("Name at least two distinct pipelines for a shared standard.");
  }
  const pipelines = await tx.popsPipeline.findMany({ where: { slug: { in: slugs }, deletedAt: null }, select: { id: true } });
  if (pipelines.length !== slugs.length) throw new PopsNotFoundError("Affected pipeline");
  return pipelines.map(({ id }) => id).sort();
}

export async function createProposal(input: ProposalInput, now = new Date(), author: LibraryAuthor = ownerAuthor, transaction?: WorkTx) {
  const data = proposalSchema.parse(input);
  const write = async (tx: WorkTx) => {
    const dedupeKey = data.idempotencyKey ? `proposal:${author.credentialId ?? "owner"}:${data.idempotencyKey}` : undefined;
    if (dedupeKey) {
      const existing = await tx.popsProposal.findFirst({ where: { dedupeKey: { in: [dedupeKey, `proposal:${data.idempotencyKey}`] } } });
      if (existing) {
        if (existing.kind !== data.kind || existing.title !== data.title || existing.body !== data.body || existing.rationale !== data.rationale) {
          throw new PopsConflictError("This submission key has already been used.");
        }
        if (existing.kind === "pipeline_change") {
          const revision = await tx.popsProposalRevision.findUnique({
            where: { proposalId_revision: { proposalId: existing.id, revision: 1 } },
            select: { snapshot: true },
          });
          const saved = readInstructionDraft(revision?.snapshot);
          const submitted = data.instructionDraft;
          if (saved?.baseVersion !== submitted?.baseVersion || (saved && submitted &&
              comparablePipelineText(saved.instructions) !== comparablePipelineText(submitted.instructions))) {
            throw new PopsConflictError("This submission key has already been used.");
          }
        }
        return { proposal: existing, duplicate: true };
      }
    }
    const pipeline = data.kind === "pipeline_change"
      ? await tx.popsPipeline.findUnique({ where: { slug: data.pipelineSlug || "", deletedAt: null } }) : null;
    if (data.kind === "pipeline_change" && !pipeline) throw new PopsNotFoundError("Pipeline");
    if (data.supersedes.length && data.kind !== "pipeline_change" && data.kind !== "playbook_change") {
      throw new PopsConflictError("Only pipeline and playbook change proposals can replace proposals through this action.");
    }
    if (data.taskId && !await tx.popsTask.findUnique({ where: { id: data.taskId, deletedAt: null } })) throw new PopsNotFoundError("Task");
    if (data.pipelineSlugs && data.kind !== "shared_standard") throw new PopsConflictError("Multiple pipeline targets belong to a shared standard.");
    const affectedPipelineIds = data.kind === "shared_standard" ? await pipelineTargets(tx, data.pipelineSlugs ?? []) : [];
    let instructionDraft: PipelineDraft | undefined;
    if (data.instructionDraft) {
      if (!pipeline || data.taskId) throw new PopsConflictError("Instruction drafts belong to reusable pipeline change proposals.");
      if (pipeline.currentVersion !== data.instructionDraft.baseVersion) {
        throw new PopsConflictError("The pipeline changed. Prepare the proposal against its current version.");
      }
      const current = await tx.popsPipelineVersion.findUniqueOrThrow({
        where: { pipelineId_version: { pipelineId: pipeline.id, version: pipeline.currentVersion } },
        select: { instructions: true },
      });
      instructionDraft = prepareInstructionDraft(current.instructions, data.instructionDraft.instructions, pipeline.currentVersion);
    }
    const proposal = await tx.popsProposal.create({ data: {
      kind: data.kind, pipelineId: pipeline?.id, affectedPipelineIds, baseVersion: pipeline?.currentVersion, taskId: data.taskId,
      title: data.title, body: data.body, rationale: data.rationale, dedupeKey, createdAt: now,
    } });
    await recordProposalRevision(tx, proposal, "created", data.rationale || "Submitted for review", author, instructionDraft);
    if (data.supersedes.length && (data.kind === "pipeline_change" || data.kind === "playbook_change")) {
      await supersedePendingProposals(tx, data.supersedes, { id: pipeline?.id ?? "", kind: data.kind }, proposal.id, now, author, data.supersedesRevisions);
    }
    return { proposal, duplicate: false };
  };
  return transaction ? write(transaction) : workTransaction(write);
}

export async function listProposals(status: "pending" | "accepted" | "rejected" = "pending") {
  return getPopsDb().popsProposal.findMany({
    where: { ...reusable, status, OR: [{ pipelineId: null }, { pipeline: { deletedAt: null } }] },
    orderBy: { createdAt: status === "pending" ? "asc" : "desc" }, take: 100,
    include: { pipeline: pipelineInfo, task: { select: { id: true, title: true } } },
  });
}

export async function listReviewedPipelineProposals(pipelineId: string) {
  return getPopsDb().popsProposal.findMany({
    where: { status: { not: "pending" }, ...reusable, OR: [{ pipelineId }, { affectedPipelineIds: { has: pipelineId } }] },
    orderBy: { reviewedAt: "desc" }, take: 100,
    select: { id: true, title: true, supersededById: true, reviewNote: true, status: true },
  });
}

export function listRetiredProposals() {
  return getPopsDb().popsProposal.findMany({
    where: { ...reusable, status: { in: ["superseded", "withdrawn"] } },
    orderBy: { reviewedAt: "desc" }, take: 20,
    select: { id: true, title: true, status: true, reviewNote: true },
  });
}

export function getProposal(id: string) {
  return getPopsDb().popsProposal.findUnique({ where: { id }, include: { pipeline: pipelineInfo } });
}

export async function proposalDetail(id: string) {
  const db = getPopsDb();
  const proposal = await db.popsProposal.findUnique({
    where: { id, ...reusable },
    include: { pipeline: pipelineInfo, revisions: { orderBy: { revision: "desc" } } },
  });
  if (!proposal) throw new PopsNotFoundError("Proposal");
  const [affected, sources] = await Promise.all([
    db.popsPipeline.findMany({ where: { id: { in: [...proposal.affectedPipelineIds, ...(proposal.pipelineId ? [proposal.pipelineId] : [])] } }, select: { id: true, slug: true, name: true } }),
    db.popsProposal.findMany({ where: { supersededById: id, ...reusable }, select: { id: true, title: true, revision: true, pipelineId: true, affectedPipelineIds: true } }),
  ]);
  return { proposal, affectedPipelines: affected, supersedes: sources };
}

export async function searchProposals(raw: unknown) {
  const { status, kind, cursor, limit, pipeline } = proposalListSchema.parse(raw);
  const db = getPopsDb();
  const target = pipeline && await db.popsPipeline.findUnique({ where: { slug: pipeline }, select: { id: true } });
  if (pipeline && !target) throw new PopsNotFoundError("Pipeline");
  const rows = await db.popsProposal.findMany({
    where: { ...reusable, kind, status: status === "all" ? undefined : status, id: cursor ? { gt: cursor } : undefined,
      ...(target ? { OR: [{ pipelineId: target.id }, { affectedPipelineIds: { has: target.id } }] } : {}) },
    orderBy: { id: "asc" }, take: limit + 1,
    include: { pipeline: pipelineInfo, revisions: { orderBy: { revision: "desc" }, select: { author: true, actorLabel: true, credentialId: true, revision: true }, take: 1 } },
  });
  const visible = rows.slice(0, limit);
  const ids = [...new Set(visible.flatMap((row) => [...row.affectedPipelineIds, ...(row.pipelineId ? [row.pipelineId] : [])]))];
  const affected = ids.length ? await db.popsPipeline.findMany({ where: { id: { in: ids } }, select: { id: true, slug: true, name: true } }) : [];
  return { proposals: visible.map((row) => ({
    ...row, affectedPipelines: affected.filter(({ id }) => row.pipelineId === id || row.affectedPipelineIds.includes(id)),
  })), nextCursor: rows.length > limit ? visible.at(-1)?.id : null };
}

export function amendProposal(raw: unknown, actor: WorkActor, author: LibraryAuthor) {
  const { key, proposalId, revision, reason, ...data } = proposalUpdateSchema.parse(raw);
  return workMutation(actor, "proposal-amend", key, { proposalId, revision, reason, data }, async (tx) => {
    const row = await stateChange(tx, await loadPending(tx, proposalId, revision), data, "amended", reason, author);
    return { proposalId, revision: row.revision, status: row.status };
  });
}

export function withdrawProposal(raw: unknown, actor: WorkActor, author: LibraryAuthor) {
  const { key, proposalId, revision, reason } = proposalWithdrawSchema.parse(raw);
  return workMutation(actor, "proposal-withdraw", key, { proposalId, revision, reason }, async (tx) => {
    const row = await stateChange(tx, await loadPending(tx, proposalId, revision), {
      status: "withdrawn", reviewNote: reason, reviewedAt: new Date(),
    }, "withdrawn", reason, author);
    return { proposalId, revision: row.revision, status: row.status };
  });
}

export function consolidateProposals(raw: unknown, actor: WorkActor, author: LibraryAuthor) {
  const { key, target, sources, reason, ...content } = proposalConsolidateSchema.parse(raw);
  return workMutation(actor, "proposal-consolidate", key, { target, sources, reason, content }, async (tx) => {
    const originals = await Promise.all(sources.map(({ proposalId, revision }) => loadPending(tx, proposalId, revision)));
    let targets: string[] = [];
    let pipelineId: string | undefined;
    let baseVersion: number | undefined;
    if (target.kind === "shared_standard") {
      targets = await pipelineTargets(tx, target.pipelines);
      const sourceTargets = [...new Set(originals.flatMap((row) => row.pipelineId ? [row.pipelineId] : row.affectedPipelineIds))].sort();
      if (targets.join(",") !== sourceTargets.join(",") ||
        originals.some(({ kind }) => kind !== "pipeline_change" && kind !== "shared_standard")) {
        throw new PopsConflictError("A shared standard must cover exactly the affected pipelines of its sources.");
      }
    } else if (target.kind === "pipeline_change") {
      const pipeline = await tx.popsPipeline.findUnique({ where: { slug: target.pipeline, deletedAt: null } });
      if (!pipeline || originals.some((row) => row.kind !== target.kind || row.pipelineId !== pipeline.id)) {
        throw new PopsConflictError("All source proposals must target this pipeline.");
      }
      pipelineId = pipeline.id;
      baseVersion = pipeline.currentVersion;
    } else if (originals.some((row) => row.kind !== target.kind && !(target.kind === "playbook_change" && row.kind === "playbook_observation"))) {
      throw new PopsConflictError("All source proposals must affect the same kind of work.");
    }
    const proposal = await tx.popsProposal.create({ data: {
      ...content, kind: target.kind, pipelineId, baseVersion, affectedPipelineIds: targets,
    } });
    await recordProposalRevision(tx, proposal, "consolidated", reason, author);
    await supersedeRows(tx, originals, proposal.id, reason, author, new Date());
    return { proposalId: proposal.id, revision: proposal.revision, status: proposal.status };
  });
}

export async function markProposal(
  tx: WorkTx, id: string, status: "accepted" | "rejected" | "superseded", reason: string, now: Date,
  options: { revision?: number; replacementId?: string; author?: LibraryAuthor } = {},
) {
  const row = await tx.popsProposal.findUnique({ where: { id } });
  if (!row || row.status !== "pending" || (options.revision !== undefined && options.revision !== row.revision)) {
    throw new PopsConflictError("The proposal changed. Read its current revision before retrying.");
  }
  return stateChange(tx, row, {
    status, reviewedAt: now, reviewNote: reason, supersededById: options.replacementId,
  }, status, reason, options.author ?? ownerAuthor);
}

export async function reviewProposal(id: string, status: "accepted" | "rejected", reason: string, now = new Date(), revision?: number) {
  return workTransaction(async (tx) => {
    if (status === "accepted" && await tx.popsProposal.findUnique({ where: { id, kind: "pipeline_change" }, select: { id: true } })) {
      throw new PopsConflictError("Use Approve and apply from the pipeline review.");
    }
    return markProposal(tx, id, status, reason.slice(0, 500), now, { revision });
  });
}
