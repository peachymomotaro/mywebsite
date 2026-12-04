import { obsidianEnabled } from "@/lib/pops/obsidian-config";
import Link from "next/link";
import { randomUUID } from "node:crypto";
import { workAction } from "@/app/pops/work-actions";
import { WorkForm } from "@/components/pops/WorkForm";
import { ProjectField, WorkspaceField } from "@/components/pops/WorkViews";
import { getPopsDb } from "@/lib/pops/db";
import { listIdeas, listProjects } from "@/lib/pops/projects-ideas";

export const metadata = { title: "Ideas" };

export default async function IdeasPage() {
  const [ideas, projects, prefs] = await Promise.all([
    listIdeas(), listProjects(), getPopsDb().popsPreferences.findUnique({ where: { id: 1 } }),
  ]);
  return <>
    <h1>Ideas</h1>
    <details className="pops-more pops-work-add"><summary>Add to My ideas</summary>
      <WorkForm action={workAction.bind(null, { action: "idea" })} label="Add idea">
        <label>Title <input name="title" required maxLength={200} /></label>
        <label>Notes <textarea name="notes" maxLength={8000} /></label>
        <ProjectField projects={projects} />
      </WorkForm>
    </details>
    {(["owner", "agent"] as const).map((source) => {
      const collection = ideas.filter((idea) => idea.source === source);
      return <section className="pops-work-group" key={source}>
        <h2>{source === "owner" ? "My ideas" : "Agent ideas — experimental"}</h2>
        {!collection.length && <p className="pops-muted">No ideas here yet.</p>}
        <ul className="pops-work-list">
          {collection.map((idea) => <li key={idea.id} id={idea.id}>
            <h3>{source === "owner" && obsidianEnabled() ? <Link href={`/pops/ideas/${idea.id}`}>{idea.title}</Link> : idea.title}</h3>
            {idea.notes && <p className="pops-description">{idea.notes}</p>}
            {idea.projectId && <p className="pops-meta">{projects.find(({ id }) => id === idea.projectId)?.name}</p>}
            <div className="pops-work-buttons">
              {source === "agent" && <WorkForm action={workAction.bind(null, { action: "promoteIdea", id: idea.id })} label="Move to My ideas" secondary />}
              <WorkForm action={workAction.bind(null, { action: "removeIdea", id: idea.id })} label="Delete idea" secondary />
            </div>
            <details className="pops-more"><summary>Turn into task</summary>
              <WorkForm action={workAction.bind(null, { action: "pursueIdea", id: idea.id, key: randomUUID() })} label="Create task">
                {!idea.projectId && <WorkspaceField />}
                <label>Finished when <input name="completionCondition" required maxLength={1000} /></label>
                <label>Next action <input name="nextAction" required maxLength={600} /></label>
              </WorkForm>
            </details>
          </li>)}
        </ul>
        {source === "agent" && <details className="pops-more"><summary>Manage agent ideas</summary>
          <WorkForm action={workAction.bind(null, { action: "preferences" })} label="Save preference" secondary>
            <input type="hidden" name="setting" value="agentIdeas" />
            <label className="pops-check"><input type="checkbox" name="enabled" defaultChecked={prefs?.agentIdeas} /> Allow agents to add ideas</label>
          </WorkForm>
          {!!collection.length && <details className="pops-more"><summary>Clear agent ideas</summary>
            <WorkForm action={workAction.bind(null, { action: "clearIdeas" })} label="Delete all agent ideas" secondary />
          </details>}
        </details>}
      </section>;
    })}
  </>;
}
