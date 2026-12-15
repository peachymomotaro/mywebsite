import { z } from "zod";
import { nullableDateSchema, datesInOrder } from "@/lib/pops/task-dates";
import { workspaceSchema, ankiCardSchema } from "@/lib/pops/validation";

const required = (max: number) => z.string().trim().min(1).max(max);
export const idSchema = required(100);
const details = z.string().trim().max(8000).default("");
const key = z.string().regex(/^[a-zA-Z0-9_.:-]{8,120}$/);
const revision = z.number().int().nonnegative();
const httpUrl = z.url({ protocol: /^https?$/ }).max(2048);
const nextAction = required(600);
export const evidenceSchema = z.array(z.strictObject({ title: required(200), url: httpUrl })).max(12);
const deliverySchema = z.strictObject({ url: httpUrl, verification: required(600) });
const deliverables = z.array(z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("anki"), cards: z.array(ankiCardSchema).min(1).max(12) }),
  z.strictObject({ kind: z.literal("research"), title: required(200), content: required(14000) }),
])).max(4);

export const questionSchema = z.strictObject({
  text: required(600),
  context: z.string().trim().max(2000).default(""),
  options: z.array(z.strictObject({
    label: required(120),
    consequence: z.discriminatedUnion("action", [
      z.strictObject({ action: z.literal("continue"), nextAction }),
      z.strictObject({ action: z.literal("ask"), text: required(600), context: z.string().trim().max(2000).default("") }),
      z.strictObject({ action: z.literal("delete") }),
    ]),
  })).max(6).default([]),
  allowText: z.boolean().default(true),
}).refine((value) => value.allowText || value.options.length > 0, "Provide an answer option or allow text.")
  .refine((value) => new Set(value.options.map((option) => normalise(option.label))).size === value.options.length, "Use distinct answer labels.");

export const createWorkSchema = z.strictObject({
  key, title: required(200), description: details, completionCondition: required(1000),
  workspace: workspaceSchema.optional(), projectId: idSchema.optional(), originTaskId: idSchema.optional(),
  reason: required(600).optional(),
  startDate: nullableDateSchema, dueDate: nullableDateSchema,
  evidence: evidenceSchema.default([]),
  initial: z.discriminatedUnion("turn", [
    z.strictObject({ turn: z.literal("agent"), nextAction }),
    z.strictObject({ turn: z.literal("human"), question: questionSchema }),
  ]),
}).refine((value) => datesInOrder(value.startDate, value.dueDate), "Start date must not be after the due date.");

export const editWorkSchema = z.strictObject({
  key, revision, title: required(200).optional(), description: details.optional(),
  startDate: nullableDateSchema, dueDate: nullableDateSchema,
  completionCondition: required(1000).optional(), projectId: idSchema.nullable().optional(),
  evidence: evidenceSchema.optional(), autoPrUrl: httpUrl.nullable().optional(),
}).refine(({ key: _key, revision: _revision, ...values }) => Object.keys(values).length > 0, "Supply a task change.");

export const taskOutcomeSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("continue"), nextAction }),
  z.strictObject({ action: z.literal("ask"), question: questionSchema }),
  z.strictObject({
    action: z.literal("delete"), reason: required(800),
    basis: z.enum(["completed", "redundant", "superseded", "unnecessary", "owner_instruction"]),
    delivery: deliverySchema.optional(),
  }),
]);

export const submitWorkSchema = z.strictObject({
  key, revision, leaseKey: key.optional(), outcome: taskOutcomeSchema,
  completionCondition: required(1000).optional(),
  summary: z.string().trim().max(1200).optional(),
  evidence: evidenceSchema.optional(), deliverables: deliverables.optional(),
}).refine((value) => value.outcome.action !== "delete" || !value.deliverables?.length, "Transfer useful deliverables before deletion.");

export const answerSchema = z.strictObject({
  key, revision,
  answer: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("option"), index: z.number().int().min(0).max(5) }),
    z.strictObject({ kind: z.literal("text"), text: required(3000) }),
  ]),
});

export const consolidateSchema = z.strictObject({
  key, revision, survivorId: idSchema, survivorRevision: revision, reason: required(800),
  delivery: deliverySchema.optional(),
});

export const projectSchema = z.strictObject({
  name: required(120), description: z.string().trim().max(1200).default(""),
  workspace: workspaceSchema,
  repositories: z.array(z.string().trim().regex(/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/)).max(12).default([]),
});

export const ideaSchema = z.strictObject({ title: required(200), notes: details, projectId: idSchema.optional() });
export const reclassifySchema = z.strictObject({
  key, revision, reason: required(800), delivery: deliverySchema.optional(),
  destination: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("project"), project: projectSchema }),
    z.strictObject({ kind: z.literal("idea"), idea: ideaSchema }),
  ]),
});

export const taskFilterSchema = z.strictObject({
  turn: z.enum(["agent", "human", "legacy"]).optional(),
  workspace: workspaceSchema.optional(), projectId: idSchema.optional(),
  cursor: idSchema.optional(),
});

export type WorkQuestion = z.output<typeof questionSchema>;
export type WorkEvidence = z.output<typeof evidenceSchema>;
export type WorkDeliverables = z.output<typeof deliverables>;
export type WorkOutcome = z.output<typeof taskOutcomeSchema>;

export function normalise(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
