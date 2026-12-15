import type { PopsPipelineVersion, PopsProposal } from "@prisma/client";
import { getPopsDb } from "@/lib/pops/db";
import { hashContent } from "@/lib/pops/hash";
import type { WorkTx } from "@/lib/pops/lifecycle";

import { PopsConflictError } from "@/lib/pops/errors";
import { pipelineDraftSchema } from "@/lib/pops/validation";

export function comparablePipelineText(text: string) {
  return text.replace(/\r\n/g, "\n").trim();
}

export function prepareInstructionDraft(current: string, proposed: string, baseVersion: number) {
  const normalized = comparablePipelineText(proposed);
  if (normalized === comparablePipelineText(current)) {
    throw new PopsConflictError("Nothing changed. Edit the proposed instructions first.");
  }
  const instructions = current.includes("\r\n") ? normalized.replaceAll("\n", "\r\n") : normalized;
  const result = pipelineDraftSchema.safeParse({ baseVersion, instructions });
  if (!result.success) throw new PopsConflictError("Enter instructions of up to 32,000 characters.");
  return result.data;
}

export function readInstructionDraft(snapshot: unknown) {
  return pipelineDraftSchema.safeParse((snapshot as { instructionDraft?: unknown } | undefined)?.instructionDraft).data;
}

// The owner-approved recovery edits are tied to the original proposal and the
// read-only versions checked in the task. Any other head requires a new draft.
const recoveryEdits = [
  {
    slug: "anki-triage", proposal: "94b41e4cf92025fdf3c9fa3429fff2b34c309d33b1168815962cec264be2c70b", version: 5,
    head: "b5845fe93b3680f10fe19511c08e7350dad5488aa2fe753e6f5d8429182fa3a4",
    before: "- Rewrites edit the original note in place: keep replace_note_id on rewrites; omit it on new extension, bridge or depth cards.",
    after: [
      "- Ordinary rewrites edit the original note in place: keep replace_note_id on rewrites; omit it on new extension, bridge or depth cards.",
      "- Purple flag means extend the knowledge around the card. Leave the original card and note untouched. Create separate extension, bridge or depth cards as new notes and omit replace_note_id from each. Flag any factual error in the original separately for review.",
    ],
  },
  {
    slug: "source-validation", proposal: "82d4f07eefc772a163dcb248cb564845867c54adcc70cb80d00c550570722551", version: 2,
    head: "c8933e833668c8e23a4a15244ba129f89a106c397106cb788c3b498cb0d1739d",
    before: "## Bounded first pass",
    after: [
      "## Substack public RSS",
      "",
      "Reuse the standing Substack permissions assessment in the canonical source selection policy for ordinary public publication feeds, including verified Substack-hosted custom domains. Record the reference and exact feed URL. Skip repeat platform-wide permissions research and continue technical validation on the Mac-only RSS route. Prefer RSS-only probes without linked-page extraction.",
      "",
      "Reopen permissions for an explicit publisher or route restriction, an opt-out, changed applicable terms, a redirect outside the assessed route, or a change in intended use. Surface conflicts with recorded restrictions. Keep permission for feed indexing and inference distinct from permission for linked-page collection or model training.",
      "",
      "## Bounded first pass",
    ],
  },
];

export async function getPipelineProposalPreview(
  slug: string,
  current: Pick<PopsPipelineVersion, "version" | "instructions">,
  proposal: Pick<PopsProposal, "id" | "revision" | "status">,
  db: Pick<WorkTx, "popsProposalRevision"> = getPopsDb(),
) {
  if (proposal.status !== "pending") return null;
  const revision = await db.popsProposalRevision.findUnique({
    where: { proposalId_revision: { proposalId: proposal.id, revision: proposal.revision } },
    select: { snapshot: true },
  });
  let draft = readInstructionDraft(revision?.snapshot);
  if (!draft && proposal.revision === 1) {
    const proposalHash = hashContent(proposal.id);
    const recovery = recoveryEdits.find((edit) => edit.slug === slug && edit.proposal === proposalHash && edit.version === current.version);
    if (recovery && hashContent(current.instructions) === recovery.head && current.instructions.split(recovery.before).length === 2) {
      const newline = current.instructions.includes("\r\n") ? "\r\n" : "\n";
      draft = pipelineDraftSchema.safeParse({
        baseVersion: current.version,
        instructions: current.instructions.replace(recovery.before, () => recovery.after.join(newline)),
      }).data;
    }
  }
  if (!draft || draft.baseVersion !== current.version ||
      comparablePipelineText(draft.instructions) === comparablePipelineText(current.instructions)) return null;
  return { ...draft, hash: hashContent([slug, proposal.id, proposal.revision, current.version, draft.instructions]) };
}
