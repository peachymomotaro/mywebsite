import Link from "next/link";
import { notFound } from "next/navigation";
import { archivePipelineAction, restorePipelineAction, savePipelineAction } from "@/app/pops/actions";
import { approvalFormId, PipelineProposalDraft, PipelineProposalReview } from "@/components/pops/PipelineProposalReview";
import { PipelineFields } from "@/components/pops/PipelineFields";
import { DeletePipelineControl } from "@/components/pops/DeletePipelineControl";
import { WORKSPACES } from "@/lib/pops/constants";
import { assembleInstructions } from "@/lib/pops/instructions";
import { formatDateTime } from "@/lib/pops/format";
import { getPipelineProposalPreview } from "@/lib/pops/pipeline-proposal-review";
import { getCurrentPlaybook, getPipeline, isSystemPipeline, listReviewedPipelineProposals } from "@/lib/pops/library";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return { title: (await getPipeline(slug))?.name ?? "Pipeline" };
}

export default async function PipelinePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ edit?: string; proposal?: string; review?: string; applied?: string; error?: string }>;
}) {
  const { slug } = await params;
  const { edit, proposal: proposalId, review, applied, error } = await searchParams;
  const pipeline = await getPipeline(slug);
  if (!pipeline) notFound();
  const current = pipeline.versions.find((v) => v.version === pipeline.currentVersion)!;
  const pending = pipeline.proposals.filter(({ kind }) => kind === "pipeline_change");
  const selected = proposalId ? pending.find(({ id }) => id === proposalId) : review === "1" ? pending[0] : undefined;
  const others = pending.filter(({ id }) => id !== selected?.id);
  const [reviewed, effective, preview] = await Promise.all([
    listReviewedPipelineProposals(pipeline.id),
    getCurrentPlaybook().then((playbook) => assembleInstructions(playbook, { name: pipeline.name, selected: current },
      pipeline.workspace ? WORKSPACES[pipeline.workspace].boundaries : [])),
    selected ? getPipelineProposalPreview(slug, current, selected) : null,
  ]);
  const back = `/pops/pipelines/${slug}`;
  const editing = edit === "1" && !selected;
  const appliedVersion = /^\d+$/.test(applied ?? "") && Number(applied) <= current.version ? Number(applied) : null;

  return (
    <>
      <p className="pops-small"><Link href="/pops/pipelines">All pipelines</Link></p>
      <h1>{pipeline.name}</h1>
      <p className="pops-meta">Current version {pipeline.currentVersion}{pipeline.archived ? ", archived" : ""}</p>
      {error && <p className="pops-notice pops-error" role="alert">{error}</p>}
      {appliedVersion && <p className="pops-notice" role="status">Proposal applied. Version {appliedVersion} published.</p>}
      {selected ? (
        <PipelineProposalReview slug={slug} current={current} proposal={selected} otherProposals={others} preview={preview} />
      ) : (
        <>
          {proposalId && <p className="pops-muted">This proposal is no longer pending for this pipeline.</p>}
          <p className="pops-lede">{pipeline.summary}</p>
          {pending.length > 0 && <p><Link href={`${back}?review=1`}>Review pending changes ({pending.length})</Link></p>}
          {!editing && <div className="pops-pre pops-description">{current.instructions}</div>}
        </>
      )}

      <details className="pops-more pops-pipeline-advanced" open={editing || undefined}>
        <summary>Advanced options</summary>
        <details className="pops-more" open={editing || undefined}>
          <summary>Edit pipeline</summary>
          <form action={savePipelineAction}>
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="baseVersion" value={pipeline.currentVersion} />
            <PipelineFields values={{ ...pipeline, instructions: current.instructions, expectedEvidence: current.expectedEvidence, modules: effective.modules }} currentInstructions={current.instructions} />
            <div className="pops-actions">
              <button type="submit" className="pops-secondary">Save pipeline changes</button>
            </div>
          </form>
        </details>
        <details className="pops-more">
          <summary>Workspace, expected evidence and shared standards</summary>
          <p>{pipeline.workspace ? WORKSPACES[pipeline.workspace].label : "Any workspace"}</p>
          {current.expectedEvidence && <p className="pops-description">{current.expectedEvidence}</p>}
          {effective.modules.length > 0 && <ul>
            {effective.modules.map(({ slug, version, title }) => <li key={slug}>{title}, v{version}</li>)}
          </ul>}
          <details className="pops-more">
            <summary>Effective prompt instructions</summary>
            <div className="pops-pre pops-description">{effective.text}</div>
          </details>
        </details>
        {selected && preview && <PipelineProposalDraft slug={slug} proposal={selected} version={current.version} instructions={preview.instructions} editing />}
        {selected && (
          <details className="pops-more">
            <summary>Proposal history and supersession</summary>
            <p><Link href={`/pops/pipelines?history=${selected.id}#proposal-history`}>View proposal history</Link></p>
            {preview && others.length > 0 && <fieldset className="pops-review-supersede">
              <legend>Supersede when this change is applied</legend>
              {others.map((other) => <label className="pops-check" key={other.id}>
                <input type="checkbox" name="supersedes" value={`${other.id}:${other.revision}`} form={approvalFormId} />
                {other.title}
              </label>)}
            </fieldset>}
          </details>
        )}

        {reviewed.length ? (
          <details className="pops-more">
            <summary>Reviewed proposals ({reviewed.length})</summary>
            <ul className="pops-list">
              {reviewed.map((p) => (
                <li key={p.id}>
                  <strong>{p.title}</strong>
                  <p className="pops-small pops-muted">{p.reviewNote || p.status} <Link href={`/pops/pipelines?history=${p.id}#proposal-history`}>View history</Link></p>
                </li>
              ))}
            </ul>
          </details>
        ) : null}

        <details className="pops-more">
          <summary>Version history ({pipeline.versions.length})</summary>
          <ol className="pops-history">
            {pipeline.versions.map((v) => (
              <li key={v.id}>
                <details>
                  <summary>
                    <span className="pops-when">v{v.version}</span>
                    <span className="pops-summary">
                      {v.changeNote} <span className="pops-meta">{formatDateTime(v.createdAt)}, {v.actorLabel ?? v.author}</span>
                    </span>
                  </summary>
                  <div className="pops-entry-body">
                    <div className="pops-pre pops-description">{v.instructions}</div>
                    {v.version !== pipeline.currentVersion && <form action={restorePipelineAction}>
                      <input type="hidden" name="slug" value={slug} />
                      <input type="hidden" name="baseVersion" value={pipeline.currentVersion} />
                      <input type="hidden" name="restoreVersion" value={v.version} />
                      <label>Reason <input name="reason" required maxLength={800} /></label>
                      <button type="submit" className="pops-secondary">Restore version {v.version}</button>
                    </form>}
                  </div>
                </details>
              </li>
            ))}
          </ol>
        </details>

        <details className="pops-more">
          <summary>Archive or delete</summary>
          <form action={archivePipelineAction}>
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="archived" value={pipeline.archived ? "false" : "true"} />
            <input type="hidden" name="baseVersion" value={pipeline.currentVersion} />
            {!pipeline.archived && <label>Replacement pipeline slug <input name="replacement" /></label>}
            <button type="submit" className="pops-link-button pops-small">{pipeline.archived ? "Restore this pipeline" : "Archive this pipeline"}</button>
          </form>
          {!isSystemPipeline(pipeline.slug) && !pipeline.versions.some((v) => v.version === 1 && v.author === "system") ? <DeletePipelineControl id={pipeline.id} name={pipeline.name} /> : null}
        </details>
      </details>
    </>
  );
}
