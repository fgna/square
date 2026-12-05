-- Password recovery (#88): access tokens issued before the last password change are rejected.
-- Additive and nullable: existing users and their signed-in sessions are unaffected until they change a password.
ALTER TABLE "User" ADD COLUMN "passwordChangedAt" TIMESTAMP(3);
