import type { PopsWorkspace } from "@prisma/client";
import { z } from "zod";
import { ANKI_DEFAULT_DECK, WORKSPACE_KEYS } from "@/lib/pops/constants";

const text = (max: number) => z.string().trim().max(max);
const required = (max: number) => z.string().trim().min(1).max(max);
const httpUrl = z
  .string()
  .trim()
  .max(2000)
  .refine((value) => {
    try {
      const url = new URL(value);
      return ["http:", "https:", "obsidian:"].includes(url.protocol);
    } catch {
      return false;
    }
  }, "Must be an http(s) or obsidian:// URL");

export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(8)
  .max(120)
  .regex(/^[A-Za-z0-9._:-]+$/, "Use letters, numbers, '.', '_', ':' or '-'");

export const workspaceSchema = z.enum(WORKSPACE_KEYS as [PopsWorkspace, ...PopsWorkspace[]]);

export const ankiCardSchema = z.object({
  version: z.literal(1).default(1),
  id: z
    .string()
    .trim()
    .regex(/^[a-z0-9_-]{8,80}$/, "Card ids are 8–80 chars of lowercase letters, digits, '-' or '_'"),
  deck: text(200).default(ANKI_DEFAULT_DECK),
  front: required(4000),
  back: required(12000),
  sourceUrl: httpUrl.optional(),
});
export type AnkiCard = z.infer<typeof ankiCardSchema>;

export const pipelineDraftSchema = z.object({
  baseVersion: z.number().int().positive(),
  instructions: z.string().max(32000).refine((text) => Boolean(text.trim()) && !text.includes("\0"), "Supply non-empty instructions."),
});
export type PipelineDraft = z.infer<typeof pipelineDraftSchema>;

export const proposalSchema = z.object({
  kind: z.enum(["playbook_observation", "playbook_change", "pipeline_change", "new_pipeline", "shared_standard"]),
  pipelineSlug: text(60).optional(),
  pipelineSlugs: z.array(required(60)).max(20).optional(),
  taskId: z.string().trim().max(40).optional(),
  title: required(200),
  body: required(12000),
  rationale: text(2000).default(""),
  instructionDraft: pipelineDraftSchema.optional(),
  // Explicit references; agents cannot remove unrelated suggestions.
  supersedes: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  supersedesRevisions: z.record(z.string().min(1).max(100), z.number().int().positive()).optional(),
  idempotencyKey: idempotencyKeySchema.optional(),
});
export type ProposalInput = z.input<typeof proposalSchema>;

export function formatZodError(error: z.ZodError) {
  return error.issues.map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
  }));
}
