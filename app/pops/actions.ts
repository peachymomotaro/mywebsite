"use server";

import type { PopsWorkspace } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createAgentCredential, revokeAgentCredential } from "@/lib/pops/agent-auth";
import { isWorkspace } from "@/lib/pops/constants";
import { approvePipelineProposal, createPipeline, deletePipeline, preparePipelineProposal, reviewProposal, restorePipelineVersion, savePipelineVersion, savePlaybookVersion, setPipelineArchived } from "@/lib/pops/library";
import { moduleRefsSchema } from "@/lib/pops/maintenance-schema";
import { requireOwner } from "@/lib/pops/session";
import { formatZodError } from "@/lib/pops/validation";
import { ZodError } from "zod";

const str = (formData: FormData, key: string) => String(formData.get(key) ?? "").trim();
function withError(path: string, error: unknown): never {
  const message =
    error instanceof ZodError
      ? formatZodError(error).map((i) => `${i.path || "input"}: ${i.message}`).join("; ")
      : error instanceof Error
        ? error.message
        : "Something went wrong.";
  redirect(`${path}${path.includes("?") ? "&" : "?"}error=${encodeURIComponent(message.slice(0, 300))}`);
}

function refresh(...paths: string[]) {
  revalidatePath("/pops", "layout");
  for (const path of paths) revalidatePath(path);
}

// --- Pipelines and playbook ------------------------------------------------------

function workspaceOrNull(value: string): PopsWorkspace | null {
  return isWorkspace(value) ? value : null;
}

function formModules(form: FormData) {
  if (!form.has("modules")) return undefined;
  return moduleRefsSchema.parse(str(form, "modules").split(/[,\s]+/).filter(Boolean).map((value) => {
    const [slug, version, extra] = value.split("@");
    return { slug, version: extra ? 0 : Number(version) };
  }));
}

export async function savePipelineAction(formData: FormData) {
  await requireOwner();
  const slug = str(formData, "slug");
  const path = `/pops/pipelines/${slug}`;
  try {
    await savePipelineVersion(slug, {
      name: str(formData, "name"),
      summary: str(formData, "summary"),
      workspace: workspaceOrNull(str(formData, "workspace")),
      instructions: String(formData.get("instructions") ?? ""),
      expectedEvidence: String(formData.get("expectedEvidence") ?? ""),
      modules: formModules(formData),
      changeNote: str(formData, "changeNote"),
      baseVersion: Number(str(formData, "baseVersion")),
    });
  } catch (error) {
    withError(`${path}?edit=1`, error);
  }
  refresh(path, "/pops/pipelines");
  redirect(path);
}

export async function preparePipelineProposalAction(slug: string, proposalId: string, revision: number, baseVersion: number, formData: FormData) {
  await requireOwner();
  const back = `/pops/pipelines/${encodeURIComponent(slug)}?proposal=${encodeURIComponent(proposalId)}`;
  try {
    await preparePipelineProposal(slug, { proposalId, revision, baseVersion, instructions: String(formData.get("instructions") ?? "") });
  } catch (error) {
    withError(back, error);
  }
  refresh(`/pops/pipelines/${slug}`);
  redirect(back);
}

export async function approvePipelineProposalAction(
  slug: string, proposalId: string, revision: number, baseVersion: number, previewHash: string, formData: FormData,
) {
  await requireOwner();
  const path = `/pops/pipelines/${encodeURIComponent(slug)}`;
  let version: number;
  try {
    const supersedes = Object.fromEntries(formData.getAll("supersedes").map((entry) => {
      const [id, revision] = String(entry).split(":");
      return [id, Number(revision)] as const;
    }));
    ({ version } = await approvePipelineProposal(slug, { proposalId, revision, baseVersion, previewHash, supersedes }));
  } catch (error) {
    withError(`${path}?proposal=${encodeURIComponent(proposalId)}`, error);
  }
  refresh(path, "/pops/pipelines");
  redirect(`${path}?review=1&applied=${version}`);
}

export async function createPipelineAction(formData: FormData) {
  await requireOwner();
  const slug = str(formData, "slug").toLowerCase();
  try {
    await createPipeline({
      slug,
      name: str(formData, "name"),
      summary: str(formData, "summary"),
      workspace: workspaceOrNull(str(formData, "workspace")),
      instructions: String(formData.get("instructions") ?? ""),
      expectedEvidence: String(formData.get("expectedEvidence") ?? ""),
      modules: formModules(formData),
      changeNote: str(formData, "changeNote"),
      proposalId: str(formData, "proposalId") || undefined,
      proposalRevision: str(formData, "proposalRevision") ? Number(str(formData, "proposalRevision")) : undefined,
    });
  } catch (error) {
    const proposalId = str(formData, "proposalId");
    withError(`/pops/pipelines/new${proposalId ? `?proposal=${proposalId}` : ""}`, error);
  }
  refresh("/pops/pipelines");
  redirect(`/pops/pipelines/${slug}`);
}

export async function archivePipelineAction(formData: FormData) {
  await requireOwner();
  const slug = str(formData, "slug");
  try {
    await setPipelineArchived(slug, str(formData, "archived") === "true", {
      baseVersion: Number(str(formData, "baseVersion")),
      reason: str(formData, "reason") || undefined,
      replacement: str(formData, "replacement") || undefined,
    });
  } catch (error) {
    withError(`/pops/pipelines/${slug}`, error);
  }
  refresh("/pops/pipelines", `/pops/pipelines/${slug}`);
  redirect(`/pops/pipelines/${slug}`);
}

export async function restorePipelineAction(formData: FormData) {
  await requireOwner();
  const slug = str(formData, "slug");
  const path = `/pops/pipelines/${slug}`;
  try {
    await restorePipelineVersion(slug, Number(str(formData, "baseVersion")), Number(str(formData, "restoreVersion")), str(formData, "reason"));
  } catch (error) {
    withError(path, error);
  }
  refresh(path);
  redirect(path);
}

export type DeletePipelineState = { status: "idle" | "error"; message: string };

/** Owner-only server mutation; agents are deliberately not granted deletion. */
export async function deletePipelineAction(_previous: DeletePipelineState, formData: FormData): Promise<DeletePipelineState> {
  await requireOwner();
  try {
    await deletePipeline(str(formData, "id"));
  } catch (error) {
    return { status: "error", message: error instanceof Error ? error.message : "Could not delete pipeline." };
  }
  refresh("/pops/pipelines", "/pops");
  redirect("/pops/pipelines?deleted=1");
}

export async function savePlaybookAction(formData: FormData) {
  await requireOwner();
  try {
    await savePlaybookVersion({
      content: String(formData.get("content") ?? ""),
      restoreVersion: str(formData, "restoreVersion") ? Number(str(formData, "restoreVersion")) : undefined,
      changeNote: str(formData, "changeNote"),
      baseVersion: Number(str(formData, "baseVersion")),
      proposalId: str(formData, "proposalId") || undefined,
      proposalRevision: str(formData, "proposalRevision") ? Number(str(formData, "proposalRevision")) : undefined,
    });
  } catch (error) {
    withError("/pops/playbook?edit=1", error);
  }
  refresh("/pops/playbook");
  redirect("/pops/playbook");
}

export async function reviewProposalAction(formData: FormData) {
  await requireOwner();
  const decision = str(formData, "decision");
  const back = str(formData, "back") || "/pops/playbook";
  try {
    await reviewProposal(
      str(formData, "proposalId"),
      decision === "accept" ? "accepted" : "rejected",
      str(formData, "reviewNote") || (decision === "accept" ? "Noted" : "Rejected"),
      new Date(), str(formData, "proposalRevision") ? Number(str(formData, "proposalRevision")) : undefined,
    );
  } catch (error) {
    withError(back, error);
  }
  refresh(back);
  redirect(back);
}

// --- Agent credentials -------------------------------------------------------------

export type CredentialState = { token: string | null; error: string | null };

export async function createCredentialAction(_previous: CredentialState, formData: FormData): Promise<CredentialState> {
  await requireOwner();
  try {
    const { token } = await createAgentCredential(str(formData, "name"), formData.getAll("scopes").map(String));
    revalidatePath("/pops/connect");
    return { token, error: null };
  } catch (error) {
    return { token: null, error: error instanceof Error ? error.message : "Could not create the credential." };
  }
}

export async function revokeCredentialAction(formData: FormData) {
  await requireOwner();
  await revokeAgentCredential(str(formData, "id"));
  refresh("/pops/connect");
  redirect("/pops/connect");
}
