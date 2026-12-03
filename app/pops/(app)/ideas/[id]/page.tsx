import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { obsidianOwnerAction } from "@/app/pops/obsidian-actions";
import { CopyButton } from "@/components/pops/CopyButton";
import { WorkForm } from "@/components/pops/WorkForm";
import { PopsNotFoundError } from "@/lib/pops/errors";
import { readIdeaResearch } from "@/lib/pops/obsidian";
import { responseSchema } from "@/lib/pops/obsidian-schema";
import { requireOwner } from "@/lib/pops/session";

type Reference = Awaited<ReturnType<typeof readIdeaResearch>>["references"][number];
type Question = Reference["questions"][number];
type Response = Question["responses"][number];
type Source = ReturnType<typeof responseSchema.parse>["sources"][number];

const statusLabels = {
  answered: "Answered", suggested: "Research suggested", unanswered: "Unanswered", stale: "Stale", dismissed: "Dismissed",
} as const;

function NoteFields({ reference }: { reference?: Reference }) {
  return <>
    <label>Vault ID <input name="vaultId" required pattern="[a-zA-Z0-9_\\-]{1,80}" defaultValue={reference?.vaultId} /></label>
    <label>Relative Markdown path <input name="path" required maxLength={500} defaultValue={reference?.path} /></label>
    <label>Note title <input name="title" required maxLength={200} defaultValue={reference?.title} /></label>
    <label>Relationship <select name="relationship" defaultValue={reference?.relationship ?? "draft"}>
      <option value="draft">Draft</option><option value="research">Research</option><option value="quote">Quote</option>
    </select></label>
    <label className="pops-check"><input type="checkbox" name="keepQuestionText" defaultChecked={reference?.keepQuestionText} /> Save bracketed question text in POps</label>
  </>;
}

function ResponseView({ response, stale }: { response: Response; stale: boolean }) {
  const sources = response.sources as Source[];
  return <>
    <p className="pops-meta">{response.authorName} · <time dateTime={response.createdAt.toISOString()}>{response.createdAt.toISOString().slice(0, 10)}</time>{stale && " · Earlier draft revision"}</p>
    <p className="pops-description">{response.summary}</p>
    {response.argument && <><h4>Argument</h4><p className="pops-description">{response.argument}</p></>}
    {response.suggestion && <><h4>Suggestion</h4><p className="pops-description">{response.suggestion}</p></>}
    {!!sources.length && <ul className="pops-work-evidence">{sources.map(({ url, title, note }, index) =>
      <li key={index}><a href={url} target="_blank" rel="noreferrer">{title}</a>{note && <p>{note}</p>}</li>
    )}</ul>}
  </>;
}

function QuestionView({ question, reference, ideaId }: { question: Question; reference: Reference; ideaId: string }) {
  const [latest, ...history] = question.responses;
  const command = { ideaId, referenceId: reference.id, questionId: question.id, revision: question.revision };
  const sources = (latest?.sources ?? []) as Source[];
  const sourceFields = sources.length < 12 ? [...sources, undefined] : sources;
  const lines = question.lineStart === question.lineEnd ? `Line ${question.lineStart}` : `Lines ${question.lineStart}–${question.lineEnd}`;
  return <li>
    <p className="pops-meta">{lines} · {statusLabels[question.status]}</p>
    {question.text && <p className="pops-description">{question.text}</p>}
    {latest && <ResponseView response={latest} stale={latest.sha256 !== reference.sha256} />}
    {!!history.length && <details className="pops-more"><summary>Earlier responses</summary>
      <ol>{history.map((response) => <li key={response.id}><ResponseView response={response} stale={response.sha256 !== reference.sha256} /></li>)}</ol>
    </details>}
    {reference.sha256 && question.sha256 === reference.sha256 && !question.dismissed && <details className="pops-more">
      <summary>{latest ? "Revise response" : "Add response"}</summary>
      <WorkForm action={obsidianOwnerAction.bind(null, { ...command, action: "response", key: randomUUID(), sha256: reference.sha256 })} label="Save response">
        <label>Status <select name="kind" defaultValue={latest?.kind ?? "answered"}>
          <option value="answered">Answered</option><option value="suggested">Research suggested</option>
        </select></label>
        <label>Summary <textarea name="summary" required maxLength={4000} defaultValue={latest?.summary} /></label>
        <label>Argument <textarea name="argument" maxLength={4000} defaultValue={latest?.argument} /></label>
        <label>Suggestion <textarea name="suggestion" maxLength={4000} defaultValue={latest?.suggestion} /></label>
        {sourceFields.map((source, index) => <fieldset key={index}>
          <legend>Source {index + 1}</legend>
          <label>Title <input name="sourceTitle" maxLength={200} defaultValue={source?.title} /></label>
          <label>URL <input name="sourceUrl" type="url" maxLength={2048} defaultValue={source?.url} /></label>
          <label>Evidence or locator <input name="sourceNote" maxLength={600} defaultValue={source?.note} /></label>
        </fieldset>)}
      </WorkForm>
    </details>}
    <WorkForm action={obsidianOwnerAction.bind(null, { ...command, action: question.dismissed ? "reopen" : "dismiss" })}
      label={question.dismissed ? "Reopen question" : "Dismiss question"} secondary />
  </li>;
}

export default async function IdeaResearchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireOwner();
  const { idea, references } = await readIdeaResearch(id).catch((error) => {
    if (error instanceof PopsNotFoundError) notFound();
    throw error;
  });
  return <>
    <p className="pops-meta"><Link href={`/pops/ideas#${id}`}>Ideas</Link>
      {idea.projectId && <> / <Link href={`/pops/projects/${idea.projectId}`}>Project</Link></>}</p>
    <h1>{idea.title}</h1>
    {idea.notes && <p className="pops-description">{idea.notes}</p>}
    <h2>Obsidian research</h2>
    <a href={`/pops/ideas/${id}/export`}>Export research as JSON</a>
    <details className="pops-more"><summary>Link a note</summary>
      <WorkForm action={obsidianOwnerAction.bind(null, { ideaId: id, action: "link" })} label="Link note"><NoteFields /></WorkForm>
    </details>
    {references.map((reference) => {
      const target = { ideaId: id, referenceId: reference.id, revision: reference.revision };
      const uri = new URLSearchParams({ vault: reference.vaultId, file: reference.path }).toString().replaceAll("+", "%20");
      return <section key={reference.id} className="pops-work-group">
        <h3>{reference.title}</h3>
        <p>{reference.relationship} · <code>{reference.path}</code></p>
        <p className="pops-meta">{reference.inspectedAt ? `Inspected ${reference.inspectedAt.toISOString().slice(0, 10)}` : "Awaiting local inspection"}</p>
        <p><a href={`obsidian://open?${uri}`}>Open in Obsidian</a>{" "}<CopyButton text={reference.path} label="Copy relative path" /></p>
        <details className="pops-more"><summary>Edit reference or fix path</summary>
          <WorkForm action={obsidianOwnerAction.bind(null, { ...target, action: "edit" })} label="Save reference"><NoteFields reference={reference} /></WorkForm>
        </details>
        <details className="pops-more"><summary>Unlink note</summary>
          <WorkForm action={obsidianOwnerAction.bind(null, { ...target, action: "unlink" })} label="Unlink note" secondary>
            <label className="pops-check"><input type="checkbox" name="confirm" required /> Remove the reference and its research history from POps</label>
          </WorkForm>
        </details>
        {!!reference.questions.length && <ol className="pops-work-list">{reference.questions.map((question) =>
          <QuestionView key={question.id} question={question} reference={reference} ideaId={id} />
        )}</ol>}
      </section>;
    })}
  </>;
}
