import Link from "next/link";
import { workAction } from "@/app/pops/work-actions";
import { WorkForm } from "@/components/pops/WorkForm";
import { NewTask, workspaces, workspaceName } from "@/components/pops/WorkViews";
import { getPopsDb } from "@/lib/pops/db";
import { listProjects } from "@/lib/pops/projects-ideas";
import { ProjectFields } from "@/components/pops/ProjectFields";

export const metadata = { title: "Projects" };

type TaskRow = { id: string; title: string; turn: string | null };

function TaskLinks({ tasks }: { tasks: TaskRow[] }) {
  return <ul className="pops-work-evidence">{tasks.map((task) => <li key={task.id}>
    <Link href={`/pops/tasks/${task.id}`}>{task.title}</Link>
    {task.turn === "human" && <span className="pops-meta"> · Your turn</span>}
  </li>)}</ul>;
}

export default async function ProjectsPage() {
  const [projects, tasks] = await Promise.all([
    listProjects(),
    getPopsDb().popsTask.findMany({
      where: { turn: { not: null }, deletedAt: null },
      select: { id: true, title: true, workspace: true, projectId: true, turn: true }, orderBy: { title: "asc" },
    }),
  ]);
  return <>
    <h1>Projects</h1>
    <details className="pops-more pops-work-add">
      <summary>Add project</summary>
      <WorkForm action={workAction.bind(null, { action: "project" })} label="Create project"><ProjectFields /></WorkForm>
    </details>
    <NewTask projects={projects} />
    {workspaces.map((workspace) => {
      const entries = projects.filter((project) => project.workspace === workspace);
      const loose = tasks.filter((task) => task.workspace === workspace && !task.projectId);
      return (entries.length > 0 || loose.length > 0) && <section className="pops-work-group" key={workspace} id={workspace}>
        <h2>{workspaceName(workspace)}</h2>
        {entries.length > 0 && <ul className="pops-work-list">{entries.map((project) => {
          const projectTasks = tasks.filter((task) => task.projectId === project.id);
          return <li key={project.id}>
            <Link className="pops-work-objective" href={`/pops/projects/${project.id}`}>{project.name}</Link>
            {projectTasks.length ? <TaskLinks tasks={projectTasks} /> : <p className="pops-muted">No open tasks.</p>}
          </li>;
        })}</ul>}
        {loose.length > 0 && <>
          <h3>No project</h3>
          <TaskLinks tasks={loose} />
        </>}
      </section>;
    })}
    {!projects.length && !tasks.length && <p className="pops-muted">No projects yet.</p>}
  </>;
}
