import { z } from "zod";
import { idSchema } from "@/lib/pops/lifecycle-schema";

const required = (max: number) => z.string().trim().min(1).max(max);
const key = z.string().regex(/^[a-zA-Z0-9_.:-]{8,120}$/);
const revision = z.number().int().min(0).max(2_147_483_646);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const line = z.number().int().min(1).max(1_048_577);
const path = z.string().min(1).max(500)
  .regex(/^[^\\\u0000-\u001f\u007f:]+\.md$/i, "Use a visible vault-relative Markdown path.")
  .refine((value) => value.split("/").every((part) => part && !part.startsWith(".")), "Use a visible vault-relative Markdown path.");

const note = {
  vaultId: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/, "Use an opaque vault ID, such as writing."),
  path,
  title: required(200),
  relationship: z.enum(["draft", "research", "quote"]),
};

export const ideaResearchSchema = z.strictObject({ ideaId: idSchema });
export const linkDraftSchema = ideaResearchSchema.extend({ key, ...note });
export const ownerDraftSchema = z.strictObject({ ...note, keepQuestionText: z.boolean() });
export const draftVersionSchema = ideaResearchSchema.extend({ referenceId: idSchema, revision });
export const inspectDraftSchema = draftVersionSchema.extend({
  key, path, vaultId: note.vaultId, sha256: digest,
  questions: z.array(z.strictObject({
    anchor: digest, lineStart: line, lineEnd: line, text: required(1000).optional(),
  }).refine((value) => value.lineEnd >= value.lineStart, "Line end must follow line start.")).max(100)
    .refine((items) => new Set(items.map(({ anchor }) => anchor)).size === items.length, "Question anchors must be distinct."),
});

const source = z.strictObject({
  title: required(200),
  url: z.url({ protocol: /^https?$/ }).max(2048).refine((url) => {
    const parsed = new URL(url);
    return !parsed.username && !parsed.password;
  }, "Source URLs must not include credentials."),
  note: z.string().trim().max(600).default(""),
});

export const responseSchema = z.strictObject({
  kind: z.enum(["suggested", "answered"]),
  summary: required(4000),
  argument: z.string().trim().max(4000).default(""),
  suggestion: z.string().trim().max(4000).default(""),
  sources: z.array(source).max(12).default([]),
});

export const answerDraftSchema = ideaResearchSchema.extend({
  key, referenceId: idSchema, questionId: idSchema, revision, sha256: digest, response: responseSchema,
});

export const dismissDraftSchema = ideaResearchSchema.extend({
  referenceId: idSchema, questionId: idSchema, revision, dismissed: z.boolean(),
});
