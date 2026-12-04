import type { PopsDraftQuestion, PopsDraftReference, PopsDraftResponse } from "@prisma/client";
import { getPopsDb } from "@/lib/pops/db";
import { PopsConflictError, PopsNotFoundError } from "@/lib/pops/errors";
import { hashContent } from "@/lib/pops/hash";
import { owner, workMutation, workTransaction, type WorkTx } from "@/lib/pops/lifecycle";
import { obsidianEnabled } from "@/lib/pops/obsidian-config";
import {
  answerDraftSchema, dismissDraftSchema, draftVersionSchema, inspectDraftSchema, linkDraftSchema, ownerDraftSchema,
} from "@/lib/pops/obsidian-schema";

type ResearchAuthor = { id: string; name: string };
const ownerAuthor = { id: owner.id, name: "Owner" };

function requireObsidian() {
  if (!obsidianEnabled()) throw new PopsNotFoundError("Obsidian research");
}

async function ownerIdea(tx: Pick<WorkTx, "popsIdea">, ideaId: string) {
  const idea = await tx.popsIdea.findFirst({
    where: { id: ideaId, source: "owner" }, select: { id: true, title: true, notes: true, projectId: true },
  });
  if (!idea) throw new PopsNotFoundError("Owner idea");
  return idea;
}

async function getReference(tx: WorkTx, ideaId: string, referenceId: string) {
  const reference = await tx.popsDraftReference.findFirst({
    where: { id: referenceId, ideaId, idea: { source: "owner" } },
  });
  if (!reference) throw new PopsNotFoundError("Note reference");
  return reference;
}

async function getQuestion(tx: WorkTx, referenceId: string, questionId: string) {
  const question = await tx.popsDraftQuestion.findFirst({
    where: { id: questionId, referenceId },
    include: { responses: { orderBy: { revision: "desc" }, take: 1 } },
  });
  if (!question) throw new PopsNotFoundError("Research question");
  return question;
}

function expectRevision(current: number, expected: number) {
  if (current !== expected) throw new PopsConflictError("Research changed. Read the idea again before saving.");
}

function questionStatus(reference: PopsDraftReference, question: PopsDraftQuestion, latest?: PopsDraftResponse):
  "dismissed" | "stale" | "unanswered" | PopsDraftResponse["kind"] {
  if (question.dismissed) return "dismissed";
  if (question.sha256 !== reference.sha256 || (latest && latest.sha256 !== reference.sha256)) return "stale";
  return latest?.kind ?? "unanswered";
}

export async function readIdeaResearch(ideaId: string) {
  requireObsidian();
  const idea = await ownerIdea(getPopsDb(), ideaId);
  const references = await getPopsDb().popsDraftReference.findMany({
    where: { ideaId }, orderBy: [{ relationship: "asc" }, { path: "asc" }],
    include: { questions: {
      orderBy: [{ lineStart: "asc" }, { anchor: "asc" }],
      include: { responses: { orderBy: { revision: "desc" } } },
    } },
  });
  return { idea, references: references.map((reference) => ({
    ...reference, questions: reference.questions.map((question) => ({
      ...question, status: questionStatus(reference, question, question.responses[0]),
    })),
  })) };
}

export async function readAgentResearch({ ideaId, referenceId, afterQuestionId }: {
  ideaId: string; referenceId?: string; afterQuestionId?: string;
}) {
  requireObsidian();
  const db = getPopsDb();
  const { id, title, projectId } = await ownerIdea(db, ideaId);
  const references = await db.popsDraftReference.findMany({ where: { ideaId }, orderBy: { path: "asc" } });
  const idea = { id, title, projectId };
  if (!referenceId) return { idea, references };
  const reference = references.find(({ id }) => id === referenceId);
  if (!reference) throw new PopsNotFoundError("Note reference");
  const rows = await db.popsDraftQuestion.findMany({
    where: { referenceId, ...(afterQuestionId ? { id: { gt: afterQuestionId } } : {}) },
    orderBy: { id: "asc" }, take: 26,
    include: { responses: { orderBy: { revision: "desc" }, take: 1 } },
  });
  const questions = rows.slice(0, 25).map(({ responses: [latest], ...question }) => ({
    ...question, latest, status: questionStatus(reference, question, latest),
  }));
  return { idea, reference, questions, nextQuestionId: rows.length > 25 ? questions.at(-1)?.id : undefined };
}

export function appendDraftReference(raw: unknown, author: ResearchAuthor) {
  requireObsidian();
  const { ideaId, key, ...note } = linkDraftSchema.parse(raw);
  return workMutation({ kind: "agent", id: author.id }, "obsidian-link", key, { ideaId, note }, async (tx) => {
    await ownerIdea(tx, ideaId);
    const existing = await tx.popsDraftReference.findUnique({
      where: { ideaId_vaultId_path: { ideaId, vaultId: note.vaultId, path: note.path } },
    });
    if (existing) return { referenceId: existing.id, revision: existing.revision };
    const reference = await tx.popsDraftReference.create({ data: { ideaId, ...note } });
    return { referenceId: reference.id, revision: reference.revision };
  });
}

export function saveOwnerReference(ideaId: string, raw: unknown, target?: { referenceId: string; revision: number }) {
  requireObsidian();
  const note = ownerDraftSchema.parse(raw);
  return workTransaction(async (tx) => {
    await ownerIdea(tx, ideaId);
    const existing = await tx.popsDraftReference.findUnique({
      where: { ideaId_vaultId_path: { ideaId, vaultId: note.vaultId, path: note.path } },
    });
    if (!target) return existing ?? tx.popsDraftReference.create({ data: { ideaId, ...note } });
    const reference = await getReference(tx, ideaId, target.referenceId);
    expectRevision(reference.revision, target.revision);
    if (existing && existing.id !== reference.id) throw new PopsConflictError("That note is already linked to this idea.");
    const moved = reference.path !== note.path || reference.vaultId !== note.vaultId;
    if (!note.keepQuestionText && reference.keepQuestionText) {
      await tx.popsDraftQuestion.updateMany({ where: { referenceId: reference.id }, data: { text: null } });
    }
    return tx.popsDraftReference.update({
      where: { id: reference.id },
      data: { ...note, revision: { increment: 1 }, ...(moved ? { sha256: null, inspectedAt: null } : {}) },
    });
  });
}

export function unlinkOwnerReference(raw: unknown) {
  requireObsidian();
  const { ideaId, referenceId, revision } = draftVersionSchema.parse(raw);
  return workTransaction(async (tx) => {
    const reference = await getReference(tx, ideaId, referenceId);
    expectRevision(reference.revision, revision);
    await tx.popsDraftReference.delete({ where: { id: referenceId } });
  });
}

export function recordDraftInspection(raw: unknown, author: ResearchAuthor) {
  requireObsidian();
  const { key, ...input } = inspectDraftSchema.parse(raw);
  const { ideaId, referenceId, revision, vaultId, path, sha256, questions } = input;
  return workMutation({ kind: "agent", id: author.id }, "obsidian-inspect", key, input, async (tx) => {
    const reference = await getReference(tx, ideaId, referenceId);
    expectRevision(reference.revision, revision);
    if (reference.path !== path || reference.vaultId !== vaultId) throw new PopsConflictError("Inspect the linked note path before submitting questions.");
    const updated = await tx.popsDraftReference.update({
      where: { id: referenceId },
      data: { sha256, inspectedAt: new Date(), ...(sha256 !== reference.sha256 ? { revision: { increment: 1 } } : {}) },
    });
    const observed = [];
    for (const { anchor, lineStart, lineEnd, text } of questions) {
      const data = { lineStart, lineEnd, sha256, ...(reference.keepQuestionText && text ? { text } : {}) };
      observed.push(await tx.popsDraftQuestion.upsert({
        where: { referenceId_anchor: { referenceId, anchor } },
        create: { referenceId, anchor, ...data }, update: data,
        select: { id: true, anchor: true, revision: true },
      }));
    }
    return { referenceId, revision: updated.revision, questions: observed };
  });
}

export function recordDraftResponse(raw: unknown, author = ownerAuthor, kind: "owner" | "agent" = "owner") {
  requireObsidian();
  const { key, ...input } = answerDraftSchema.parse(raw);
  const { ideaId, referenceId, questionId, revision, sha256, response } = input;
  return workMutation({ kind, id: author.id }, "obsidian-answer", key, input, async (tx) => {
    const reference = await getReference(tx, ideaId, referenceId);
    const question = await getQuestion(tx, referenceId, questionId);
    if (sha256 !== reference.sha256 || sha256 !== question.sha256 || question.dismissed) {
      throw new PopsConflictError("The question is dismissed or no longer current. Read the latest inspection before saving.");
    }
    const latest = question.responses[0];
    if (latest?.sha256 === sha256) {
      const { kind, summary, argument, suggestion, sources } = latest;
      if (hashContent({ kind, summary, argument, suggestion, sources }) === hashContent(response)) {
        return { responseId: latest.id, revision: question.revision };
      }
    }
    expectRevision(question.revision, revision);
    const saved = await tx.popsDraftResponse.create({
      data: { questionId, revision: revision + 1, sha256, authorId: author.id, authorName: author.name, ...response },
    });
    await tx.popsDraftQuestion.update({ where: { id: questionId }, data: { revision: saved.revision } });
    return { responseId: saved.id, revision: saved.revision };
  });
}

export function dismissOwnerQuestion(raw: unknown) {
  requireObsidian();
  const { ideaId, referenceId, questionId, revision, dismissed } = dismissDraftSchema.parse(raw);
  return workTransaction(async (tx) => {
    await getReference(tx, ideaId, referenceId);
    const question = await getQuestion(tx, referenceId, questionId);
    expectRevision(question.revision, revision);
    await tx.popsDraftQuestion.update({
      where: { id: questionId }, data: { dismissed, revision: { increment: 1 } },
    });
  });
}
