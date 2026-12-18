"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { describeError } from "@/lib/pops/agent-ops";
import { getPipelineVersion } from "@/lib/pops/library";
import { answerWork, claimWork, createWork, editWork, getWork, owner, submitWork } from "@/lib/pops/lifecycle";
import { addIdea, clearAgentIdeas, deleteIdea, reclassifyWork, moveIdeaToOwner, saveProject, turnIdeaIntoTask, updatePreferences } from "@/lib/pops/projects-ideas";
import { requireOwner } from "@/lib/pops/session";
import { PopsConflictError, PopsNotFoundError } from "@/lib/pops/errors";
import { buildWorkPrompt } from "@/lib/pops/work-prompt";

export type WorkFormState = { error?: string; prompt?: string };
type WorkCommand =
  | { action: "create" }
  | { action: "answer" | "redirect" | "delete" | "edit" | "move" | "run" | "import"; id: string; revision: number; key: string; fromDetail?: boolean }
  | { action: "project"; id?: string }
  | { action: "convert"; id: string; revision: number; key: string; target: "project" | "idea" }
  | { action: "idea" | "preferences" | "clearIdeas" }
  | { action: "removeIdea" | "promoteIdea" | "pursueIdea"; id: string; key?: string };

const field = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
const optional = (form: FormData, name: string) => field(form, name) || undefined;

export async function workAction(command: WorkCommand, _state: WorkFormState, form: FormData): Promise<WorkFormState> {
  await requireOwner();
  let leave = false;
  try {
    switch (command.action) {
      case "create": {
        const question = optional(form, "question");
        const nextAction = optional(form, "nextAction");
        if (!!question === !!nextAction) return { error: "Enter one next action or one question." };
        await createWork({
          key: field(form, "key"), title: field(form, "title"), description: field(form, "description"),
          completionCondition: field(form, "completionCondition"), workspace: optional(form, "workspace"),
          projectId: optional(form, "projectId"), originTaskId: optional(form, "originTaskId"),
          evidence: optional(form, "evidence") ? [{ title: "Supporting evidence", url: field(form, "evidence") }] : [],
          initial: question ? { turn: "human", question: { text: question } } : { turn: "agent", nextAction },
        }, owner);
        break;
      }
      case "answer": {
        const option = optional(form, "option");
        const answer = option === undefined ? { kind: "text", text: field(form, "answer") } : { kind: "option", index: Number(option) };
        const result = await answerWork(command.id, { key: command.key, revision: command.revision, answer });
        leave = !!command.fromDetail && result.action === "deleted";
        break;
      }
      case "redirect":
        await submitWork(command.id, {
          key: command.key, revision: command.revision, completionCondition: optional(form, "completionCondition"),
          outcome: { action: "continue", nextAction: field(form, "nextAction") },
        }, owner);
        break;
      case "delete":
        await submitWork(command.id, {
          key: command.key, revision: command.revision, outcome: { action: "delete", basis: "owner_instruction", reason: "Owner deleted this task." },
        }, owner);
        leave = !!command.fromDetail;
        break;
      case "edit":
        await editWork(command.id, { key: command.key, revision: command.revision,
          title: field(form, "title"), description: field(form, "description"),
          completionCondition: optional(form, "completionCondition"), autoPrUrl: optional(form, "autoPrUrl") ?? null,
        }, owner);
        break;
      case "move": {
        const destination = field(form, "destination");
        const split = destination.indexOf(":");
        const [kind, target] = [destination.slice(0, split), destination.slice(split + 1)];
        if (split < 1 || !target || (kind !== "project" && kind !== "workspace")) return { error: "Choose where to move the task." };
        await editWork(command.id, { key: command.key, revision: command.revision,
          ...(kind === "project" ? { projectId: target } : { projectId: null, workspace: target }),
        }, owner);
        break;
      }
      case "import": {
        const input: unknown = JSON.parse(field(form, "result").replace(/^```(?:json|pops-outcome)?\s*/i, "").replace(/\s*```$/, ""));
        const result = await submitWork(command.id, input, { kind: "agent", id: "owner-import" });
        leave = result.action === "deleted";
        break;
      }
      case "run": {
        const slug = optional(form, "pipeline");
        if (slug && !await getPipelineVersion(slug)) throw new PopsNotFoundError("Pipeline");
        const lease = await claimWork(command.id, command.revision, owner, new Date(), slug);
        const task = await getWork(command.id);
        if (task.revision !== lease.task.revision) throw new PopsConflictError("The task changed while preparing the prompt. Read its current action.");
        const prompt = await buildWorkPrompt(task, slug, { key: lease.leaseKey, until: lease.leaseUntil });
        revalidatePath("/pops", "layout");
        return { prompt };
      }
      case "convert":
        await reclassifyWork(command.id, {
          key: command.key, revision: command.revision, reason: "The owner reclassified this task.",
          destination: command.target === "project" ? { kind: "project", project: {
            name: field(form, "name"), description: field(form, "description"), workspace: field(form, "workspace"),
            repositories: field(form, "repositories").split(/[,\s]+/).filter(Boolean),
          } } : { kind: "idea", idea: {
            title: field(form, "title"), notes: field(form, "notes"), projectId: optional(form, "projectId"),
          } },
        }, owner);
        leave = true;
        break;
      case "project":
        await saveProject({
          name: field(form, "name"), description: field(form, "description"), workspace: field(form, "workspace"),
          repositories: field(form, "repositories").split(/[,\s]+/).filter(Boolean),
        }, command.id);
        break;
      case "idea":
        await addIdea({ title: field(form, "title"), notes: field(form, "notes"), projectId: optional(form, "projectId") }, owner);
        break;
      case "removeIdea":
        await deleteIdea(command.id, owner);
        break;
      case "promoteIdea":
        await moveIdeaToOwner(command.id);
        break;
      case "pursueIdea":
        await turnIdeaIntoTask(command.id, {
          key: command.key!, workspace: field(form, "workspace"), completionCondition: field(form, "completionCondition"), nextAction: field(form, "nextAction"),
        });
        break;
      case "preferences": {
        const setting = z.enum(["agentIdeas", "autoGitHub"]).parse(field(form, "setting"));
        await updatePreferences({ [setting]: form.has("enabled") });
        break;
      }
      case "clearIdeas":
        await clearAgentIdeas();
        break;
    }
  } catch (error) {
    if (error instanceof SyntaxError) return { error: "Paste the JSON outcome from the agent." };
    if (error instanceof z.ZodError) return { error: error.issues[0]?.message ?? "Check the submitted fields." };
    const body = describeError(error).body;
    return { error: String(body.message ?? "The change could not be saved.") };
  }
  revalidatePath("/pops", "layout");
  if (leave) redirect("/pops/projects");
  return {};
}
