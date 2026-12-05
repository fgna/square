-- Verified public registration (#152). Off by default: existing instances keep their sign-up behaviour.
ALTER TABLE "PlatformSettings" ADD COLUMN "requireEmailVerification" BOOLEAN NOT NULL DEFAULT false;
