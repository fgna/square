-- Versioned privacy notice and who acknowledged which version (docs/PRIVACY.md). Additive: no existing row changes.
ALTER TABLE "PlatformSettings" ADD COLUMN "privacyNoticeVersion" TEXT;
CREATE TABLE "PrivacyAcknowledgement" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "version" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PrivacyAcknowledgement_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PrivacyAcknowledgement_userId_version_key" ON "PrivacyAcknowledgement"("userId", "version");
ALTER TABLE "PrivacyAcknowledgement" ADD CONSTRAINT "PrivacyAcknowledgement_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
