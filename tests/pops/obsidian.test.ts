import { describe, expect, it } from "vitest";
import { obsidianEnabled } from "@/lib/pops/obsidian-config";
import { inspectDraftSchema, linkDraftSchema, responseSchema } from "@/lib/pops/obsidian-schema";

const local = {
  POPS_OBSIDIAN_LOCAL: "1", POPS_BASE_URL: "http://127.0.0.1:3000",
  DATABASE_URL: "postgresql://owner@127.0.0.1/pops",
};
const link = { ideaId: "idea", key: "link-example", vaultId: "writing", path: "Drafts/A.md", title: "A", relationship: "draft" };

describe("local Obsidian configuration and inputs", () => {
  it("requires deliberate local opt-in and rejects hosted or overridden database addresses", () => {
    expect(obsidianEnabled(local)).toBe(true);
    for (const override of [
      { POPS_OBSIDIAN_LOCAL: undefined }, { VERCEL: "1" }, { POPS_BASE_URL: "https://example.org" },
      { DATABASE_URL: "postgresql://example.org/pops" }, { DATABASE_URL: local.DATABASE_URL + "?host=remote.example" },
    ]) expect(obsidianEnabled({ ...local, ...override })).toBe(false);
  });

  it("only accepts visible relative Markdown paths and explicitly bounded metadata", () => {
    expect(linkDraftSchema.safeParse({ ...link, path: "Writing/An essay.MD" }).success).toBe(true);
    for (const path of ["/tmp/a.md", "a/../b.md", "a/./b.md", "a//b.md", "a\\b.md", "C:/b.md", ".hidden/b.md", "a.txt", "a\u0000.md"]) {
      expect(linkDraftSchema.safeParse({ ...link, path }).success).toBe(false);
    }
    expect(linkDraftSchema.safeParse({ ...link, absoluteRoot: "/tmp/private" }).success).toBe(false);
    const question = { anchor: "a".repeat(64), lineStart: 1, lineEnd: 2 };
    const inspection = { ideaId: "idea", referenceId: "ref", key: "sample-key", revision: 0, path: link.path,
      vaultId: link.vaultId, sha256: "b".repeat(64), questions: [question] };
    expect(inspectDraftSchema.safeParse(inspection).success).toBe(true);
    expect(inspectDraftSchema.safeParse({ ...inspection, questions: [question, question] }).success).toBe(false);
    expect(inspectDraftSchema.safeParse({ ...inspection, questions: [{ ...question, lineEnd: 0 }] }).success).toBe(false);
    expect(inspectDraftSchema.safeParse({ ...inspection, questions: [{ ...question, context: "private prose" }] }).success).toBe(false);
  });

  it("rejects executable schemes, embedded credentials and oversized response fields", () => {
    const answer = { kind: "answered", summary: "Evidence and its limits." };
    for (const url of ["javascript:alert(1)", "file:///private/note.md", "https://user:secret@example.org"]) {
      expect(responseSchema.safeParse({ ...answer, sources: [{ title: "Source", url }] }).success).toBe(false);
    }
    expect(responseSchema.safeParse({ ...answer, argument: "a".repeat(4001) }).success).toBe(false);
    expect(responseSchema.safeParse({ ...answer, sources: [{ title: "Study", url: "https://example.org/article" }] }).success).toBe(true);
  });
});
