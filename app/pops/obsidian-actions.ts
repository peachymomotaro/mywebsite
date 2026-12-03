"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { PopsConflictError, PopsNotFoundError } from "@/lib/pops/errors";
import { dismissOwnerQuestion, recordDraftResponse, saveOwnerReference, unlinkOwnerReference } from "@/lib/pops/obsidian";
import { requireOwner } from "@/lib/pops/session";
import type { WorkFormState } from "./work-actions";

type Command = { ideaId: string } & (
  | { action: "link" }
  | { action: "edit" | "unlink"; referenceId: string; revision: number }
  | { action: "dismiss" | "reopen"; referenceId: string; questionId: string; revision: number }
  | { action: "response"; referenceId: string; questionId: string; revision: number; key: string; sha256: string }
);

export async function obsidianOwnerAction(command: Command, _state: WorkFormState, form: FormData): Promise<WorkFormState> {
  await requireOwner();
  const field = (name: string) => String(form.get(name) ?? "");
  const { ideaId, action } = command;
  try {
    switch (action) {
      case "link":
      case "edit":
        await saveOwnerReference(ideaId, {
          vaultId: field("vaultId"), path: field("path"), title: field("title"),
          relationship: field("relationship"), keepQuestionText: form.has("keepQuestionText"),
        }, action === "edit" ? command : undefined);
        break;
      case "unlink":
        if (!form.has("confirm")) return { error: "Confirm that you want to remove this reference and its research history." };
        await unlinkOwnerReference({ ideaId, referenceId: command.referenceId, revision: command.revision });
        break;
      case "dismiss":
      case "reopen":
        await dismissOwnerQuestion({ ideaId, referenceId: command.referenceId, questionId: command.questionId,
          revision: command.revision, dismissed: action === "dismiss" });
        break;
      case "response": {
        const urls = form.getAll("sourceUrl");
        const titles = form.getAll("sourceTitle");
        const notes = form.getAll("sourceNote");
        const sources = urls.map((url, index) => ({
          url: String(url).trim(), title: String(titles[index] ?? "").trim(), note: String(notes[index] ?? "").trim(),
        })).filter(({ url, title, note }) => url || title || note);
        await recordDraftResponse({
          ideaId, referenceId: command.referenceId, questionId: command.questionId, revision: command.revision,
          key: command.key, sha256: command.sha256, response: {
            kind: field("kind"), summary: field("summary"), argument: field("argument"), suggestion: field("suggestion"), sources,
          },
        });
        break;
      }
    }
  } catch (error) {
    if (error instanceof ZodError) {
      return { error: error.issues.map(({ path, message }) => `${path.join(".")}: ${message}`).join(" ") };
    }
    if (error instanceof PopsConflictError || error instanceof PopsNotFoundError) return { error: error.message };
    throw error;
  }
  revalidatePath(`/pops/ideas/${ideaId}`);
  return {};
}
