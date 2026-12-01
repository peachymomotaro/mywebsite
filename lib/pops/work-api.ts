import { z } from "zod";
import type { AgentPrincipal } from "@/lib/pops/agent-auth";
import { agentOps, requireScope } from "@/lib/pops/agent-ops";
import type { AgentScope } from "@/lib/pops/constants";
import { claimWork, consolidateWork, createWork, editWork, getWork, listWork, owner, submitWork } from "@/lib/pops/lifecycle";
import { consolidateSchema, createWorkSchema, editWorkSchema, idSchema, ideaSchema, reclassifySchema, submitWorkSchema, taskFilterSchema } from "@/lib/pops/lifecycle-schema";
import { addIdea, deleteIdea, listIdeas, listProjects, reclassifyWork } from "@/lib/pops/projects-ideas";
import { proposalSchema } from "@/lib/pops/validation";
import { buildWorkPrompt } from "@/lib/pops/work-prompt";

const empty = z.strictObject({});
const task = z.strictObject({ taskId: idSchema });
const actor = (principal: AgentPrincipal) => ({ kind: "agent" as const, id: principal.id });

function tool<Schema extends z.ZodType>(
  scope: AgentScope, description: string, schema: Schema,
  run: (principal: AgentPrincipal, input: z.output<Schema>) => Promise<unknown>,
  mutation?: "destructive" | "nondestructive",
) {
  return {
    scope, description, mutation, inputSchema: z.toJSONSchema(schema, { io: "input", target: "draft-7" }),
    execute: (principal: AgentPrincipal, raw: unknown) => {
      requireScope(principal, scope);
      return run(principal, schema.parse(raw));
    },
  };
}

export const workTools = {
  pops_list_tasks: tool("tasks:read", "List outstanding tasks by turn, workspace or project. Use turn legacy only to reconcile pre-v2 data. Follow nextCursor.", taskFilterSchema, (_p, input) => listWork(input)),
  pops_get_task: tool("tasks:read", "Read the task's current turn, revision, action, prior answers and evidence.", task, (_p, { taskId }) => getWork(taskId)),
  pops_list_projects: tool("tasks:read", "Read POps projects and their linked repositories.", empty, async () => ({ projects: await listProjects() })),
  pops_list_ideas: tool("tasks:read", "Read personal or experimental agent ideas. Ideas are separate from task work.", z.strictObject({
    projectId: idSchema.optional(), source: z.enum(["owner", "agent"]).optional(),
  }), async (_p, { projectId, source }) => ({ ideas: (await listIdeas(projectId)).filter((idea) => !source || idea.source === source) })),
  pops_get_pipeline_prompt: tool("tasks:read", "Get a portable prompt and outcome contract for a task. To claim an execution, use pops_claim_task.", task.extend({ pipeline: idSchema.optional() }), async (_p, { taskId, pipeline }) => ({ prompt: await buildWorkPrompt(await getWork(taskId), pipeline) })),
  pops_list_pipelines: tool("tasks:read", "List versioned reusable pipelines.", empty, (p) => agentOps.listPipelines(p)),
  pops_get_playbook: tool("tasks:read", "Read the current shared playbook.", empty, (p) => agentOps.getPlaybook(p)),
  pops_create_task: tool("tasks:manage", "Create necessary work for an existing project or originating task. Include a concrete reason and check existing objectives first.", createWorkSchema, (p, input) => createWork(input, actor(p)), "nondestructive"),
  pops_update_task: tool("tasks:manage", "Update task objective, description, project or evidence with the revision from pops_get_task. Use an outcome to change turns.", task.extend({ input: editWorkSchema }), (p, { taskId, input }) => editWork(taskId, input, actor(p)), "nondestructive"),
  pops_claim_task: tool("tasks:manage", "Claim an agent-turn task for execution. Use the returned revision and lease key when submitting its outcome.", task.extend({
    revision: z.number().int().nonnegative(),
  }), (p, { taskId, revision }) => claimWork(taskId, revision, actor(p)), "nondestructive"),
  pops_submit_task_outcome: tool("tasks:manage", "Apply one server-side transition: continue, ask one question, or permanently delete. Include completion or redundancy evidence before deletion. Read previous answers first.", task.extend({ input: submitWorkSchema }), (p, { taskId, input }) => submitWork(taskId, input, actor(p)), "destructive"),
  pops_consolidate_tasks: tool("tasks:manage", "Permanently remove a duplicate and retain the surviving task, shared evidence and children. Supply both current revisions.", task.extend({ input: consolidateSchema }), (p, { taskId, input }) => consolidateWork(taskId, input, actor(p)), "destructive"),
  pops_reclassify_legacy_task: tool("tasks:manage", "Atomically convert a verified pre-v2 task into a project or an idea, then delete the task. Preserve useful material and verify delivery first. Original authorship determines the idea collection, which requires its own idea scope.", task.extend({ input: reclassifySchema }), (p, { taskId, input }) => reclassifyWork(taskId, input, actor(p), p.scopes), "destructive"),
  pops_create_agent_idea: tool("ideas:manage", "Add a speculative idea to the experimental agent collection if enabled. Check for equivalents first.", ideaSchema, (p, input) => addIdea(input, actor(p)), "nondestructive"),
  pops_capture_my_idea: tool("ideas:capture", "Capture an idea in My ideas only when the owner explicitly asks. Supply their instruction. Use the experimental collection for your own suggestions.", ideaSchema.extend({
    ownerInstruction: z.string().trim().min(1).max(1000),
  }), (_p, { ownerInstruction: _instruction, ...input }) => addIdea(input, owner), "nondestructive"),
  pops_delete_agent_idea: tool("ideas:manage", "Remove an obsolete or redundant idea from the experimental agent collection.", z.strictObject({ ideaId: idSchema }), (p, { ideaId }) => deleteIdea(ideaId, actor(p)), "destructive"),
  pops_propose: tool("proposals:write", "Propose a reusable pipeline or playbook change for owner review.", proposalSchema, (p, input) => agentOps.propose(p, input), "nondestructive"),
};

export function findWorkTool(name: string) {
  return Object.hasOwn(workTools, name) ? workTools[name as keyof typeof workTools] : undefined;
}
