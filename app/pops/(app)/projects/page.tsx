import Link from "next/link";
import { workAction } from "@/app/pops/work-actions";
import { WorkForm } from "@/components/pops/WorkForm";
import { workspaces, workspaceName } from "@/components/pops/WorkViews";
import { getPopsDb } from "@/lib/pops/db";
import { listProjects } from "@/lib/pops/projects-ideas";
import { ProjectFields } from "@/components/pops/ProjectFields";

export const metadata = { title: "Projects" };

export default async function ProjectsPage() {
  const [projects, looseTasks] = await Promise.all([
    listProjects(),
    getPopsDb().popsTask.findMany({
      where: { projectId: null, turn: { not: null }, deletedAt: null },
      select: { id: true, title: true, workspace: true }, orderBy: { title: "asc" },
    }),
  ]);
  return <>
    <h1>Projects</h1>
    <details className="pops-more pops-work-add">
      <summary>Add project</summary>
      <WorkForm action={workAction.bind(null, { action: "project" })} label="Create project"><ProjectFields /></WorkForm>
    </details>
    {workspaces.map((workspace) => {
      const entries = projects.filter((project) => project.workspace === workspace);
      const loose = looseTasks.filter((task) => task.workspace === workspace);
      return (entries.length > 0 || loose.length > 0) && <section className="pops-work-group" key={workspace} id={workspace}>
        <h2>{workspaceName(workspace)}</h2>
        {entries.length > 0 && <ul className="pops-work-list">{entries.map((project) => <li key={project.id}>
          <Link className="pops-work-objective" href={`/pops/projects/${project.id}`}>{project.name}</Link>
          {project.description && <p className="pops-description">{project.description}</p>}
        </li>)}</ul>}
        {loose.length > 0 && <>
          <h3>No project</h3>
          <ul className="pops-work-evidence">{loose.map((task) => <li key={task.id}>
            <Link href={`/pops/tasks/${task.id}`}>{task.title}</Link>
          </li>)}</ul>
        </>}
      </section>;
    })}
    {!projects.length && !looseTasks.length && <p className="pops-muted">No projects yet.</p>}
  </>;
}
