import { FOUNDATION_EDIT_NOTICE, FOUNDATIONAL_BOUNDARIES } from "@/lib/pops/constants";
import { getPopsDb } from "@/lib/pops/db";
import { resolveModules } from "@/lib/pops/instruction-modules";
import type { PopsPipelineVersion, PopsPlaybookVersion } from "@prisma/client";

export function effectivePlaybook(content: string) {
  return content.replaceAll("Do not edit the shared playbook or pipeline templates directly. Submit a proposal.", "").trim();
}

export async function assembleInstructions(
  playbook: Pick<PopsPlaybookVersion, "version" | "content">,
  pipeline?: { name: string; selected: PopsPipelineVersion },
  boundaries: readonly string[] = [],
) {
  const modules = pipeline ? await resolveModules(getPopsDb(), pipeline.selected.moduleRefs) : [];
  const bullets = [...FOUNDATIONAL_BOUNDARIES, ...boundaries].map((line) => `- ${line}`).join("\n");
  const content = [
    `## Permission boundaries\n\n${bullets}`,
    `## Playbook v${playbook.version}\n\n${effectivePlaybook(playbook.content)}`,
    ...modules.map((module) => `## Shared standard: ${module.title} (${module.moduleSlug} v${module.version})\n\n${module.content}`),
    ...(pipeline ? [
      `## ${pipeline.name} v${pipeline.selected.version}\n\n${pipeline.selected.instructions}` +
      (pipeline.selected.expectedEvidence ? `\n\nExpected evidence: ${pipeline.selected.expectedEvidence}` : ""),
    ] : []),
  ].join("\n\n");
  return {
    text: `${content}\n\nFor conflicting instructions, apply the permission boundaries first, then shared standards, then the playbook and pipeline. Task decisions guide the work within these limits. ${FOUNDATION_EDIT_NOTICE}`,
    playbookVersion: playbook.version,
    pipelineVersion: pipeline?.selected.version ?? null,
    modules: modules.map(({ moduleSlug: slug, version, title }) => ({ slug, version, title })),
  };
}
