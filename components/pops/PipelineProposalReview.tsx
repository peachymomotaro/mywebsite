import type { PopsPipelineVersion, PopsProposal } from "@prisma/client";
import Link from "next/link";
import { approvePipelineProposalAction, preparePipelineProposalAction, reviewProposalAction } from "@/app/pops/actions";
import { instructionHunks } from "@/lib/pops/instruction-diff";
import type { getPipelineProposalPreview } from "@/lib/pops/pipeline-proposal-review";

export const approvalFormId = "approve-pipeline-proposal";

type Excerpt = ReturnType<typeof instructionHunks>[number]["before"];

function InstructionExcerpt({ lines, label, sharedContext }: {
  lines: Excerpt;
  label: string;
  sharedContext?: "leading" | "trailing";
}) {
  const groups: { kind: Excerpt[number]["kind"]; text: string[] }[] = [];
  for (const { kind, text } of lines) {
    const last = groups.at(-1);
    if (last?.kind === kind) last.text.push(text);
    else groups.push({ kind, text: [text] });
  }

  return (
    <div className="pops-review-excerpt">
      <h4>{label}</h4>
      {groups.map(({ kind, text }, i) => {
        if (kind !== "unchanged") return (
          <div key={i} className="pops-review-mark">
            <p className="pops-small pops-muted">{kind === "removed" ? "Removed" : "Added"}</p>
            <div className="pops-review-text">{text.join("\n") || "\n"}</div>
          </div>
        );
        const repeated = (sharedContext === "leading" && i === 0) || (sharedContext === "trailing" && i === groups.length - 1);
        return (
          <div key={i} className={`pops-review-text pops-review-context${repeated ? " pops-review-context-repeated" : ""}`}>
            {text.join("\n")}
          </div>
        );
      })}
    </div>
  );
}

export function PipelineProposalReview({
  slug, current, proposal, otherProposals, preview,
}: {
  slug: string;
  current: PopsPipelineVersion;
  proposal: PopsProposal;
  otherProposals: PopsProposal[];
  preview: Awaited<ReturnType<typeof getPipelineProposalPreview>>;
}) {
  const path = `/pops/pipelines/${slug}`;
  const hunks = preview ? instructionHunks(current.instructions, preview.instructions) : [];
  const rationale = proposal.rationale.trim();
  const brief = rationale.length > 320 ? rationale.slice(0, 315).replace(/\s+\S*$/, "") + "…" : rationale;

  return (
    <section className="pops-review" aria-labelledby="proposal-name">
      <h2 id="proposal-name">{proposal.title}</h2>
      {brief && <p className="pops-review-rationale">{brief}</p>}
      {preview ? (
        <>
          <h3 id="instruction-changes">Instruction changes</h3>
          <div aria-labelledby="instruction-changes">
            {hunks.map((hunk, index) => {
              const replacesText = hunk.before.some(({ kind }) => kind === "removed") && hunk.after.some(({ kind }) => kind === "added");
              const sharedStart = replacesText && hunk.before[0]?.kind === "unchanged" && hunk.after[0]?.kind === "unchanged";
              const sharedEnd = replacesText && hunk.before.at(-1)?.kind === "unchanged" && hunk.after.at(-1)?.kind === "unchanged";
              return (
                <div className="pops-review-comparison" key={index}>
                  <InstructionExcerpt lines={hunk.before} label={`Before, v${current.version}`} sharedContext={sharedEnd ? "trailing" : undefined} />
                  <InstructionExcerpt lines={hunk.after} label={`After, v${current.version + 1}`} sharedContext={sharedStart ? "leading" : undefined} />
                </div>
              );
            })}
          </div>
          <details className="pops-more">
            <summary>Read full before and after</summary>
            <div className="pops-review-comparison">
              <InstructionExcerpt lines={[{ kind: "unchanged", text: current.instructions }]} label={`Before, v${current.version}`} />
              <InstructionExcerpt lines={[{ kind: "unchanged", text: preview.instructions }]} label={`After, v${current.version + 1}`} />
            </div>
          </details>
        </>
      ) : (
        <p className="pops-small pops-muted">
          {proposal.baseVersion && proposal.baseVersion !== current.version
            ? `Proposed for v${proposal.baseVersion}. Prepare a revision against v${current.version} before approving.`
            : "Prepare a concrete instruction revision before approving."}
        </p>
      )}
      <div className="pops-actions pops-review-decisions">
        {preview && (
          <form id={approvalFormId} action={approvePipelineProposalAction.bind(null, slug, proposal.id, proposal.revision, current.version, preview.hash)}>
            <button type="submit">Approve and apply</button>
          </form>
        )}
        <Link href="/pops/pipelines">Defer</Link>
        <form action={reviewProposalAction}>
          <input type="hidden" name="proposalId" value={proposal.id} />
          <input type="hidden" name="proposalRevision" value={proposal.revision} />
          <input type="hidden" name="back" value={`${path}?review=1`} />
          <button type="submit" name="decision" value="reject" className="pops-link-button">Reject</button>
        </form>
      </div>
      <details className="pops-more" open={!preview || undefined}>
        <summary>Original proposal</summary>
        {rationale !== brief && <p>{rationale}</p>}
        <div className="pops-description">{proposal.body}</div>
      </details>
      {!preview && <PipelineProposalDraft slug={slug} proposal={proposal} version={current.version} instructions={current.instructions} />}
      {otherProposals.length > 0 && (
        <nav className="pops-review-others" aria-label="Other pending changes">
          <h3>Other pending changes</h3>
          <ul className="pops-list pops-list--plain">
            {otherProposals.map((other) => (
              <li key={other.id}><Link href={`${path}?proposal=${other.id}`}>{other.title}</Link></li>
            ))}
          </ul>
        </nav>
      )}
    </section>
  );
}

export function PipelineProposalDraft({
  slug, proposal, version, instructions, editing = false,
}: {
  slug: string;
  proposal: PopsProposal;
  version: number;
  instructions: string;
  editing?: boolean;
}) {
  return (
    <details className="pops-more">
      <summary>{editing ? "Edit proposed revision" : "Prepare instruction revision"}</summary>
      <form action={preparePipelineProposalAction.bind(null, slug, proposal.id, proposal.revision, version)}>
        <label htmlFor="proposed-instructions">Proposed instructions for v{version + 1}</label>
        <textarea id="proposed-instructions" name="instructions" defaultValue={instructions} required maxLength={32000} className="pops-review-draft" />
        <button type="submit">Save draft and review</button>
      </form>
    </details>
  );
}
