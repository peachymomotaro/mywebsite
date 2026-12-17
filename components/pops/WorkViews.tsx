import { randomUUID } from "node:crypto";
import Link from "next/link";
import type { PopsProject } from "@prisma/client";
import { workAction } from "@/app/pops/work-actions";
import { WorkForm } from "@/components/pops/WorkForm";
import { WORKSPACES } from "@/lib/pops/constants";
import type { workCard } from "@/lib/pops/lifecycle";
import { evidenceSchema, questionSchema } from "@/lib/pops/lifecycle-schema";

type Task = ReturnType<typeof workCard>;
export const workspaces = ["work", "learn", "writing", "experiments", "personal"] as const;
export const workspaceName = (workspace: (typeof workspaces)[number]) => workspace === "learn" ? "Learn" : WORKSPACES[workspace].label;

export function WorkspaceField({ value }: { value?: string }) {
  return <label>Workspace
    <select name="workspace" defaultValue={value ?? "work"}>
      {workspaces.map((workspace) => <option key={workspace} value={workspace}>{workspaceName(workspace)}</option>)}
    </select>
  </label>;
}

export function ProjectField({ projects, value }: { projects: PopsProject[]; value?: string | null }) {
  return <label>Project
    <select name="projectId" defaultValue={value ?? ""}>
      <option value="">Standalone task or idea</option>
      {projects.map((project) => <option value={project.id} key={project.id}>{project.name} · {workspaceName(project.workspace)}</option>)}
    </select>
  </label>;
}

export function MoveField({ projects, projectId, workspace }: { projects: PopsProject[]; projectId: string | null; workspace: string }) {
  return <label>Move to
    <select name="destination" defaultValue={projectId ? `project:${projectId}` : `workspace:${workspace}`}>
      {workspaces.map((key) => <optgroup key={key} label={workspaceName(key)}>
        <option value={`workspace:${key}`}>{workspaceName(key)} · no project</option>
        {projects.filter((project) => project.workspace === key).map((project) =>
          <option value={`project:${project.id}`} key={project.id}>{project.name}</option>)}
      </optgroup>)}
    </select>
  </label>;
}

export function NewTask({ projects, projectId, originTaskId }: { projects: PopsProject[]; projectId?: string; originTaskId?: string }) {
  return <details className="pops-more pops-work-add">
    <summary>{originTaskId ? "Add subtask" : "Add task"}</summary>
    <WorkForm action={workAction.bind(null, { action: "create" })} label="Create task">
      <input type="hidden" name="key" value={randomUUID()} />
      {originTaskId && <input type="hidden" name="originTaskId" value={originTaskId} />}
      {projectId && <input type="hidden" name="projectId" value={projectId} />}
      {!projectId && !originTaskId && <><ProjectField projects={projects} /><WorkspaceField /></>}
      <label>Objective <input name="title" required maxLength={200} /></label>
      <label>Details <textarea name="description" maxLength={8000} rows={2} /></label>
      <label>Finished when <input name="completionCondition" required maxLength={1000} /></label>
      <label>Next agent action <input name="nextAction" maxLength={600} /></label>
      <label>Or a question for yourself <input name="question" maxLength={600} /></label>
      <label>Evidence link <input name="evidence" type="url" /></label>
    </WorkForm>
  </details>;
}

export function Evidence({ value }: { value: unknown }) {
  const links = evidenceSchema.parse(value);
  return links.length > 0 && <ul className="pops-work-evidence">
    {links.map((link) => <li key={link.url}><a href={link.url} target="_blank" rel="noreferrer">{link.title}</a></li>)}
  </ul>;
}

export function Question({ task, fromDetail }: { task: Task; fromDetail?: boolean }) {
  const question = questionSchema.parse(task.question);
  const context = { action: "answer" as const, id: task.id, revision: task.revision, fromDetail };
  return <div className="pops-work-question">
    <h3>{question.text}</h3>
    {question.context && <p className="pops-description">{question.context}</p>}
    {task.summary && <p className="pops-muted">{task.summary}</p>}
    <Evidence value={task.evidence} />
    {!!question.options.length && <div className="pops-work-buttons">
      {question.options.map((option, index) => (
        <WorkForm key={option.label} label={option.label} secondary={index > 0}
          value={{ name: "option", value: String(index) }}
          action={workAction.bind(null, { ...context, key: randomUUID() })} />
      ))}
    </div>}
    {question.allowText && (
      <WorkForm action={workAction.bind(null, { ...context, key: randomUUID() })} label="Send answer" secondary={!!question.options.length}>
        <label>Your answer <textarea name="answer" required rows={2} maxLength={3000} /></label>
      </WorkForm>
    )}
  </div>;
}

export function AdoptTask({ task, fromDetail }: { task: Task; fromDetail?: boolean }) {
  return <details className="pops-more">
    <summary>Adopt into the agent queue</summary>
    <WorkForm action={workAction.bind(null, { id: task.id, revision: task.revision, fromDetail, key: randomUUID(), action: "redirect" })} label="Set next action">
      <label>Finished when <input name="completionCondition" required maxLength={1000} /></label>
      <label>Next action <input name="nextAction" required maxLength={600} /></label>
    </WorkForm>
  </details>;
}

export function DeleteTask({ task, fromDetail }: { task: Task; fromDetail?: boolean }) {
  return <details className="pops-more">
    <summary>Delete task</summary>
    <p>This permanently removes the task and its history. Subtasks stay in POps.</p>
    <WorkForm action={workAction.bind(null, { id: task.id, revision: task.revision, fromDetail, key: randomUUID(), action: "delete" })} label="Delete permanently" secondary />
  </details>;
}

export function TaskControls({ task, fromDetail }: { task: Task; fromDetail?: boolean }) {
  return <div className="pops-work-controls">
    {!task.turn && <AdoptTask task={task} fromDetail={fromDetail} />}
    <DeleteTask task={task} fromDetail={fromDetail} />
  </div>;
}

export function TaskList({ tasks, projects, autoEnabled }: { tasks: Task[]; projects: PopsProject[]; autoEnabled?: boolean }) {
  const groups = new Map<string | null, Task[]>();
  for (const task of tasks) groups.set(task.projectId, [...(groups.get(task.projectId) ?? []), task]);
  return [...groups].map(([projectId, rows]) => (
    <section className="pops-work-group" key={projectId ?? "standalone"}>
      <h2>{projects.find((project) => project.id === projectId)?.name ?? "Standalone tasks"}</h2>
      <ul className="pops-work-list">
        {rows.map((task) => <li key={task.id}>
          <Link className="pops-work-objective" href={`/pops/tasks/${task.id}`}>{task.title}</Link>
          {task.turn === "human" ? <Question task={task} /> : <>
            <p>{task.nextAction}</p>
            <Evidence value={task.evidence} />
            <div className="pops-work-buttons">
              <span className="pops-meta">{task.claimed ? "Execution claimed" : autoEnabled && task.autoPrUrl ? "Automatic PR check" : "Manual run"}</span>
              <Link href={`/pops/tasks/${task.id}#run`}>Run agent</Link>
            </div>
            <TaskControls task={task} />
          </>}
        </li>)}
      </ul>
    </section>
  ));
}
