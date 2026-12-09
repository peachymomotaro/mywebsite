import { z } from "zod";
import { getPopsDb } from "@/lib/pops/db";
import { dbDay, ownerDay } from "@/lib/pops/task-dates";
import { claimWork, githubPullRequest, releaseAutomaticWork, submitWork, type WorkActor } from "@/lib/pops/lifecycle";
import { normalise, type WorkOutcome } from "@/lib/pops/lifecycle-schema";
import { PopsConflictError, PopsNotFoundError } from "@/lib/pops/errors";

const worker: WorkActor = { kind: "worker", id: "github-pr-merge" };
const MAX_ATTEMPTS = 3;
const BATCH = 3;
const mergedQuestion = "The linked pull request has merged. Is this task finished?";
const checkSchema = z.object({ merged: z.boolean() });

async function checkPullRequest(url: string) {
  const pull = githubPullRequest(url);
  const headers = new Headers({ Accept: "application/vnd.github+json" });
  if (process.env.POPS_GITHUB_READ_TOKEN) headers.set("Authorization", `Bearer ${process.env.POPS_GITHUB_READ_TOKEN}`);
  const result = await fetch(`https://api.github.com/repos/${pull.owner}/${pull.repo}/pulls/${pull.number}`, {
    headers, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(3500),
  });
  if (!result.ok) throw new Error("GitHub could not confirm the pull request.");
  return checkSchema.parse(await result.json()).merged;
}

export async function runAutomaticWork(check = checkPullRequest, now = new Date()) {
  const db = getPopsDb();
  if (!(await db.popsPreferences.findUnique({ where: { id: 1 } }))?.autoGitHub) return { checked: 0, advanced: 0 };
  const candidates = await db.popsTask.findMany({
    where: {
      turn: "agent", autoPrUrl: { not: null }, deletedAt: null,
      OR: [{ startDate: null }, { startDate: { lte: dbDay(ownerDay(now)) } }],
      AND: [
        { OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }] },
        { OR: [{ retryAfter: null }, { retryAfter: { lte: now } }] },
      ],
    },
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }], take: BATCH,
    select: { id: true, revision: true, autoPrUrl: true, autoAttempts: true, leaseKey: true },
  });
  let advanced = 0;
  for (const candidate of candidates) {
    try {
      if (candidate.autoAttempts >= MAX_ATTEMPTS && candidate.leaseKey) {
        await releaseAutomaticWork(candidate.id, candidate.revision, candidate.leaseKey, true, now);
        advanced++;
        continue;
      }
      const claim = await claimWork(candidate.id, candidate.revision, worker, now);
      const prUrl = candidate.autoPrUrl!;
      const merged = await check(prUrl).catch(() => false);
      if (merged) {
        const previousAnswer = (claim.task.answers as { question: string }[]).some(({ question }) =>
          normalise(question) === normalise(mergedQuestion));
        const outcome: WorkOutcome = previousAnswer
          ? { action: "continue", nextAction: "Apply the owner’s previous answer to the verified merge." }
          : { action: "ask", question: {
            text: mergedQuestion, context: "", allowText: true,
            options: [
              { label: "Yes, delete the task", consequence: { action: "delete" } },
              { label: "Review remaining work", consequence: { action: "continue", nextAction: "Check the completion condition against the merged pull request and identify the remaining work." } },
            ],
          } };
        if (outcome.action === "continue" && normalise(outcome.nextAction) === normalise(claim.task.nextAction ?? "")) {
          await releaseAutomaticWork(candidate.id, claim.task.revision, claim.leaseKey, true, now);
        } else {
          await submitWork(candidate.id, {
            key: claim.leaseKey, leaseKey: claim.leaseKey, revision: claim.task.revision, outcome,
            evidence: [{ title: "Merged pull request", url: prUrl }],
          }, worker);
        }
        advanced++;
      } else {
        const escalate = claim.attempt >= MAX_ATTEMPTS;
        await releaseAutomaticWork(candidate.id, claim.task.revision, claim.leaseKey, escalate, now);
        if (escalate) advanced++;
      }
    } catch (error) {
      if (!(error instanceof PopsConflictError || error instanceof PopsNotFoundError)) throw error;
    }
  }
  return { checked: candidates.length, advanced };
}
