import { z } from "zod";
import { upcomingTasks } from "@/lib/pops/calendar";
import type { AgentPrincipal } from "@/lib/pops/agent-auth";
import { agentOps, requireScope } from "@/lib/pops/agent-ops";
import type { AgentScope } from "@/lib/pops/constants";
import { claimWork, consolidateWork, createWork, editWork, getWork, listWork, owner, submitWork } from "@/lib/pops/lifecycle";
import { consolidateSchema, createWorkSchema, editWorkSchema, idSchema, ideaSchema, reclassifySchema, submitWorkSchema, taskFilterSchema } from "@/lib/pops/lifecycle-schema";
import { addIdea, deleteIdea, listIdeas, listProjects, reclassifyWork } from "@/lib/pops/projects-ideas";
import { proposalSchema } from "@/lib/pops/validation";
import { buildWorkPrompt } from "@/lib/pops/work-prompt";

import { getInstructionModule, listInstructionModules, saveInstructionModule } from "@/lib/pops/instruction-modules";
import { agentAuthor } from "@/lib/pops/library-author";
import { changeAgentPlaybook, createAgentPipeline, maintenanceActor, readPipeline, restoreAgentPipeline, retireAgentPipeline, updateAgentPipeline } from "@/lib/pops/maintenance-ops";
import {
  moduleGetSchema, moduleSaveSchema, pipelineCreateSchema, pipelineGetSchema, pipelineRestoreSchema,
  pipelineRetireSchema, pipelineUpdateSchema, playbookGetSchema, playbookRestoreSchema, playbookUpdateSchema,
  proposalConsolidateSchema, proposalIdSchema, proposalListSchema, proposalUpdateSchema, proposalWithdrawSchema, slugSchema,
} from "@/lib/pops/maintenance-schema";
import { amendProposal, consolidateProposals, proposalDetail, searchProposals, withdrawProposal } from "@/lib/pops/proposals";

import { obsidianEnabled } from "@/lib/pops/obsidian-config";
import { appendDraftReference, readAgentResearch, recordDraftInspection, recordDraftResponse } from "@/lib/pops/obsidian";
import { answerDraftSchema, ideaResearchSchema, inspectDraftSchema, linkDraftSchema } from "@/lib/pops/obsidian-schema";

const empty = z.strictObject({});
const task = z.strictObject({ taskId: idSchema });
const actor = (principal: AgentPrincipal) => ({ kind: "agent" as const, id: principal.id });

function tool<Schema extends z.ZodType>(
  scope: AgentScope, description: string, schema: Schema,
  run: (principal: AgentPrincipal, input: z.output<Schema>) => Promise<unknown>,
  mutation?: "destructive" | "nondestructive",
) {
  return {
    scope, description, mutation, available: () => scope !== "ideas:obsidian" || obsidianEnabled(), inputSchema: z.toJSONSchema(schema, { io: "input", target: "draft-7" }),
    execute: (principal: AgentPrincipal, raw: unknown) => {
      requireScope(principal, scope);
      return run(principal, schema.parse(raw));
    },
  };
}

export const workTools = {
  pops_list_tasks: tool("tasks:read", "List outstanding tasks by turn, workspace or project. Use turn legacy only to reconcile pre-v2 data. Follow nextCursor.", taskFilterSchema, (_p, input) => listWork(input)),
  pops_list_upcoming_tasks: tool("tasks:read", "List outstanding dated tasks starting or due within the next N days, including unresolved past dates. Use for reminders; do not notify on undated tasks.", z.strictObject({ days: z.number().int().min(0).max(90).default(7) }), (_p, { days }) => upcomingTasks(days)),
  pops_get_task: tool("tasks:read", "Read the task's current turn, revision, action, prior answers and evidence.", task, (_p, { taskId }) => getWork(taskId)),
  pops_list_projects: tool("tasks:read", "Read POps projects and their linked repositories.", empty, async () => ({ projects: await listProjects() })),
  pops_list_ideas: tool("tasks:read", "Read personal or experimental agent ideas. Ideas are separate from task work.", z.strictObject({
    projectId: idSchema.optional(), source: z.enum(["owner", "agent"]).optional(),
  }), async (_p, { projectId, source }) => ({ ideas: (await listIdeas(projectId)).filter((idea) => !source || idea.source === source) })),
  pops_get_pipeline_prompt: tool("tasks:read", "Get a portable prompt and outcome contract for a task. To claim an execution, use pops_claim_task.", task.extend({ pipeline: idSchema.optional() }), async (_p, { taskId, pipeline }) => ({ prompt: await buildWorkPrompt(await getWork(taskId), pipeline) })),
  pops_list_pipelines: tool("tasks:read", "List versioned reusable pipelines.", empty, (p) => agentOps.listPipelines(p)),
  pops_get_playbook: tool("tasks:read", "Read the shared playbook and its revision history. Supply a version to read earlier guidance.", playbookGetSchema, (p, { version }) => agentOps.getPlaybook(p, version)),
  pops_create_task: tool("tasks:manage", "Create necessary work for an existing project or originating task. Include a concrete reason and check existing objectives first.", createWorkSchema, (p, input) => createWork(input, actor(p)), "nondestructive"),
  pops_update_task: tool("tasks:manage", "Update task objective, description, project or evidence with the revision from pops_get_task. Use an outcome to change turns.", task.extend({ input: editWorkSchema }), (p, { taskId, input }) => editWork(taskId, input, actor(p)), "nondestructive"),
  pops_claim_task: tool("tasks:manage", "Claim an agent-turn task for execution. Use the returned revision and lease key when submitting its outcome.", task.extend({
    revision: z.number().int().nonnegative(), pipeline: slugSchema.optional(),
  }), (p, { taskId, revision, pipeline }) => claimWork(taskId, revision, actor(p), new Date(), pipeline), "nondestructive"),
  pops_submit_task_outcome: tool("tasks:manage", "Apply one server-side transition: continue, ask one question, or permanently delete. Include completion or redundancy evidence before deletion. Read previous answers first.", task.extend({ input: submitWorkSchema }), (p, { taskId, input }) => submitWork(taskId, input, actor(p)), "destructive"),
  pops_consolidate_tasks: tool("tasks:manage", "Permanently remove a duplicate and retain the surviving task, shared evidence and children. Supply both current revisions.", task.extend({ input: consolidateSchema }), (p, { taskId, input }) => consolidateWork(taskId, input, actor(p)), "destructive"),
  pops_reclassify_legacy_task: tool("tasks:manage", "Atomically convert a verified pre-v2 task into a project or an idea, then delete the task. Preserve useful material and verify delivery first. Original authorship determines the idea collection, which requires its own idea scope.", task.extend({ input: reclassifySchema }), (p, { taskId, input }) => reclassifyWork(taskId, input, actor(p), p.scopes), "destructive"),
  pops_create_agent_idea: tool("ideas:manage", "Add a speculative idea to the experimental agent collection if enabled. Check for equivalents first.", ideaSchema, (p, input) => addIdea(input, actor(p)), "nondestructive"),
  pops_capture_my_idea: tool("ideas:capture", "Capture an idea in My ideas only when the owner explicitly asks. Supply their instruction. Use the experimental collection for your own suggestions.", ideaSchema.extend({
    ownerInstruction: z.string().trim().min(1).max(1000),
  }), (_p, { ownerInstruction: _instruction, ...input }) => addIdea(input, owner), "nondestructive"),
  pops_get_idea_research: tool("ideas:obsidian", "Read note references for an existing owner idea and optionally one note's latest research. Read a current draft through the local Obsidian reader.", ideaResearchSchema.extend({
    referenceId: idSchema.optional(), afterQuestionId: idSchema.optional(),
  }), (_p, input) => readAgentResearch(input)),
  pops_link_idea_note: tool("ideas:obsidian", "Add a note reference to the exact existing owner idea selected for this manual session. Confirm uncertain matches with the owner.", linkDraftSchema, (p, input) => appendDraftReference(input, p), "nondestructive"),
  pops_record_draft_inspection: tool("ideas:obsidian", "Record the digest and selected questions from the linked note. Send only anchors and line ranges unless the owner enabled question text. Never send context or draft contents.", inspectDraftSchema, (p, input) => recordDraftInspection(input, p), "nondestructive"),
  pops_record_draft_response: tool("ideas:obsidian", "Save a research summary, concrete argument, suggested changes and citations for an inspected question on the current draft digest. Existing response history is retained.", answerDraftSchema, (p, input) => recordDraftResponse(input, p, "agent"), "nondestructive"),
  pops_delete_agent_idea: tool("ideas:manage", "Remove an obsolete or redundant idea from the experimental agent collection.", z.strictObject({ ideaId: idSchema }), (p, { ideaId }) => deleteIdea(ideaId, actor(p)), "destructive"),
  pops_propose: tool("proposals:write", "Propose a pipeline change, playbook change or shared standard for multiple named pipelines. Supply instructionDraft with the current baseVersion and complete proposed instructions for pipeline review. Replacing an existing proposal requires maintenance scope and its current revision.", proposalSchema, (p, input) => agentOps.propose(p, input), "nondestructive"),
  pops_list_proposals: tool("proposals:manage", "List reusable recommendations with status, kind and pipeline filters. Defaults to pending. Follow nextCursor.", proposalListSchema, (_p, input) => searchProposals(input)),
  pops_get_proposal: tool("proposals:manage", "Read a proposal, its full revision history, affected pipelines and the proposals it replaced.", proposalIdSchema, (_p, { proposalId }) => proposalDetail(proposalId)),
  pops_update_proposal: tool("proposals:manage", "Amend a pending proposal with its current revision. Earlier content remains in history.", proposalUpdateSchema, (p, input) => amendProposal(input, maintenanceActor(p), agentAuthor(p)), "nondestructive"),
  pops_withdraw_proposal: tool("proposals:manage", "Withdraw a pending recommendation with a reason. Its history remains available.", proposalWithdrawSchema, (p, input) => withdrawProposal(input, maintenanceActor(p), agentAuthor(p)), "nondestructive"),
  pops_consolidate_proposals: tool("proposals:manage", "Replace overlapping pending proposals in one transaction. Preserve useful content. Supply every source revision and exact affected pipelines for a shared standard.", proposalConsolidateSchema, (p, input) => consolidateProposals(input, maintenanceActor(p), agentAuthor(p)), "nondestructive"),
  pops_get_pipeline: tool("tasks:read", "Read a pipeline, its selected version, history and effective instructions. An optional playbook version reproduces the shared guidance.", pipelineGetSchema, (_p, { slug, version, playbookVersion }) => readPipeline(slug, version, playbookVersion)),
  pops_create_pipeline: tool("pipelines:manage", "Create a versioned pipeline, optionally pinning shared instruction modules.", pipelineCreateSchema, createAgentPipeline, "nondestructive"),
  pops_update_pipeline: tool("pipelines:manage", "Update a pipeline at its current version with a reason. Omitted fields retain their current values.", pipelineUpdateSchema, updateAgentPipeline, "nondestructive"),
  pops_retire_pipeline: tool("pipelines:manage", "Retire a pipeline while keeping its versions. Supply an active replacement if outstanding tasks reference it.", pipelineRetireSchema, retireAgentPipeline, "nondestructive"),
  pops_restore_pipeline: tool("pipelines:manage", "Reinstate a recorded pipeline version as a new active version.", pipelineRestoreSchema, restoreAgentPipeline, "nondestructive"),
  pops_update_playbook: tool("playbook:manage", "Update editable shared guidance while preserving previous versions. Credentials and enforced permission boundaries are independent.", playbookUpdateSchema, (p, input) => changeAgentPlaybook(p, input), "nondestructive"),
  pops_restore_playbook: tool("playbook:manage", "Restore an earlier playbook as a new version.", playbookRestoreSchema, (p, input) => changeAgentPlaybook(p, input, true), "nondestructive"),
  pops_list_instruction_modules: tool("tasks:read", "List available reusable instruction standards and their current versions.", empty, listInstructionModules),
  pops_get_instruction_module: tool("tasks:read", "Read a standard, its versions and which active pipelines pin it.", moduleGetSchema, (_p, { slug, version }) => getInstructionModule(slug, version)),
  pops_save_instruction_module: tool("pipelines:manage", "Create or revise a flat reusable instruction module. For a new module use baseVersion 0. Existing pipeline pins remain explicit.", moduleSaveSchema, (p, input) => saveInstructionModule(input, maintenanceActor(p), agentAuthor(p)), "nondestructive"),
};

export function findWorkTool(name: string) {
  return Object.hasOwn(workTools, name) ? workTools[name as keyof typeof workTools] : undefined;
}
