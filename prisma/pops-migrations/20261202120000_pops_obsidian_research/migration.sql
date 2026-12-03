-- CreateEnum
CREATE TYPE "PopsDraftRelationship" AS ENUM ('draft', 'research', 'quote');

-- CreateEnum
CREATE TYPE "PopsDraftResponseKind" AS ENUM ('suggested', 'answered');

-- CreateTable
CREATE TABLE "PopsDraftReference" (
    "id" TEXT NOT NULL,
    "ideaId" TEXT NOT NULL,
    "vaultId" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "relationship" "PopsDraftRelationship" NOT NULL,
    "keepQuestionText" BOOLEAN NOT NULL DEFAULT false,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "sha256" TEXT,
    "inspectedAt" TIMESTAMP(3),

    CONSTRAINT "PopsDraftReference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PopsDraftQuestion" (
    "id" TEXT NOT NULL,
    "referenceId" TEXT NOT NULL,
    "anchor" TEXT NOT NULL,
    "text" TEXT,
    "lineStart" INTEGER NOT NULL,
    "lineEnd" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "dismissed" BOOLEAN NOT NULL DEFAULT false,
    "revision" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PopsDraftQuestion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PopsDraftResponse" (
    "id" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "kind" "PopsDraftResponseKind" NOT NULL,
    "summary" TEXT NOT NULL,
    "argument" TEXT NOT NULL,
    "suggestion" TEXT NOT NULL,
    "sources" JSONB NOT NULL,
    "authorId" TEXT NOT NULL,
    "authorName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PopsDraftResponse_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PopsDraftReference_ideaId_vaultId_path_key" ON "PopsDraftReference"("ideaId", "vaultId", "path");

-- CreateIndex
CREATE UNIQUE INDEX "PopsDraftQuestion_referenceId_anchor_key" ON "PopsDraftQuestion"("referenceId", "anchor");

-- CreateIndex
CREATE UNIQUE INDEX "PopsDraftResponse_questionId_revision_key" ON "PopsDraftResponse"("questionId", "revision");

-- AddForeignKey
ALTER TABLE "PopsDraftReference" ADD CONSTRAINT "PopsDraftReference_ideaId_fkey" FOREIGN KEY ("ideaId") REFERENCES "PopsIdea"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PopsDraftQuestion" ADD CONSTRAINT "PopsDraftQuestion_referenceId_fkey" FOREIGN KEY ("referenceId") REFERENCES "PopsDraftReference"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PopsDraftResponse" ADD CONSTRAINT "PopsDraftResponse_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "PopsDraftQuestion"("id") ON DELETE CASCADE ON UPDATE CASCADE;
