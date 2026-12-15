import { randomUUID } from "node:crypto";
import { Prisma, type PopsTask } from "@prisma/client";
import { getPopsDb } from "@/lib/pops/db";
import { PopsConflictError, PopsNotFoundError } from "@/lib/pops/errors";
import { hashContent } from "@/lib/pops/hash";
import { dbDay, dayString, datesInOrder, ownerDay } from "@/lib/pops/task-dates";
import {
  answerSchema, consolidateSchema, createWorkSchema, editWorkSchema, evidenceSchema, idSchema, normalise,
  questionSchema, submitWorkSchema, taskFilterSchema, type WorkDeliverables, type WorkQuestion,
} from "@/lib/pops/lifecycle-schema";

export type WorkActor = { kind: "owner" | "agent" | "worker"; id: string };
export const owner: WorkActor = { kind: "owner", id: "owner" };
export type WorkTx = Prisma.TransactionClient;
type Answer = { question: string; answer: string };
const DAY = 86_400_000;
const LEASE_MS = 30 * 60_000;
export const automaticFailureQuestion = "The automatic pull request check could not advance this task. What should happen next?";

export async function workTransaction<T>(fn: (tx: WorkTx) => Promise<T>) {
  return getPopsDb().$transaction(async (tx) => {
    // One owner and short database-only mutations. This also serialises
    // cross-task deduplication, parent reassignment and idea promotion.
    await tx.$queryRaw`SELECT 1::int FROM pg_advisory_xact_lock(1379392755)`;
    return fn(tx);
  });
}

export async function workMutation<Result extends Prisma.InputJsonObject>(actor: WorkActor, operation: string, key: string, payload: unknown, fn: (tx: WorkTx) => Promise<Result>) {
  const now = new Date();
  const receiptKey = hashContent([actor.kind, actor.id, key]);
  const digest = hashContent({ operation, payload });
  return workTransaction(async (tx) => {
    await tx.popsMutationReceipt.deleteMany({ where: { expiresAt: { lte: now } } });
    const previous = await tx.popsMutationReceipt.findUnique({ where: { key: receiptKey } });
    if (previous) {
      if (previous.digest !== digest) throw new PopsConflictError("This submission key has already been used.");
      return { ...(previous.result as Result), duplicate: true };
    }
    const result = await fn(tx);
    await tx.popsMutationReceipt.create({ data: { key: receiptKey, digest, result, expiresAt: new Date(now.getTime() + 7 * DAY) } });
    return { ...result, duplicate: false };
  });
}

export async function readWorkForMutation(tx: WorkTx, id: string, revision: number) {
  const task = await tx.popsTask.findUnique({ where: { id } });
  if (!task) throw new PopsNotFoundError("Task");
  if (task.revision !== revision) throw new PopsConflictError("Task changed. Read it again before acting.");
  return task;
}

function answersOf(task: PopsTask) {
  return task.answers as unknown as Answer[];
}

function questionData(task: PopsTask, question: WorkQuestion) {
  const key = normalise(question.text);
  if (!key || answersOf(task).some((answer) => normalise(answer.question) === key)) {
    throw new PopsConflictError("This question already has an answer. Read the previous answers.");
  }
  return { turn: "human" as const, question, nextAction: null };
}

export function githubPullRequest(url: string) {
  const parsed = new URL(url);
  const match = /^\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)\/pull\/([1-9][0-9]*)\/?$/.exec(parsed.pathname);
  if (!match || parsed.origin !== "https://github.com" || parsed.username || parsed.password) {
    throw new PopsConflictError("Provide a GitHub pull request URL.");
  }
  return { owner: match[1], repo: match[2], number: match[3], url: `https://github.com/${match[1]}/${match[2]}/pull/${match[3]}` };
}

async function checkDuplicate(tx: WorkTx, title: string, scope: { workspace: PopsTask["workspace"]; projectId: string | null }, exclude?: string) {
  const key = normalise(title);
  if (!key) throw new PopsConflictError("The objective must contain a word or number.");
  const candidates = await tx.popsTask.findMany({
    where: { workspace: scope.workspace, OR: [{ projectId: scope.projectId }, { projectId: null, turn: null }], id: exclude ? { not: exclude } : undefined, deletedAt: null },
    select: { id: true, title: true, objectiveKey: true },
  });
  const match = candidates.find((task) => (task.objectiveKey ?? normalise(task.title)) === key);
  if (match) throw new PopsConflictError(`An equivalent task already exists (${match.id}).`);
  return key;
}

export async function insertWork(tx: WorkTx, raw: unknown, actor: WorkActor) {
  const input = createWorkSchema.parse(raw);
  if (actor.kind === "worker") throw new PopsConflictError("The automatic runner cannot create tasks.");
  if (actor.kind === "agent" && ((!input.projectId && !input.originTaskId) || !input.reason)) {
    throw new PopsConflictError("Autonomous creation requires a project or originating task and a concrete reason.");
  }
  const parent = input.originTaskId ? await tx.popsTask.findUnique({ where: { id: input.originTaskId } }) : null;
  if (input.originTaskId && (!parent || parent.deletedAt)) throw new PopsNotFoundError("Originating task");
  const projectId = input.projectId ?? parent?.projectId ?? null;
  const project = projectId ? await tx.popsProject.findUnique({ where: { id: projectId } }) : null;
  if (projectId && !project) throw new PopsNotFoundError("Project");
  if (parent?.projectId && projectId !== parent.projectId) throw new PopsConflictError("Use the originating task’s project.");
  const workspace = project?.workspace ?? parent?.workspace ?? input.workspace;
  if (!workspace) throw new PopsConflictError("Choose a workspace for this standalone task.");
  const objectiveKey = await checkDuplicate(tx, input.title, { workspace, projectId });
  const task = await tx.popsTask.create({ data: {
    title: input.title, objectiveKey, description: input.description, completionCondition: input.completionCondition,
    workspace, projectId, parentId: parent?.id, evidence: input.evidence, createdBy: actor.kind === "owner" ? "human" : "agent",
    summary: input.reason, startDate: dbDay(input.startDate), dueDate: dbDay(input.dueDate),
    ...(input.initial.turn === "agent"
      ? { turn: "agent", nextAction: input.initial.nextAction }
      : { turn: "human", question: input.initial.question }),
  } });
  return { taskId: task.id, revision: task.revision, action: "created" };
}

export function createWork(raw: unknown, actor: WorkActor) {
  const input = createWorkSchema.parse(raw);
  return workMutation(actor, "create", input.key, input, (tx) => insertWork(tx, input, actor));
}

export function editWork(id: string, raw: unknown, actor: WorkActor) {
  const { key, revision, ...input } = editWorkSchema.parse(raw);
  return workMutation(actor, "edit", key, { id, revision, input }, async (tx) => {
    const task = await readWorkForMutation(tx, id, revision);
    if (input.autoPrUrl !== undefined && actor.kind !== "owner") throw new PopsConflictError("The owner enables automatic execution.");
    const projectId = input.projectId === undefined ? task.projectId : input.projectId;
    const project = projectId ? await tx.popsProject.findUnique({ where: { id: projectId } }) : null;
    if (projectId && !project) throw new PopsNotFoundError("Project");
    const workspace = project?.workspace ?? task.workspace;
    const objectiveKey = task.turn ? await checkDuplicate(tx, input.title ?? task.title, { workspace, projectId }, id) : null;
    const startDate = input.startDate === undefined ? dayString(task.startDate) : input.startDate;
    const dueDate = input.dueDate === undefined ? dayString(task.dueDate) : input.dueDate;
    if (!datesInOrder(startDate, dueDate)) throw new PopsConflictError("Start date must not be after the due date.");
    const autoPrUrl = input.autoPrUrl == null ? input.autoPrUrl : githubPullRequest(input.autoPrUrl).url;
    if (autoPrUrl) {
      const pull = githubPullRequest(autoPrUrl);
      if (!project?.repositories.some((repo) => repo.toLowerCase() === `${pull.owner}/${pull.repo}`.toLowerCase())) {
        throw new PopsConflictError("Link the pull request’s repository to this project first.");
      }
    }
    await tx.popsTask.update({ where: { id }, data: {
      ...input, startDate: dbDay(input.startDate), dueDate: dbDay(input.dueDate), autoPrUrl: projectId === task.projectId ? autoPrUrl : autoPrUrl ?? null,
      projectId, workspace, objectiveKey, revision: { increment: 1 }, leaseKey: null, leaseUntil: null, retryAfter: null, autoAttempts: 0,
    } });
    return { taskId: id, revision: revision + 1, action: "edited" };
  });
}

export async function ensureDeliverablesResolved(tx: WorkTx, task: PopsTask, actor: WorkActor, delivery: boolean) {
  if (actor.kind === "owner" || delivery) return;
  const legacyRuns = await tx.popsAgentRun.findMany({ where: { taskId: task.id }, select: { artefacts: true } });
  if ((task.deliverables as unknown as WorkDeliverables).length ||
      legacyRuns.some((run) => Array.isArray(run.artefacts) && run.artefacts.some((item) =>
        item && typeof item === "object" && !Array.isArray(item) &&
        (item.kind === "anki_cards" || (!item.url && (item.summary || item.kind === "document" || item.kind === "dataset")))))) {
    throw new PopsConflictError("Verify delivery of the useful output before deleting, or ask the owner where it should go.");
  }
}

export async function removeWork(tx: WorkTx, task: PopsTask, parentId: string | null) {
  await tx.popsTask.updateMany({
    where: { parentId: task.id },
    data: { parentId, revision: { increment: 1 }, leaseKey: null, leaseUntil: null },
  });
  await tx.popsTask.delete({ where: { id: task.id } });
}

export function submitWork(id: string, raw: unknown, actor: WorkActor) {
  const { key, revision, outcome, ...input } = submitWorkSchema.parse(raw);
  return workMutation(actor, "submit", key, { id, revision, outcome, input }, async (tx) => {
    const task = await readWorkForMutation(tx, id, revision);
    const liveLease = !!task.leaseUntil && task.leaseUntil > new Date();
    if (input.leaseKey && (!liveLease || input.leaseKey !== task.leaseKey)) {
      throw new PopsConflictError("The execution lease has expired or changed.");
    }
    if (actor.kind !== "owner" && liveLease && input.leaseKey !== task.leaseKey) {
      throw new PopsConflictError("This task is already claimed.");
    }
    if (actor.kind === "worker" && (!input.leaseKey || task.turn !== "agent")) {
      throw new PopsConflictError("Automatic results require a live lease on agent work.");
    }
    if (actor.kind !== "owner" && task.turn === "human" && outcome.action === "continue") {
      throw new PopsConflictError("This task is on the owner’s turn.");
    }
    if (outcome.action === "delete") {
      await ensureDeliverablesResolved(tx, task, actor, !!outcome.delivery);
      await removeWork(tx, task, task.parentId);
      return { taskId: id, action: "deleted" };
    }
    if (outcome.action === "continue" && normalise(outcome.nextAction) === normalise(task.nextAction ?? "")) {
      throw new PopsConflictError("That next action is already current. Submit a useful change or ask a question.");
    }
    if (outcome.action === "ask" && task.turn === "human" &&
        normalise(outcome.question.text) === normalise(questionSchema.parse(task.question).text)) {
      throw new PopsConflictError("This question is already pending.");
    }
    const completionCondition = input.completionCondition ?? task.completionCondition;
    if (!completionCondition) throw new PopsConflictError("Set a completion condition when adopting a legacy task.");
    const objectiveKey = task.objectiveKey ?? await checkDuplicate(tx, task.title, task, id);
    if (input.deliverables?.length && (task.deliverables as WorkDeliverables).length + input.deliverables.length > 12) {
      throw new PopsConflictError("Deliver or resolve the outstanding output before adding more.");
    }
    const legacyAnswers: Answer[] = task.turn ? [] : (await tx.popsDecision.findMany({
      where: { taskId: id, status: "answered" }, select: { question: true, response: true, chosenOption: true },
    })).map(({ question, response, chosenOption }) => ({ question, answer: [chosenOption, response].filter(Boolean).join(" — ") }));
    const answers = [...answersOf(task), ...legacyAnswers];
    const state = outcome.action === "continue"
      ? { turn: "agent" as const, question: Prisma.DbNull, nextAction: outcome.nextAction }
      : questionData({ ...task, answers }, outcome.question);
    await tx.popsTask.update({ where: { id }, data: {
      ...state, objectiveKey, completionCondition, answers, deletedAt: null,
      ...(input.summary !== undefined ? { summary: input.summary } : {}),
      ...(input.evidence ? { evidence: [...new Map([...input.evidence, ...evidenceSchema.parse(task.evidence)].map((link) => [link.url, link])).values()].slice(0, 12) } : {}),
      ...(input.deliverables?.length ? { deliverables: [...(task.deliverables as WorkDeliverables), ...input.deliverables] } : {}),
      revision: { increment: 1 }, leaseKey: null, leaseUntil: null, retryAfter: null, autoAttempts: 0,
      ...(actor.kind === "worker" ? { autoPrUrl: null } : {}),
    } });
    return { taskId: id, revision: revision + 1, action: outcome.action };
  });
}

export function answerWork(id: string, raw: unknown) {
  const { key, revision, answer } = answerSchema.parse(raw);
  return workMutation(owner, "answer", key, { id, revision, answer }, async (tx) => {
    const task = await readWorkForMutation(tx, id, revision);
    if (task.turn !== "human") throw new PopsConflictError("This task has no question awaiting your answer.");
    const question = questionSchema.parse(task.question);
    const option = answer.kind === "option" ? question.options[answer.index] : undefined;
    if (answer.kind === "option" && !option) throw new PopsConflictError("Choose one of the available options.");
    if (answer.kind === "text" && !question.allowText) throw new PopsConflictError("This question requires a listed answer.");
    const consequence = option?.consequence;
    if (consequence?.action === "delete") {
      await removeWork(tx, task, task.parentId);
      return { taskId: id, action: "deleted" };
    }
    const answers = [...answersOf(task), { question: question.text, answer: answer.kind === "text" ? answer.text : option!.label }];
    const state = consequence?.action === "ask"
      ? questionData({ ...task, answers }, questionSchema.parse({ text: consequence.text, context: consequence.context }))
      : { turn: "agent" as const, question: Prisma.DbNull, nextAction: consequence?.nextAction ?? "Apply the owner’s answer and advance the task." };
    await tx.popsTask.update({ where: { id }, data: {
      ...state, answers, revision: { increment: 1 }, autoPrUrl: null, autoAttempts: 0, retryAfter: null,
    } });
    return { taskId: id, revision: revision + 1, action: state.turn };
  });
}

export function consolidateWork(id: string, raw: unknown, actor: WorkActor) {
  const { key, revision, survivorId, survivorRevision, reason, delivery } = consolidateSchema.parse(raw);
  if (id === survivorId) throw new PopsConflictError("Choose a different surviving task.");
  return workMutation(actor, "consolidate", key, { id, revision, survivorId, survivorRevision, reason, delivery }, async (tx) => {
    const task = await readWorkForMutation(tx, id, revision);
    const survivor = await readWorkForMutation(tx, survivorId, survivorRevision);
    if (actor.kind !== "owner" && task.turn === "human") throw new PopsConflictError("Resolve the owner’s question before consolidating.");
    if (survivor.deletedAt || !survivor.turn) throw new PopsConflictError("Choose an outstanding surviving task.");
    if ([task, survivor].some((work) => work.leaseUntil && work.leaseUntil > new Date())) throw new PopsConflictError("Wait for the active lease to expire or finish.");
    const ancestors = new Set([id]);
    let parentId = survivor.parentId;
    while (parentId) {
      if (ancestors.has(parentId)) throw new PopsConflictError("Choose a surviving task outside the duplicate’s subtasks.");
      ancestors.add(parentId);
      parentId = (await tx.popsTask.findUnique({ where: { id: parentId }, select: { parentId: true } }))?.parentId ?? null;
    }
    await ensureDeliverablesResolved(tx, task, actor, !!delivery);
    const evidence = [...new Map([...evidenceSchema.parse(survivor.evidence), ...evidenceSchema.parse(task.evidence)].map((link) => [link.url, link])).values()].slice(0, 12);
    await tx.popsTask.update({ where: { id: survivorId }, data: { evidence, revision: { increment: 1 } } });
    await removeWork(tx, task, survivorId);
    return { taskId: survivorId, revision: survivorRevision + 1, action: "consolidated" };
  });
}

const workListColumns = {
  id: true, title: true, workspace: true, projectId: true, parentId: true, turn: true, revision: true,
  nextAction: true, question: true, summary: true, evidence: true, autoPrUrl: true, leaseUntil: true,
  status: true, deletedAt: true, suggestedNextAction: true, startDate: true, dueDate: true,
} satisfies Prisma.PopsTaskSelect;

export function workCard(task: Pick<PopsTask, keyof typeof workListColumns>) {
  const {
    id, title, workspace, projectId, parentId, turn, revision, nextAction, question, summary, evidence, autoPrUrl,
  } = task;
  return {
    id, title, workspace, projectId, parentId, turn, revision, nextAction, question, summary, evidence, autoPrUrl,
    startDate: dayString(task.startDate), dueDate: dayString(task.dueDate),
    claimed: !!task.leaseUntil && task.leaseUntil > new Date(),
  };
}

export function publicWork(task: PopsTask) {
  const { description, completionCondition, answers, deliverables, recommendedPipelines } = task;
  return { ...workCard(task), description, completionCondition, answers, deliverables, preferredPipeline: recommendedPipelines[0] ?? null };
}

export async function listWork(raw: unknown = {}) {
  const { turn, workspace, projectId, cursor } = taskFilterSchema.parse(raw);
  const tasks = await getPopsDb().popsTask.findMany({
    where: { turn: turn === "legacy" ? null : turn ?? { not: null }, projectId, workspace, id: cursor ? { gt: cursor } : undefined,
      ...(turn === "legacy" ? {} : { deletedAt: null, OR: [{ startDate: null }, { startDate: { lte: dbDay(ownerDay()) } }] }),
    },
    orderBy: { id: "asc" }, take: 101, select: workListColumns,
  });
  return { tasks: tasks.slice(0, 100).map((task) => ({
    ...workCard(task),
    ...(turn === "legacy" ? { previousStatus: task.deletedAt ? "deleted" : task.status, previousNextAction: task.suggestedNextAction } : {}),
  })), nextCursor: tasks.length > 100 ? tasks[99].id : null };
}

export async function getWork(id: string) {
  const task = await getPopsDb().popsTask.findUnique({ where: { id: idSchema.parse(id) }, include: {
    project: true, linksFrom: { select: { note: true, toTask: { select: { id: true, title: true } } } },
    linksTo: { select: { note: true, fromTask: { select: { id: true, title: true } } } },
    runs: { orderBy: { createdAt: "desc" } }, decisions: { orderBy: { createdAt: "desc" } },
    history: { where: { kind: "note" }, orderBy: { createdAt: "desc" } },
    proposals: { select: { id: true, title: true, body: true, status: true } },
  } });
  if (!task) throw new PopsNotFoundError("Task");
  const legacy = task.turn === null || task.runs.length || task.decisions.length || task.history.length || task.proposals.length;
  const related = [
    ...task.linksFrom.map(({ toTask, note }) => ({ ...toTask, note })),
    ...task.linksTo.map(({ fromTask, note }) => ({ ...fromTask, note })),
  ];
  return { ...publicWork(task), project: task.project, related, legacy: legacy ? {
    status: task.deletedAt ? "deleted" : task.status,
    nextAction: task.suggestedNextAction, checklist: task.checklist, pipelines: task.recommendedPipelines,
    runs: task.runs.map(({ accomplished, artefacts, sources, outcome }) => ({ accomplished, artefacts, sources, outcome })),
    decisions: task.decisions.map(({ question, options, explanation, response, chosenOption, status }) =>
      ({ question, options, explanation, response, chosenOption, status })),
    notes: task.history.map(({ summary, detail }) => ({ summary, detail })), proposals: task.proposals,
  } : null };
}

export async function claimWork(id: string, revision: number, actor: WorkActor, now = new Date(), pipeline?: string) {
  return workTransaction(async (tx) => {
    const task = await readWorkForMutation(tx, id, revision);
    if (task.turn !== "agent" || (task.leaseUntil && task.leaseUntil > now) || (task.startDate && dayString(task.startDate)! > ownerDay(now))) {
      throw new PopsConflictError("This task is unavailable for a new execution.");
    }
    if (actor.kind === "worker" && (!task.autoPrUrl || (task.retryAfter && task.retryAfter > now) ||
        !(await tx.popsPreferences.findUnique({ where: { id: 1 } }))?.autoGitHub)) {
      throw new PopsConflictError("This task is not eligible for automatic execution.");
    }
    if (pipeline && !await tx.popsPipeline.findUnique({ where: { slug: pipeline, archived: false, deletedAt: null } })) {
      throw new PopsNotFoundError("Active pipeline");
    }
    const leaseKey = randomUUID();
    const leaseUntil = new Date(now.getTime() + (actor.kind === "worker" ? 90_000 : LEASE_MS));
    const changed = await tx.popsTask.update({ where: { id }, data: {
      revision: { increment: 1 }, leaseKey, leaseUntil,
      ...(pipeline ? { recommendedPipelines: [...new Set([pipeline, ...task.recommendedPipelines])] } : {}),
      ...(actor.kind === "worker" ? { autoAttempts: { increment: 1 } } : {}),
    } });
    return { task: publicWork(changed), leaseKey, leaseUntil, attempt: changed.autoAttempts };
  });
}

export async function releaseAutomaticWork(id: string, revision: number, leaseKey: string, escalate: boolean, now = new Date()) {
  return workTransaction(async (tx) => {
    const task = await readWorkForMutation(tx, id, revision);
    if (task.leaseKey !== leaseKey) throw new PopsConflictError("Execution lease changed.");
    const alreadyAnswered = answersOf(task).some(({ question }) => normalise(question) === normalise(automaticFailureQuestion));
    const disposition = alreadyAnswered
      ? { turn: "agent" as const, nextAction: "Apply the owner’s previous answer and check the pull request manually.", question: Prisma.DbNull }
      : questionData(task, questionSchema.parse({
        text: automaticFailureQuestion,
        options: [{ label: "Review the pull request manually", consequence: { action: "continue", nextAction: "Review the linked pull request manually and reconcile the objective." } }],
      }));
    await tx.popsTask.update({ where: { id }, data: {
      leaseKey: null, leaseUntil: null, revision: { increment: 1 },
      ...(escalate ? { ...disposition, autoPrUrl: null, retryAfter: null } : { retryAfter: new Date(now.getTime() + DAY) }),
    } });
  });
}
