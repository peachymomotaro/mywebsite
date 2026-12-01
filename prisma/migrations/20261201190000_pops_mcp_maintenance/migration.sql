BEGIN;

ALTER TYPE "PopsProposalKind" ADD VALUE 'shared_standard';
ALTER TYPE "PopsProposalStatus" ADD VALUE 'withdrawn';

ALTER TABLE "PopsPipelineVersion"
  ADD COLUMN "moduleRefs" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN "snapshot" JSONB,
  ADD COLUMN "credentialId" TEXT,
  ADD COLUMN "actorLabel" TEXT;

ALTER TABLE "PopsPlaybookVersion"
  ADD COLUMN "credentialId" TEXT,
  ADD COLUMN "actorLabel" TEXT;

ALTER TABLE "PopsProposal"
  ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "affectedPipelineIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

CREATE TABLE "PopsProposalRevision" (
  "proposalId" TEXT NOT NULL REFERENCES "PopsProposal"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "revision" INTEGER NOT NULL,
  "action" TEXT NOT NULL,
  "snapshot" JSONB NOT NULL,
  "reason" TEXT NOT NULL,
  "author" "PopsActor",
  "credentialId" TEXT,
  "actorLabel" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("proposalId", "revision")
);

INSERT INTO "PopsProposalRevision" ("proposalId", "revision", "action", "snapshot", "reason", "createdAt")
SELECT "id", 1, 'imported',
  jsonb_build_object('title', "title", 'body', "body", 'rationale', "rationale", 'kind', "kind",
    'status', "status", 'pipelineId', "pipelineId", 'baseVersion', "baseVersion",
    'supersededById', "supersededById", 'reviewNote', "reviewNote"),
  'Existing proposal', COALESCE("reviewedAt", "createdAt")
FROM "PopsProposal";

CREATE TABLE "PopsInstructionModule" (
  "slug" TEXT PRIMARY KEY,
  "currentVersion" INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE "PopsInstructionModuleVersion" (
  "moduleSlug" TEXT NOT NULL REFERENCES "PopsInstructionModule"("slug") ON DELETE RESTRICT ON UPDATE CASCADE,
  "version" INTEGER NOT NULL,
  "title" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "changeNote" TEXT NOT NULL,
  "author" "PopsActor" NOT NULL,
  "credentialId" TEXT,
  "actorLabel" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("moduleSlug", "version")
);

-- Task deletion still cascades through its legacy proposals and their audit rows.
CREATE TRIGGER "PopsProposalRevision_immutable" BEFORE UPDATE ON "PopsProposalRevision"
FOR EACH ROW EXECUTE FUNCTION pops_reject_mutation();
CREATE TRIGGER "PopsInstructionModuleVersion_immutable" BEFORE UPDATE OR DELETE ON "PopsInstructionModuleVersion"
FOR EACH ROW EXECUTE FUNCTION pops_reject_mutation();

COMMIT;
