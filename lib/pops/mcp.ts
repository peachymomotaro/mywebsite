import type { AgentPrincipal } from "@/lib/pops/agent-auth";
import { describeError } from "@/lib/pops/agent-ops";
import { findWorkTool, workTools } from "@/lib/pops/work-api";

const SUPPORTED_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
type JsonRpcRequest = { jsonrpc: "2.0"; id?: string | number | null; method: string; params?: Record<string, unknown> };
const retired = new Set(["pops_record_agent_run", "pops_set_task_status", "pops_create_decision", "pops_move_task", "pops_get_task_brief", "pops_relay_feedback"]);

function discover(principal: AgentPrincipal) {
  return Object.entries(workTools).filter(([, tool]) => tool.available() && principal.scopes.includes(tool.scope)).map(([name, tool]) => ({
    name, description: tool.description, inputSchema: tool.inputSchema,
    annotations: tool.mutation
      ? { readOnlyHint: false, destructiveHint: tool.mutation === "destructive" }
      : { readOnlyHint: true },
  }));
}

function rpcResult(id: JsonRpcRequest["id"], result: unknown) {
  return { jsonrpc: "2.0" as const, id: id ?? null, result };
}

function rpcError(id: JsonRpcRequest["id"], code: number, message: string) {
  return { jsonrpc: "2.0" as const, id: id ?? null, error: { code, message } };
}

export async function handleMcpMessage(principal: AgentPrincipal, message: JsonRpcRequest) {
  if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return rpcError(message?.id, -32600, "Invalid request");
  }
  const isNotification = message.id === undefined;

  switch (message.method) {
    case "initialize": {
      const requested = String(message.params?.protocolVersion ?? "");
      return rpcResult(message.id, {
        protocolVersion: SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "pops", version: "2.1.0" },
        instructions:
          "Read the task and prior answers before acting. Submit exactly one outcome: continue, ask the owner, or permanently delete once completion or redundancy is verified. Use the granted maintenance scopes to manage proposals and versioned instructions. Foundational permissions and external authority remain enforced separately.",
      });
    }
    case "ping":
      return rpcResult(message.id, {});
    case "tools/list":
      return rpcResult(message.id, { tools: discover(principal) });
    case "tools/call": {
      const name = String(message.params?.name ?? "");
      const args = (message.params?.arguments ?? {}) as Record<string, unknown>;
      try {
        if (retired.has(name)) {
          return rpcResult(message.id, { content: [{ type: "text", text: "This POps v1 tool is retired. Refresh the connector and grant tasks:manage to use pops_submit_task_outcome." }], isError: true });
        }
        const tool = findWorkTool(name);
        if (!tool?.available()) return rpcError(message.id, -32602, `Unknown tool: ${name}`);
        const result = await tool.execute(principal, args);
        return rpcResult(message.id, { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], structuredContent: result, isError: false });
      } catch (error) {
        const described = describeError(error);
        return rpcResult(message.id, { content: [{ type: "text", text: JSON.stringify(described.body) }], isError: true });
      }
    }
    default:
      if (isNotification) return null;
      return rpcError(message.id, -32601, `Method not found: ${message.method}`);
  }
}
