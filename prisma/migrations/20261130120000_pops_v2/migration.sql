BEGIN;

ALTER TABLE "PopsOAuthToken" ADD COLUMN "scopes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

CREATE TYPE "PopsTurn" AS ENUM ('agent', 'human');
CREATE TYPE "PopsIdeaSource" AS ENUM ('owner', 'agent');

CREATE TABLE "PopsProject" (
  "id" TEXT PRIMARY KEY,
  "workspace" "PopsWorkspace" NOT NULL,
  "name" TEXT NOT NULL,
  "nameKey" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "repositories" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[]
);
CREATE UNIQUE INDEX "PopsProject_workspace_nameKey_key" ON "PopsProject"("workspace", "nameKey");

CREATE TABLE "PopsIdea" (
  "id" TEXT PRIMARY KEY,
  "title" TEXT NOT NULL,
  "titleKey" TEXT NOT NULL,
  "notes" TEXT NOT NULL DEFAULT '',
  "source" "PopsIdeaSource" NOT NULL,
  "projectId" TEXT REFERENCES "PopsProject"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "PopsIdea_source_titleKey_key" ON "PopsIdea"("source", "titleKey");
CREATE INDEX "PopsIdea_projectId_idx" ON "PopsIdea"("projectId");

CREATE TABLE "PopsPreferences" (
  "id" INTEGER PRIMARY KEY CHECK ("id" = 1),
  "agentIdeas" BOOLEAN NOT NULL DEFAULT false,
  "autoGitHub" BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE "PopsMutationReceipt" (
  "key" TEXT PRIMARY KEY,
  "digest" TEXT NOT NULL,
  "result" JSONB NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "PopsMutationReceipt_expiresAt_idx" ON "PopsMutationReceipt"("expiresAt");

ALTER TABLE "PopsTask"
  ADD COLUMN "turn" "PopsTurn",
  ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "objectiveKey" TEXT,
  ADD COLUMN "completionCondition" TEXT,
  ADD COLUMN "nextAction" TEXT,
  ADD COLUMN "question" JSONB,
  ADD COLUMN "answers" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN "evidence" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN "deliverables" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN "summary" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "projectId" TEXT REFERENCES "PopsProject"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD COLUMN "autoPrUrl" TEXT,
  ADD COLUMN "leaseKey" TEXT,
  ADD COLUMN "leaseUntil" TIMESTAMP(3),
  ADD COLUMN "autoAttempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "retryAfter" TIMESTAMP(3),
  ADD CONSTRAINT "PopsTask_turn_action_check" CHECK (
    ("turn" IS NULL AND "nextAction" IS NULL AND "question" IS NULL)
    OR ("turn" IS NOT NULL AND NULLIF(btrim("completionCondition"), '') IS NOT NULL AND "objectiveKey" IS NOT NULL AND (
      ("turn" = 'agent' AND "question" IS NULL AND NULLIF(btrim("nextAction"), '') IS NOT NULL)
      OR ("turn" = 'human' AND "nextAction" IS NULL AND jsonb_typeof("question") IS NOT DISTINCT FROM 'object'
          AND NULLIF(btrim("question"->>'text'), '') IS NOT NULL)
    ))
  );
CREATE INDEX "PopsTask_turn_projectId_idx" ON "PopsTask"("turn", "projectId");
CREATE INDEX "PopsTask_turn_retryAfter_idx" ON "PopsTask"("turn", "retryAfter");

-- Existing records are preserved until an owner-initiated reconciliation.
-- Task-owned records must follow a physical delete. Reusable version triggers stay in place.
DROP TRIGGER "PopsHistoryEntry_append_only" ON "PopsHistoryEntry";
DROP TRIGGER "PopsAgentRun_append_only" ON "PopsAgentRun";
ALTER TABLE "PopsProposal" DROP CONSTRAINT "PopsProposal_taskId_fkey";
ALTER TABLE "PopsProposal" ADD CONSTRAINT "PopsProposal_taskId_fkey"
  FOREIGN KEY ("taskId") REFERENCES "PopsTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
