import Link from "next/link";
import { workAction } from "@/app/pops/work-actions";
import { WorkForm } from "@/components/pops/WorkForm";
import { workspaces, workspaceName } from "@/components/pops/WorkViews";
import { listProjects } from "@/lib/pops/projects-ideas";
import { ProjectFields } from "@/components/pops/ProjectFields";

export const metadata = { title: "Projects" };

export default async function ProjectsPage() {
  const projects = await listProjects();
  return <>
    <h1>Projects</h1>
    <details className="pops-more pops-work-add">
      <summary>Add project</summary>
      <WorkForm action={workAction.bind(null, { action: "project" })} label="Create project"><ProjectFields /></WorkForm>
    </details>
    {workspaces.map((workspace) => {
      const entries = projects.filter((project) => project.workspace === workspace);
      return entries.length > 0 && <section className="pops-work-group" key={workspace} id={workspace}>
        <h2>{workspaceName(workspace)}</h2>
        <ul className="pops-work-list">{entries.map((project) => <li key={project.id}>
          <Link className="pops-work-objective" href={`/pops/projects/${project.id}`}>{project.name}</Link>
          {project.description && <p className="pops-description">{project.description}</p>}
        </li>)}</ul>
      </section>;
    })}
    {!projects.length && <p className="pops-muted">No projects yet.</p>}
  </>;
}
