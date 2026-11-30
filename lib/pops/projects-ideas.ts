import { getPopsDb } from "@/lib/pops/db";
import { insertWork, owner, readWorkForMutation, removeWork, workTransaction, type WorkActor } from "@/lib/pops/lifecycle";
import { ideaSchema, normalise, projectSchema } from "@/lib/pops/lifecycle-schema";
import { PopsConflictError, PopsNotFoundError } from "@/lib/pops/errors";

export async function listProjects() {
  return getPopsDb().popsProject.findMany({ orderBy: [{ workspace: "asc" }, { name: "asc" }] });
}

export async function saveProject(raw: unknown, id?: string) {
  const input = projectSchema.parse(raw);
  const nameKey = normalise(input.name);
  if (!nameKey) throw new PopsConflictError("The project name must contain a word or number.");
  return workTransaction(async (tx) => {
    const match = await tx.popsProject.findUnique({ where: { workspace_nameKey: { workspace: input.workspace, nameKey } } });
    if (match && match.id !== id) throw new PopsConflictError("A project with that name already exists in this workspace.");
    const data = { ...input, nameKey, repositories: [...new Set(input.repositories.map((repo) => repo.toLowerCase()))] };
    if (!id) return tx.popsProject.create({ data });
    const existing = await tx.popsProject.findUnique({ where: { id } });
    if (!existing) throw new PopsNotFoundError("Project");
    if (existing.workspace !== data.workspace || JSON.stringify(existing.repositories) !== JSON.stringify(data.repositories)) {
      await tx.popsTask.updateMany({ where: { projectId: id }, data: {
        workspace: data.workspace, revision: { increment: 1 }, autoPrUrl: null, leaseKey: null, leaseUntil: null,
      } });
    }
    return tx.popsProject.update({ where: { id }, data });
  });
}

export async function listIdeas(projectId?: string) {
  return getPopsDb().popsIdea.findMany({ where: { projectId }, orderBy: { title: "asc" } });
}

export async function addIdea(raw: unknown, actor: WorkActor) {
  const input = ideaSchema.parse(raw);
  const titleKey = normalise(input.title);
  if (!titleKey) throw new PopsConflictError("The idea must contain a word or number.");
  return workTransaction(async (tx) => {
    if (actor.kind === "worker") throw new PopsConflictError("Automatic pipelines cannot add ideas.");
    if (actor.kind === "agent" && !(await tx.popsPreferences.findUnique({ where: { id: 1 } }))?.agentIdeas) {
      throw new PopsConflictError("Experimental agent ideas are disabled.");
    }
    if (input.projectId && !await tx.popsProject.findUnique({ where: { id: input.projectId } })) throw new PopsNotFoundError("Project");
    const source = actor.kind === "owner" ? "owner" : "agent";
    const earlier = await tx.popsIdea.findFirst({ where: { titleKey, ...(source === "owner" ? { source } : {}) } });
    if (earlier?.source === "owner" && source === "agent") throw new PopsConflictError("An equivalent idea already exists in My ideas.");
    if (earlier) return { id: earlier.id, duplicate: true };
    const { id } = await tx.popsIdea.create({ data: { ...input, titleKey, source } });
    return { id, duplicate: false };
  });
}

export async function deleteIdea(id: string, actor: WorkActor) {
  const result = await getPopsDb().popsIdea.deleteMany({ where: { id, ...(actor.kind === "owner" ? {} : { source: "agent" }) } });
  return { removed: result.count === 1 };
}

export function moveIdeaToOwner(id: string) {
  return workTransaction(async (tx) => {
    const idea = await tx.popsIdea.findFirst({ where: { id, source: "agent" } });
    if (!idea) throw new PopsNotFoundError("Agent idea");
    if (await tx.popsIdea.findUnique({ where: { source_titleKey: { source: "owner", titleKey: idea.titleKey } } })) {
      throw new PopsConflictError("My ideas already contains an equivalent idea.");
    }
    await tx.popsIdea.update({ where: { id }, data: { source: "owner" } });
  });
}

export function turnIdeaIntoTask(id: string, raw: { key: string; workspace: string; completionCondition: string; nextAction: string }) {
  return workTransaction(async (tx) => {
    const idea = await tx.popsIdea.findUnique({ where: { id } });
    if (!idea) throw new PopsNotFoundError("Idea");
    const task = await insertWork(tx, {
      key: raw.key, title: idea.title, description: idea.notes, workspace: raw.workspace,
      projectId: idea.projectId ?? undefined, completionCondition: raw.completionCondition,
      initial: { turn: "agent", nextAction: raw.nextAction },
    }, owner);
    await tx.popsIdea.delete({ where: { id } });
    return task;
  });
}

export function updatePreferences(settings: { agentIdeas?: boolean; autoGitHub?: boolean }) {
  return workTransaction((tx) => tx.popsPreferences.upsert({ where: { id: 1 }, create: { id: 1, ...settings }, update: settings }));
}

export function clearAgentIdeas() {
  return workTransaction((tx) => tx.popsIdea.deleteMany({ where: { source: "agent" } }));
}

/** The owner can explicitly preserve a legacy objective as a project or idea. */
export function convertLegacyTask(id: string, revision: number, target: "project" | "idea", raw: unknown) {
  return workTransaction(async (tx) => {
    const task = await readWorkForMutation(tx, id, revision);
    if (task.turn) throw new PopsConflictError("Only tasks awaiting migration can be reclassified here.");
    if (target === "project") {
      const input = projectSchema.parse(raw);
      const nameKey = normalise(input.name);
      if (!nameKey) throw new PopsConflictError("The project name must contain a word or number.");
      const project = await tx.popsProject.upsert({
        where: { workspace_nameKey: { workspace: input.workspace, nameKey } },
        update: {},
        create: { ...input, nameKey, repositories: input.repositories.map((repo) => repo.toLowerCase()) },
      });
      await tx.popsTask.updateMany({ where: { parentId: id, projectId: null }, data: {
        projectId: project.id, workspace: project.workspace, revision: { increment: 1 },
      } });
    } else {
      const input = ideaSchema.parse(raw);
      const titleKey = normalise(input.title);
      if (!titleKey) throw new PopsConflictError("The idea must contain a word or number.");
      const source = task.createdBy === "agent" ? "agent" : "owner";
      if (source === "agent" && !(await tx.popsPreferences.findUnique({ where: { id: 1 } }))?.agentIdeas) {
        throw new PopsConflictError("Enable experimental agent ideas before preserving an agent-originated idea.");
      }
      if (input.projectId && !await tx.popsProject.findUnique({ where: { id: input.projectId } })) throw new PopsNotFoundError("Project");
      if (await tx.popsIdea.findFirst({ where: { titleKey } })) throw new PopsConflictError("An equivalent idea already exists.");
      await tx.popsIdea.create({ data: { ...input, source, titleKey } });
    }
    await removeWork(tx, task, task.parentId);
  });
}
