import { json, readJsonBody, withAgent } from "@/lib/pops/http";
import { workTools } from "@/lib/pops/work-api";

type Context = { params: Promise<{ operation: string[] }> };

export const GET = withAgent<Context>(async (principal, request, { params }) => {
  const [resource, id, action, extra] = (await params).operation;
  const query = Object.fromEntries(new URL(request.url).searchParams);
  if (extra) return json({ error: "not_found" }, 404);
  if (resource === "tasks") {
    if (!id) return workTools.pops_list_tasks.execute(principal, query);
    if (!action) return workTools.pops_get_task.execute(principal, { taskId: id });
    if (action === "prompt") return workTools.pops_get_pipeline_prompt.execute(principal, { taskId: id, ...query });
  }
  if (id) return json({ error: "not_found" }, 404);
  if (resource === "projects") return workTools.pops_list_projects.execute(principal, {});
  if (resource === "ideas") return workTools.pops_list_ideas.execute(principal, query);
  if (resource === "pipelines") return workTools.pops_list_pipelines.execute(principal, {});
  if (resource === "playbook") return workTools.pops_get_playbook.execute(principal, {});
  return json({ error: "not_found" }, 404);
});

export const POST = withAgent<Context>(async (principal, request, { params }) => {
  const [resource, id, action, extra] = (await params).operation;
  if (extra) return json({ error: "not_found" }, 404);
  if (resource === "tasks") {
    if (!id) return workTools.pops_create_task.execute(principal, await readJsonBody(request));
    if (action === "outcome") return workTools.pops_submit_task_outcome.execute(principal, { taskId: id, input: await readJsonBody(request) });
    if (action === "consolidate") return workTools.pops_consolidate_tasks.execute(principal, { taskId: id, input: await readJsonBody(request) });
    if (action === "reclassify") return workTools.pops_reclassify_legacy_task.execute(principal, { taskId: id, input: await readJsonBody(request) });
    if (action === "claim") {
      const input = await readJsonBody(request);
      return workTools.pops_claim_task.execute(principal, { ...input, taskId: id });
    }
  }
  if (resource === "ideas" && id === "mine" && !action) return workTools.pops_capture_my_idea.execute(principal, await readJsonBody(request));
  if (resource === "ideas" && id === "agent" && !action) return workTools.pops_create_agent_idea.execute(principal, await readJsonBody(request));
  return json({ error: "not_found" }, 404);
});

export const PATCH = withAgent<Context>(async (principal, request, { params }) => {
  const [resource, id, extra] = (await params).operation;
  if (resource !== "tasks" || !id || extra) return json({ error: "not_found" }, 404);
  return workTools.pops_update_task.execute(principal, { taskId: id, input: await readJsonBody(request) });
});

export const DELETE = withAgent<Context>(async (principal, _request, { params }) => {
  const [resource, id, extra] = (await params).operation;
  if (resource !== "ideas" || !id || extra) return json({ error: "not_found" }, 404);
  return workTools.pops_delete_agent_idea.execute(principal, { ideaId: id });
});
