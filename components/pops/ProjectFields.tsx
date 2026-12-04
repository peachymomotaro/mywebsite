import type { PopsProject } from "@prisma/client";
import { WorkspaceField } from "@/components/pops/WorkViews";

export function ProjectFields({ project }: { project?: PopsProject }) {
  return <>
    <label>Name <input name="name" defaultValue={project?.name} required maxLength={120} /></label>
    <label>Description <textarea name="description" defaultValue={project?.description} maxLength={1200} /></label>
    <WorkspaceField value={project?.workspace} />
    <label>GitHub repositories <input name="repositories" defaultValue={project?.repositories.join(", ")} placeholder="owner/repository" /></label>
  </>;
}
