import { obsidianEnabled } from "@/lib/pops/obsidian-config";
import Link from "next/link";
import { notFound } from "next/navigation";
import { workAction } from "@/app/pops/work-actions";
import { ProjectFields } from "@/components/pops/ProjectFields";
import { WorkForm } from "@/components/pops/WorkForm";
import { NewTask, TaskList, workspaceName } from "@/components/pops/WorkViews";
import { getPopsDb } from "@/lib/pops/db";
import { listWork } from "@/lib/pops/lifecycle";
import { listIdeas } from "@/lib/pops/projects-ideas";

export default async function ProjectPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ cursor?: string }> }) {
  const [{ id }, { cursor }] = await Promise.all([params, searchParams]);
  const db = getPopsDb();
  const [project, { tasks, nextCursor }, ideas, preferences] = await Promise.all([
    db.popsProject.findUnique({ where: { id } }), listWork({ projectId: id, cursor }),
    listIdeas(id), db.popsPreferences.findUnique({ where: { id: 1 } }),
  ]);
  if (!project) notFound();
  return <>
    <p className="pops-meta"><Link href="/pops/projects">Projects</Link> / {workspaceName(project.workspace)}</p>
    <h1>{project.name}</h1>
    {project.description && <p className="pops-description">{project.description}</p>}
    {!!project.repositories.length && <ul className="pops-work-evidence">{project.repositories.map((repo) =>
      <li key={repo}><a href={`https://github.com/${repo}`} target="_blank" rel="noreferrer">{repo}</a></li>)}</ul>}
    <details className="pops-more"><summary>Edit project</summary>
      <WorkForm action={workAction.bind(null, { action: "project", id })} label="Save project"><ProjectFields project={project} /></WorkForm>
    </details>
    <NewTask projects={[]} projectId={id} />
    {tasks.length ? <TaskList tasks={tasks} projects={[project]} autoEnabled={preferences?.autoGitHub} /> : <p className="pops-muted">No outstanding tasks.</p>}
    {nextCursor && <Link href={`/pops/projects/${id}?cursor=${nextCursor}`}>More tasks</Link>}
    {(["owner", "agent"] as const).map((source) => {
      const collection = ideas.filter((idea) => idea.source === source);
      return collection.length > 0 && <section key={source}>
        <h2>{source === "owner" ? "My ideas" : "Agent ideas — experimental"}</h2>
        <ul className="pops-work-list">{collection.map((idea) => <li key={idea.id}><Link href={source === "owner" && obsidianEnabled() ? `/pops/ideas/${idea.id}` : `/pops/ideas#${idea.id}`}>{idea.title}</Link></li>)}</ul>
      </section>;
    })}
  </>;
}
