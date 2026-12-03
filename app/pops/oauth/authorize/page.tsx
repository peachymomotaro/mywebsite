import { obsidianEnabled } from "@/lib/pops/obsidian-config";
import Link from "next/link";
import { requireOwner } from "@/lib/pops/session";
import { OAuthError, validateAuthorizationRequest } from "@/lib/pops/oauth";
import { CURRENT_AGENT_SCOPES, STANDING_SCOPES } from "@/lib/pops/constants";
import { consentAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Connect to POps", robots: { index: false, follow: false }, referrer: "no-referrer" as const };

const PERMISSIONS: Record<string, string> = {
  "tasks:read": "Read tasks, projects, ideas, pipelines, and the playbook",
  "tasks:manage": "Create necessary tasks and update, ask, consolidate or permanently delete tasks",
  "ideas:capture": "Capture an idea in My ideas when you explicitly ask the agent",
  "ideas:manage": "Add and remove experimental agent ideas",
  "ideas:obsidian": "Read and add local Obsidian references and research to existing owner ideas",
  "quiz:read": "Read quiz marks",
  "quiz:write": "Upload quiz papers",
  "proposals:write": "Suggest pipeline and playbook changes for your review",
  "proposals:manage": "Read, amend, consolidate and withdraw reusable proposals",
  "pipelines:manage": "Create, update, retire and restore pipelines and manage reusable instruction modules",
  "playbook:manage": "Update and restore shared playbook guidance",
};

export default async function AuthorizePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (Array.isArray(value)) value.forEach((item) => params.append(key, item));
    else if (value !== undefined) params.set(key, value);
  }
  const query = params.toString();
  await requireOwner(`/pops/oauth/authorize?${query}`);
  let request;
  try { request = await validateAuthorizationRequest(params); } catch (error) {
    if (!(error instanceof OAuthError)) throw error;
    return <main className="pops-login"><h1>Connection unavailable</h1><p>{error.message}</p><Link href="/pops/connect">Back to connections</Link></main>;
  }
  return (
    <main className="pops-login">
      <h1>Connect to POps</h1>
      <p><strong>{request.client.name}</strong> is requesting access to POps.</p>
      <p className="pops-muted">Approve only if you just started this connection in your agent. The client supplies its own name.</p>
      <p>Return address: <code style={{ overflowWrap: "anywhere" }}>{request.redirectUri}</code></p>
      <ul>{CURRENT_AGENT_SCOPES.filter((scope) => request.scopes.includes(scope) && !STANDING_SCOPES.some((standing) => standing === scope)).map((scope) => <li key={scope}>{PERMISSIONS[scope]}</li>)}</ul>
      <p className="pops-muted">Grant standing permissions only to a trusted agent. Revoke access from Connect.</p>
      <form action={consentAction.bind(null, query)}>
        {STANDING_SCOPES.filter((scope) => (scope !== "ideas:obsidian" || obsidianEnabled()) && (request.canAddStandingScopes || request.scopes.includes(scope))).map((scope) => (
          <label className="pops-check" key={scope}>
            <input type="checkbox" name="standing" value={scope} /> {PERMISSIONS[scope]}
          </label>
        ))}
        <button className="pops-button" name="consent" value="approve" type="submit">Allow connection</button>{" "}
        <button className="pops-button pops-button--secondary" name="consent" value="deny" type="submit">Cancel</button>
      </form>
    </main>
  );
}
