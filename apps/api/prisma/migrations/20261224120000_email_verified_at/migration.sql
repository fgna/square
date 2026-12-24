-- When control of the address was shown. Additive: existing accounts stay null (unknown).
ALTER TABLE "User" ADD COLUMN "emailVerifiedAt" TIMESTAMP(3);
