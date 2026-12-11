-- #113 managed child profiles. Additive: existing rows keep their email and become MEMBER.
CREATE TYPE "AccountType" AS ENUM ('MEMBER', 'MANAGED_PROFILE');

-- Profiles have no email address. The unique index still applies to non-null values.
ALTER TABLE "User" ALTER COLUMN "email" DROP NOT NULL;
ALTER TABLE "User" ADD COLUMN "accountType" "AccountType" NOT NULL DEFAULT 'MEMBER';
ALTER TABLE "User" ADD COLUMN "guardianId" TEXT;
-- Entering family mode ends adult access tokens still held by other tabs.
ALTER TABLE "User" ADD COLUMN "accessTokensNotBefore" TIMESTAMP(3);
ALTER TABLE "User" ADD CONSTRAINT "User_guardianId_fkey" FOREIGN KEY ("guardianId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "User_guardianId_idx" ON "User"("guardianId");
-- A profile always has a guardian and never an email; a member never has a guardian.
ALTER TABLE "User" ADD CONSTRAINT "User_accountType_shape" CHECK (
  ("accountType" = 'MEMBER' AND "guardianId" IS NULL AND "email" IS NOT NULL) OR
  ("accountType" = 'MANAGED_PROFILE' AND "guardianId" IS NOT NULL AND "email" IS NULL AND "passwordHash" IS NULL)
);

CREATE TABLE "ProfileDevice" (
    "id" TEXT NOT NULL,
    "guardianId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "activeId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    CONSTRAINT "ProfileDevice_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ProfileDevice_tokenHash_key" ON "ProfileDevice"("tokenHash");
CREATE INDEX "ProfileDevice_guardianId_idx" ON "ProfileDevice"("guardianId");
ALTER TABLE "ProfileDevice" ADD CONSTRAINT "ProfileDevice_guardianId_fkey" FOREIGN KEY ("guardianId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
