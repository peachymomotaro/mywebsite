import Link from "next/link";
import { reviewProposalAction } from "@/app/pops/actions";
import { WORKSPACES } from "@/lib/pops/constants";
import { DeletePipelineControl } from "@/components/pops/DeletePipelineControl";
import { isSystemPipeline, listPipelines, listProposals } from "@/lib/pops/library";
import { listInstructionModules } from "@/lib/pops/instruction-modules";
import { PopsNotFoundError } from "@/lib/pops/errors";
import { listRetiredProposals, proposalDetail } from "@/lib/pops/proposals";
import { groupPipelineSuggestions } from "@/lib/pops/proposal-groups";

export const metadata = { title: "Pipelines" };

export default async function PipelinesPage({ searchParams }: { searchParams: Promise<{ archived?: string; deleted?: string; error?: string; history?: string }> }) {
  const { archived, deleted, error, history } = await searchParams;
  const showArchived = archived === "1";
  const [all, proposals, { modules }, retired, audit] = await Promise.all([
    listPipelines({ includeArchived: true }), listProposals("pending"), listInstructionModules(), listRetiredProposals(),
    history ? proposalDetail(history).catch((error: unknown) => {
      if (error instanceof PopsNotFoundError) return null;
      throw error;
    }) : null,
  ]);
  const shared = proposals.filter((proposal) => proposal.kind === "shared_standard");
  const pipelines = all.filter((p) => p.archived === showArchived);
  const archivedCount = all.filter((p) => p.archived).length;
  const pipelineProposals = proposals.filter((p) => p.kind === "pipeline_change" || p.kind === "new_pipeline");
  const reviewGroups = groupPipelineSuggestions(pipelineProposals);

  return (
    <>
      <div className="pops-pagehead">
        <h1>Pipelines</h1>
        <Link href="/pops/pipelines/new" className="pops-small">New pipeline</Link>
      </div>
      <p className="pops-lede">Reusable instructions you hand to an agent. Edits are saved as new versions.</p>
      {error && <p className="pops-error" role="alert">{error}</p>}
      {deleted === "1" ? <p className="pops-notice" role="status">Pipeline deleted. Its previous runs and versions were preserved.</p> : null}

      {reviewGroups.length ? (
        <section className="pops-attention" aria-labelledby="h-props">
          <h2 id="h-props">Suggested by agents</h2>
          <p className="pops-small pops-muted">Related suggestions are grouped. You approve changes separately for each named pipeline.</p>
          <ul className="pops-list">
            {reviewGroups.map((group) => (
              <li key={group.key}>
                <div className="pops-row">
                  <strong>{group.title}</strong>
                  <span className="pops-meta">{group.proposals.length} {group.proposals.length === 1 ? "suggestion" : "suggestions"} · {group.targets.length || 1} {group.targets.length === 1 ? "target" : "targets"}</span>
                </div>
                <div className="pops-sub">
                  <strong>Proposed:</strong>{" "}
                  {group.proposals.slice(0, 2).map((p) => p.title).join("; ")}
                  {group.proposals.length > 2 ? `; +${group.proposals.length - 2} more` : ""}
                </div>
                <div className="pops-sub">
                  {group.targets.length
                    ? <>Changes to: {group.targets.map((t) => t.name + ` (${t.slug})`).join(", ")}</>
                    : "Proposes creating a new pipeline"}
                </div>
                {group.targets.length === 1 ? (
                  <Link href={`/pops/pipelines/${group.targets[0].slug}?edit=1`} className="pops-small">Review changes to {group.targets[0].name}</Link>
                ) : null}
                <details className="pops-more">
                  <summary>See {group.proposals.length === 1 ? "proposal" : "individual suggestions"}</summary>
                  {group.proposals.map((p) => (
                    <div key={p.id} className="pops-proposal" style={{ marginTop: 8, marginBottom: 8 }}>
                      <strong>{p.title}</strong>
                      <p className="pops-small">Target: {p.pipeline ? `${p.pipeline.name} (${p.pipeline.slug})` : "New pipeline"}</p>
                      {p.rationale ? <p className="pops-small">{p.rationale.slice(0, 220)}{p.rationale.length > 220 ? "…" : ""}</p> : null}
                      <div className="pops-actions">
                        <Link href={p.kind === "new_pipeline" ? `/pops/pipelines/new?proposal=${p.id}` : `/pops/pipelines/${p.pipeline?.slug}?proposal=${p.id}`}>Review target</Link>
                        <Link href={`?history=${p.id}#proposal-history`}>Proposal history</Link>
                        <details><summary>Full proposal</summary><div className="pops-pre">{p.body}</div></details>
                      </div>
                    </div>
                  ))}
                </details>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {!!shared.length && <section>
        <h2>Shared standards proposed</h2>
        {shared.map((proposal) => <details className="pops-more" key={proposal.id}>
          <summary>{proposal.title}</summary>
          <p>Affected pipelines {proposal.affectedPipelineIds.map((id) => all.find((pipeline) => pipeline.id === id)?.name ?? id).join(", ")}</p>
          {proposal.rationale && <p>{proposal.rationale}</p>}
          <div className="pops-pre">{proposal.body}</div>
          <Link href={`?history=${proposal.id}#proposal-history`}>Proposal history</Link>
          <form action={reviewProposalAction} className="pops-actions">
            <input type="hidden" name="proposalId" value={proposal.id} />
            <input type="hidden" name="proposalRevision" value={proposal.revision} />
            <input type="hidden" name="back" value="/pops/pipelines" />
            <button type="submit" name="decision" value="accept" className="pops-secondary">Mark addressed</button>
            <button type="submit" name="decision" value="reject" className="pops-secondary">Reject</button>
          </form>
        </details>)}
      </section>}
      {!!modules.length && <details className="pops-more"><summary>Shared instruction modules</summary>
        <ul>{modules.map(({ slug, title, version }) => <li key={slug}>{title} · {slug}@{version}</li>)}</ul>
      </details>}
      {!!retired.length && <details className="pops-more"><summary>Recently superseded and withdrawn proposals</summary>
        <ul>{retired.map((proposal) => <li key={proposal.id}><Link href={`?history=${proposal.id}#proposal-history`}>{proposal.title}</Link> · {proposal.status} · {proposal.reviewNote}</li>)}</ul>
      </details>}

      {audit && <details className="pops-more" id="proposal-history" open>
        <summary>Proposal history · {audit.proposal.title}</summary>
        <ol className="pops-history">
          {audit.proposal.revisions.map((revision) => {
            const snapshot = revision.snapshot as { title?: string; body?: string; rationale?: string };
            return <li key={revision.revision}><details>
              <summary>v{revision.revision} · {revision.action} · {revision.actorLabel ?? revision.author ?? "Unknown author"}</summary>
              <p>{revision.reason}</p>
              {snapshot.title && <strong>{snapshot.title}</strong>}
              {snapshot.body && <div className="pops-pre">{snapshot.body}</div>}
              {snapshot.rationale && <p>{snapshot.rationale}</p>}
            </details></li>;
          })}
        </ol>
        {!!audit.supersedes.length && <p>Replaces {audit.supersedes.map((source) => source.title).join(", ")}</p>}
      </details>}

      <ul className="pops-list" style={{ borderTop: "var(--pops-rule)" }}>
        {pipelines.map((p) => {
          return (
            <li key={p.slug}>
              <div className="pops-row">
                <Link href={`/pops/pipelines/${p.slug}`} className="pops-plain">{p.name}</Link>
                <span className="pops-meta">{p.workspace ? WORKSPACES[p.workspace].label : "Any workspace"}</span>
                {!isSystemPipeline(p.slug) ? <DeletePipelineControl id={p.id} name={p.name} /> : null}
              </div>
              <div className="pops-sub">
                {p.summary}
              </div>
            </li>
          );
        })}
      </ul>
      {archivedCount ? (
        <p className="pops-small" style={{ marginTop: 14 }}>
          {showArchived ? <Link href="/pops/pipelines">Back to active pipelines</Link> : <Link href="/pops/pipelines?archived=1">Archived ({archivedCount})</Link>}
        </p>
      ) : null}
    </>
  );
}
