import { siteBaseUrl } from "@/lib/pops/agent-ops";
import { workTools } from "@/lib/pops/work-api";
import { z } from "zod";
import { quizUploadSchema } from "@/lib/pops/quiz";

const success = { "200": { description: "Success" }, "400": { description: "Invalid input" }, "403": { description: "Missing scope" }, "409": { description: "Stale revision or conflicting action" } };
const pathId = { name: "id", in: "path", required: true, schema: { type: "string" } };
const op = (operationId: string, schema?: object, path = false, query: string[] = []) => ({
  operationId, responses: success,
  parameters: [...(path ? [pathId] : []), ...query.map((name) => ({ name, in: "query", schema: { type: "string" } }))],
  ...(schema ? { requestBody: { required: true, content: { "application/json": { schema } } } } : {}),
});
const nested = (tool: typeof workTools.pops_update_task | typeof workTools.pops_submit_task_outcome | typeof workTools.pops_consolidate_tasks | typeof workTools.pops_reclassify_legacy_task) =>
  (tool.inputSchema.properties as Record<string, object>).input;

export function buildOpenApiDocument() {
  return {
    openapi: "3.1.0", info: { title: "POps", version: "2.0.0" }, servers: [{ url: siteBaseUrl() }],
    security: [{ bearer: [] }], components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" } } },
    paths: {
      "/api/pops/v2/tasks": {
        get: op("listTasks", undefined, false, ["turn", "workspace", "projectId", "cursor"]),
        post: op("createTask", workTools.pops_create_task.inputSchema),
      },
      "/api/pops/v2/tasks/{id}": { get: op("getTask", undefined, true), patch: op("updateTask", nested(workTools.pops_update_task), true) },
      "/api/pops/v2/tasks/{id}/outcome": { post: op("submitTaskOutcome", nested(workTools.pops_submit_task_outcome), true) },
      "/api/pops/v2/tasks/{id}/consolidate": { post: op("consolidateTasks", nested(workTools.pops_consolidate_tasks), true) },
      "/api/pops/v2/tasks/{id}/reclassify": { post: op("reclassifyLegacyTask", nested(workTools.pops_reclassify_legacy_task), true) },
      "/api/pops/v2/tasks/{id}/claim": { post: op("claimTask", z.toJSONSchema(z.strictObject({ revision: z.number().int().nonnegative() })), true) },
      "/api/pops/v2/tasks/{id}/prompt": { get: op("getTaskPrompt", undefined, true, ["pipeline"]) },
      "/api/pops/v2/projects": { get: op("listProjects") },
      "/api/pops/v2/ideas": { get: op("listIdeas", undefined, false, ["source", "projectId"]) },
      "/api/pops/v2/ideas/mine": { post: op("captureMyIdea", workTools.pops_capture_my_idea.inputSchema) },
      "/api/pops/v2/ideas/agent": { post: op("createAgentIdea", workTools.pops_create_agent_idea.inputSchema) },
      "/api/pops/v2/ideas/{id}": { delete: op("deleteAgentIdea", undefined, true) },
      "/api/pops/v2/pipelines": { get: op("listPipelines") },
      "/api/pops/v2/playbook": { get: op("getPlaybook") },
      "/api/pops/v1/quiz/papers": { post: op("uploadQuizPapers", z.toJSONSchema(quizUploadSchema, { io: "input" })) },
      "/api/pops/v1/quiz/marks": { get: op("listQuizMarks", undefined, false, ["since", "limit"]) },
    },
  };
}
