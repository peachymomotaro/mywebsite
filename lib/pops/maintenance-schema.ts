import { z } from "zod";
import { idempotencyKeySchema, workspaceSchema } from "@/lib/pops/validation";

const text = (max: number) => z.string().trim().max(max);
const required = (max: number) => text(max).min(1).refine((value) => !value.includes("\0"), "Remove null characters.");
export const slugSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{2,59}$/);
export const versionSchema = z.number().int().positive();
export const writeKey = { key: idempotencyKeySchema, reason: required(800) };
export const versionWrite = { ...writeKey, baseVersion: versionSchema };
const id = required(100);
const page = { cursor: id.optional(), limit: z.number().int().min(1).max(100).default(25) };
export const proposalKinds = ["pipeline_change", "playbook_change", "new_pipeline", "playbook_observation", "shared_standard"] as const;
export const proposalStatuses = ["pending", "accepted", "rejected", "superseded", "withdrawn"] as const;
export const proposalListSchema = z.strictObject({
  ...page, status: z.enum([...proposalStatuses, "all"]).default("pending"), kind: z.enum(proposalKinds).optional(),
  pipeline: slugSchema.optional(),
});
export const proposalIdSchema = z.strictObject({ proposalId: id });
export const proposalText = { title: required(200), body: required(12000), rationale: text(2000).default("") };
export const proposalUpdateSchema = z.strictObject({
  ...writeKey, proposalId: id, revision: versionSchema,
  title: proposalText.title.optional(), body: proposalText.body.optional(), rationale: text(2000).optional(),
}).refine((input) => [input.title, input.body, input.rationale].some((value) => value !== undefined), "Provide at least one amendment.");
export const proposalWithdrawSchema = z.strictObject({ ...writeKey, proposalId: id, revision: versionSchema });
export const proposalConsolidateSchema = z.strictObject({
  ...writeKey, ...proposalText,
  sources: z.array(z.strictObject({ proposalId: id, revision: versionSchema })).min(2).max(20)
    .refine((items) => new Set(items.map(({ proposalId }) => proposalId)).size === items.length, "Use each source once."),
  target: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("pipeline_change"), pipeline: slugSchema }),
    z.strictObject({ kind: z.literal("playbook_change") }),
    z.strictObject({ kind: z.literal("new_pipeline") }),
    z.strictObject({ kind: z.literal("shared_standard"), pipelines: z.array(slugSchema).min(2).max(20)
      .refine((items) => new Set(items).size === items.length, "Use each pipeline once.") }),
  ]),
});

export const moduleRefsSchema = z.array(z.strictObject({ slug: slugSchema, version: versionSchema })).max(12)
  .refine((items) => new Set(items.map(({ slug }) => slug)).size === items.length, "Use each instruction module once.");
export type ModuleRefs = z.output<typeof moduleRefsSchema>;

const pipelineContent = {
  name: required(120), summary: text(400).default(""), workspace: workspaceSchema.nullable().default(null),
  instructions: required(32000), expectedEvidence: text(4000).default(""), modules: moduleRefsSchema.default([]),
};
export const pipelineCreateSchema = z.strictObject({ ...writeKey, slug: slugSchema, ...pipelineContent });
export const pipelineUpdateSchema = z.strictObject({
  ...versionWrite, slug: slugSchema,
  name: pipelineContent.name.optional(), summary: text(400).optional(), workspace: workspaceSchema.nullable().optional(),
  instructions: pipelineContent.instructions.optional(), expectedEvidence: text(4000).optional(), modules: moduleRefsSchema.optional(),
}).refine(({ name, summary, workspace, instructions, expectedEvidence, modules }) =>
  [name, summary, workspace, instructions, expectedEvidence, modules].some((value) => value !== undefined), "Provide a pipeline change.");
export const pipelineRetireSchema = z.strictObject({ ...versionWrite, slug: slugSchema, replacement: slugSchema.optional() });
export const pipelineRestoreSchema = z.strictObject({ ...versionWrite, slug: slugSchema, restoreVersion: versionSchema });
export const pipelineGetSchema = z.strictObject({
  slug: slugSchema, version: versionSchema.optional(), playbookVersion: versionSchema.optional(),
});
export const playbookGetSchema = z.strictObject({ version: versionSchema.optional() });
export const playbookUpdateSchema = z.strictObject({ ...versionWrite, content: required(32000) });
export const playbookRestoreSchema = z.strictObject({ ...versionWrite, restoreVersion: versionSchema });
export const moduleGetSchema = z.strictObject({ slug: slugSchema, version: versionSchema.optional() });
export const moduleSaveSchema = z.strictObject({
  ...writeKey, slug: slugSchema, baseVersion: z.number().int().nonnegative(),
  title: required(120), content: required(16000),
});
