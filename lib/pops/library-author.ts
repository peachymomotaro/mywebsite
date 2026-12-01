import type { PopsActor } from "@prisma/client";
import type { AgentPrincipal } from "@/lib/pops/agent-auth";

export type LibraryAuthor = { author: PopsActor; credentialId?: string; actorLabel?: string };
export const ownerAuthor: LibraryAuthor = { author: "human", actorLabel: "Owner" };

export function agentAuthor(principal: AgentPrincipal): LibraryAuthor {
  return { author: "agent", credentialId: principal.id, actorLabel: principal.name };
}
