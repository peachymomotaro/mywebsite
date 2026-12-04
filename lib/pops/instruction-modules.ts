import { getPopsDb } from "@/lib/pops/db";
import { PopsConflictError, PopsNotFoundError } from "@/lib/pops/errors";
import { workMutation, type WorkActor, type WorkTx } from "@/lib/pops/lifecycle";
import type { LibraryAuthor } from "@/lib/pops/library-author";
import { moduleRefsSchema, moduleSaveSchema } from "@/lib/pops/maintenance-schema";

export async function resolveModules(tx: Pick<WorkTx, "popsInstructionModuleVersion">, input: unknown) {
  const refs = moduleRefsSchema.parse(input);
  if (!refs.length) return [];
  const versions = await tx.popsInstructionModuleVersion.findMany({
    where: { OR: refs.map(({ slug, version }) => ({ moduleSlug: slug, version })) },
  });
  return refs.map(({ slug, version }) => {
    const found = versions.find((row) => row.moduleSlug === slug && row.version === version);
    if (!found) throw new PopsNotFoundError(`Instruction module ${slug} v${version}`);
    return found;
  });
}

export async function listInstructionModules() {
  const db = getPopsDb();
  const modules = await db.popsInstructionModule.findMany({ orderBy: { slug: "asc" } });
  const current = modules.length ? await db.popsInstructionModuleVersion.findMany({
    where: { OR: modules.map(({ slug, currentVersion }) => ({ moduleSlug: slug, version: currentVersion })) },
    orderBy: { moduleSlug: "asc" },
  }) : [];
  return { modules: current.map(({ moduleSlug: slug, version, title }) => ({ slug, version, title })) };
}

export async function getInstructionModule(slug: string, version?: number) {
  const db = getPopsDb();
  const module = await db.popsInstructionModule.findUnique({
    where: { slug }, include: { versions: { orderBy: { version: "desc" } } },
  });
  if (!module) throw new PopsNotFoundError("Instruction module");
  const selected = module.versions.find((row) => row.version === (version ?? module.currentVersion));
  if (!selected) throw new PopsNotFoundError("Instruction module version");
  const pipelines = await db.popsPipeline.findMany({
    where: { deletedAt: null, archived: false },
    select: { slug: true, currentVersion: true, versions: { select: { version: true, moduleRefs: true }, orderBy: { version: "desc" }, take: 1 } },
  });
  const dependents = pipelines.flatMap((p) => {
    const pin = moduleRefsSchema.parse(p.versions[0]?.moduleRefs ?? []).find((ref) => ref.slug === slug);
    return pin ? [{ pipeline: p.slug, pipelineVersion: p.currentVersion, moduleVersion: pin.version }] : [];
  });
  return { slug, currentVersion: module.currentVersion, selected, versions: module.versions, dependents };
}

export function saveInstructionModule(raw: unknown, actor: WorkActor, author: LibraryAuthor) {
  const { key, reason, slug, baseVersion, title, content } = moduleSaveSchema.parse(raw);
  return workMutation(actor, "module-save", key, { reason, slug, baseVersion, title, content }, async (tx) => {
    const head = await tx.popsInstructionModule.findUnique({ where: { slug } });
    if ((head?.currentVersion ?? 0) !== baseVersion) throw new PopsConflictError("The instruction module changed. Read its current version.");
    const version = baseVersion + 1;
    if (head) await tx.popsInstructionModule.update({ where: { slug }, data: { currentVersion: version } });
    else await tx.popsInstructionModule.create({ data: { slug, currentVersion: version } });
    await tx.popsInstructionModuleVersion.create({ data: { moduleSlug: slug, version, title, content, changeNote: reason, ...author } });
    return { slug, version };
  });
}
