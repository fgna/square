-- The admin's words for the next weekly digest; cleared after that digest is sent.
ALTER TABLE "PlatformSettings" ADD COLUMN "weeklyDigestNote" TEXT NOT NULL DEFAULT '';
