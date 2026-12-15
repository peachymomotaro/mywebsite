CREATE TABLE "PopsPasskey" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "publicKey" TEXT NOT NULL,
  "counter" BIGINT NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastUsedAt" TIMESTAMP(3)
);
CREATE TABLE "PopsPasskeyChallenge" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "kind" TEXT NOT NULL,
  "sessionId" TEXT,
  "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "PopsPasskeyChallenge_expiresAt_idx" ON "PopsPasskeyChallenge" ("expiresAt");
