import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { workAction } from "@/app/pops/work-actions";
import { CopyButton } from "@/components/pops/CopyButton";
import { WorkForm } from "@/components/pops/WorkForm";
import { AdoptTask, DeleteTask, Evidence, MoveField, NewTask, ProjectField, Question, WorkspaceField } from "@/components/pops/WorkViews";
import { getPopsDb } from "@/lib/pops/db";
import { listPipelines } from "@/lib/pops/library";
import { getWork } from "@/lib/pops/lifecycle";
import type { WorkDeliverables } from "@/lib/pops/lifecycle-schema";
import { listProjects } from "@/lib/pops/projects-ideas";
import { PopsNotFoundError } from "@/lib/pops/errors";
import { ankiCardSchema } from "@/lib/pops/validation";

export default async function WorkPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [task, projects, pipelines, subtasks] = await Promise.all([
    getWork(id).catch((error: unknown) => {
      if (error instanceof PopsNotFoundError) notFound();
      throw error;
    }),
    listProjects(), listPipelines(),
    getPopsDb().popsTask.findMany({ where: { parentId: id, deletedAt: null }, select: { id: true, title: true } }),
  ]);
  const command = { id, revision: task.revision, key: randomUUID(), fromDetail: true };
  const pending = task.deliverables as WorkDeliverables;
  const legacyCards = task.legacy?.runs.flatMap(({ artefacts }) =>
    Array.isArray(artefacts) ? artefacts.flatMap((item) =>
      item && typeof item === "object" && !Array.isArray(item) && Array.isArray(item.cards) ? item.cards : []) : []) ?? [];
  const cards = [...new Map([
    ...pending.flatMap((item) => item.kind === "anki" ? item.cards : []),
    ...legacyCards.flatMap((input) => {
      const card = ankiCardSchema.safeParse(input);
      return card.success ? [card.data] : [];
    }),
  ].map((card) => [card.id, card])).values()];
  return <>
    <p className="pops-meta"><Link href={task.turn === "human" ? "/pops" : task.turn ? "/pops/agent-queue" : "/pops/settings"}>
      {task.turn === "human" ? "Your turn" : task.turn ? "Agent queue" : "Migration review"}
    </Link>{task.project && <> / <Link href={`/pops/projects/${task.project.id}`}>{task.project.name}</Link></>}</p>
    <h1>{task.title}</h1>
    {task.description && <p className="pops-description">{task.description}</p>}
    {task.completionCondition && <p><strong>Finished when</strong> {task.completionCondition}</p>}
    {task.turn === "human" && <Question task={task} fromDetail />}
    {task.turn !== "human" && <>
      {task.nextAction && <p><strong>Next action</strong> {task.nextAction}</p>}
      {task.summary && <p className="pops-muted">{task.summary}</p>}
      <Evidence value={task.evidence} />
    </>}
    {task.turn === "agent" && <section id="run" className="pops-work-group">
      <h2>Run agent</h2>
      <WorkForm action={workAction.bind(null, { ...command, action: "run" })} label={task.claimed ? "Execution claimed" : "Prepare task prompt"} disabled={task.claimed}>
        <label>Pipeline
          <select name="pipeline" defaultValue={task.preferredPipeline ?? ""}>
            <option value="">Use the task’s next action</option>
            {pipelines.map((pipeline) => <option value={pipeline.slug} key={pipeline.slug}>{pipeline.name}</option>)}
          </select>
        </label>
      </WorkForm>
    </section>}
    {task.turn !== "human" && <details className="pops-more">
      <summary>Import outcome from an unconnected agent</summary>
      <WorkForm action={workAction.bind(null, { ...command, action: "import" })} label="Apply outcome">
        <label>Outcome JSON <textarea name="result" required rows={6} /></label>
      </WorkForm>
    </details>}
    {cards.length > 0 && <section>
      <h2>Anki cards</h2>
      <ul className="pops-work-list">{cards.map(({ id: cardId, deck, front, back }) => <li key={cardId}>
        <details className="pops-more"><summary>{front}</summary><p className="pops-description">{back}</p></details>
        <CopyButton label="Copy inbox JSON" text={JSON.stringify({ version: 1, id: cardId, deck, front, back }, null, 2)} />
      </li>)}</ul>
    </section>}
    {pending.flatMap((item, index) => item.kind === "research" ? [
      <details className="pops-more" key={index}><summary>{item.title}</summary><p className="pops-description">{item.content}</p></details>,
    ] : [])}
    {!!task.related.length && <section><h2>Related tasks</h2><ul className="pops-work-evidence">{task.related.map(({ id: relatedId, note, title }) =>
      <li key={relatedId + note}><Link href={`/pops/tasks/${relatedId}`}>{title}</Link>{note && ` · ${note}`}</li>)}</ul></section>}
    {!!subtasks.length && <section><h2>Subtasks</h2><ul className="pops-work-evidence">{subtasks.map((subtask) =>
      <li key={subtask.id}><Link href={`/pops/tasks/${subtask.id}`}>{subtask.title}</Link></li>)}</ul></section>}
    {!!(task.answers as unknown[]).length && <details className="pops-more"><summary>Previous answers</summary>
      <dl>{(task.answers as { question: string; answer: string }[]).map((item, index) =>
        <div key={index}><dt>{item.question}</dt><dd>{item.answer}</dd></div>)}</dl>
    </details>}
    {task.legacy && <details className="pops-more"><summary>Evidence from before migration</summary>
      <pre className="pops-legacy-evidence">{JSON.stringify(task.legacy, null, 2)}</pre>
    </details>}
    <details className="pops-more"><summary>Move task</summary>
      <p>Put this task in another project or workspace, for example when an agent filed it in the wrong place.</p>
      <WorkForm action={workAction.bind(null, { ...command, key: randomUUID(), action: "move" })} label="Move task">
        <MoveField projects={projects} projectId={task.projectId} workspace={task.workspace} />
      </WorkForm>
    </details>
    <details className="pops-more"><summary>Edit task</summary>
      <WorkForm action={workAction.bind(null, { ...command, key: randomUUID(), action: "edit" })} label="Save task">
        <label>Objective <input name="title" required maxLength={200} defaultValue={task.title} /></label>
        <label>Details <textarea name="description" defaultValue={task.description} maxLength={8000} /></label>
        <label>Finished when <input name="completionCondition" defaultValue={task.completionCondition ?? ""} maxLength={1000} /></label>
        <label>Automatic merge check for a linked pull request
          <input name="autoPrUrl" type="url" defaultValue={task.autoPrUrl ?? ""} />
        </label>
      </WorkForm>
      <NewTask projects={[]} originTaskId={id} />
      <DeleteTask task={task} fromDetail />
    </details>
    {!task.turn && <>
      <AdoptTask task={task} fromDetail />
      <details className="pops-more"><summary>Reclassify task</summary>
        <p>Keep the material you need in the new record. Conversion permanently removes the task and its associated records.</p>
        <details className="pops-more"><summary>Convert to project</summary>
          <WorkForm action={workAction.bind(null, { action: "convert", id, revision: task.revision, key: randomUUID(), target: "project" })} label="Convert to project">
            <label>Project name <input name="name" required maxLength={120} defaultValue={task.title.slice(0, 120)} /></label>
            <label>Description <textarea name="description" maxLength={1200} defaultValue={task.description.slice(0, 1200)} /></label>
            <WorkspaceField value={task.workspace} />
            <label>GitHub repositories <input name="repositories" placeholder="owner/repository" /></label>
          </WorkForm>
        </details>
        <details className="pops-more"><summary>Convert to idea</summary>
          <WorkForm action={workAction.bind(null, { action: "convert", id, revision: task.revision, key: randomUUID(), target: "idea" })} label="Convert to idea">
            <label>Idea title <input name="title" required maxLength={200} defaultValue={task.title} /></label>
            <label>Notes <textarea name="notes" maxLength={8000} defaultValue={task.description} /></label>
            <ProjectField projects={projects} value={task.projectId} />
          </WorkForm>
        </details>
      </details>
    </>}
  </>;
}
