import { obsidianEnabled } from "@/lib/pops/obsidian-config";
import { revokeCredentialAction } from "@/app/pops/actions";
import { NewCredential } from "@/components/pops/NewCredential";
import { siteBaseUrl } from "@/lib/pops/agent-ops";
import { CURRENT_AGENT_SCOPES } from "@/lib/pops/constants";
import { getPopsDb } from "@/lib/pops/db";
import { ago, formatDate } from "@/lib/pops/format";

export const metadata = { title: "Connect" };

const ENDPOINTS = [
  ["GET", "/api/pops/v2/tasks", "List tasks by turn, workspace or project"],
  ["GET", "/api/pops/v2/tasks/{id}", "Current task and its evidence"],
  ["POST", "/api/pops/v2/tasks", "Create necessary task work"],
  ["PATCH", "/api/pops/v2/tasks/{id}", "Update task details with its current revision"],
  ["POST", "/api/pops/v2/tasks/{id}/outcome", "Apply one outcome"],
  ["GET", "/api/pops/v2/projects", "Projects and repositories"],
  ["GET", "/api/pops/v2/ideas", "Read ideas"],
  ["POST", "/api/pops/v1/quiz/papers", "Upload quiz papers (quiz:write)"],
  ["GET", "/api/pops/v1/quiz/marks", "Read quiz marks (quiz:read)"],
];

export default async function ConnectPage() {
  const credentials = await getPopsDb().popsAgentCredential.findMany({ orderBy: { createdAt: "desc" } });
  const base = siteBaseUrl();
  const now = new Date();

  return (
    <>
      <h1>Connect</h1>
      <p className="pops-lede">Grant a trusted connection standing permission to advance, ask about, consolidate or permanently delete tasks.</p>

      <h2>Ways to connect</h2>
      <ol className="pops-list" style={{ borderTop: "var(--pops-rule)" }}>
        <li>
          <strong>Agents via MCP.</strong>{" "}
          <span className="pops-muted">Add a custom MCP connector using <code>{base}/api/pops/mcp</code>, choose OAuth with automatic client registration, then sign in to POps and allow the connection. No API key is needed.</span>
          <p className="pops-muted">In your agent app, add a custom connector with this URL and choose automatic registration (in Claude: Customize &rarr; Connectors &rarr; Add custom connector, then &ldquo;Register automatically&rdquo;). Enable POps in your conversation.</p>
          <p className="pops-muted">Reconnect existing clients and refresh their tools. On the consent page, select the standing task-management permission. Each connection can be revoked separately below.</p>
        </li>
        <li>
          <strong>OpenAPI action.</strong>{" "}
          <span className="pops-muted">
            Import <code>{base}/api/pops/v2/openapi.json</code> as an action, choosing API key, then Bearer, using a credential below.
          </span>
        </li>
        <li>
          <strong>Portable task prompt.</strong>{" "}
          <span className="pops-muted">
            Give a task prompt to a POps-connected agent and it will save the outcome. Manual JSON import is available if its connection cannot write to POps.
          </span>
        </li>
      </ol>

      <h2>Agent credentials</h2>
      <p className="pops-muted">OAuth connections appear here after you connect. Create a bearer credential below for scripts, coding agents, or OpenAPI actions.</p>
      <NewCredential scopes={CURRENT_AGENT_SCOPES.filter((scope) => scope !== "ideas:obsidian" || obsidianEnabled())} />
      {credentials.length ? (
        <table className="pops-table" style={{ marginTop: 16 }}>
          <thead>
            <tr><th scope="col">Name</th><th scope="col">Token</th><th scope="col">Scopes</th><th scope="col">Used</th><th scope="col" /></tr>
          </thead>
          <tbody>
            {credentials.map((c) => (
              <tr key={c.id}>
                <td>{c.name}<div className="pops-meta">created {formatDate(c.createdAt)}</div></td>
                <td><code>{c.tokenPrefix}…</code></td>
                <td className="pops-meta">{c.scopes.join(" ")}</td>
                <td className="pops-meta">{c.lastUsedAt ? ago(c.lastUsedAt, now) : "never"}</td>
                <td>
                  {c.revokedAt ? (
                    <span className="pops-meta">revoked {formatDate(c.revokedAt)}</span>
                  ) : (
                    <form action={revokeCredentialAction}>
                      <input type="hidden" name="id" value={c.id} />
                      <button type="submit" className="pops-link-button">Revoke</button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}

      <details className="pops-more" style={{ marginTop: 32 }}>
        <summary>API reference</summary>
        <table className="pops-table">
          <tbody>
            {ENDPOINTS.map(([method, path, note]) => (
              <tr key={method + path}>
                <td className="pops-mono">{method}</td>
                <td><code>{path}</code></td>
                <td className="pops-muted">{note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </>
  );
}
