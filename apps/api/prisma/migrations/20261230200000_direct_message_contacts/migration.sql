-- Additive: old conversations are not implicitly approved.
CREATE TABLE "DirectMessageContact" (
  "firstUserId" TEXT NOT NULL,
  "secondUserId" TEXT NOT NULL,
  "approved" BOOLEAN NOT NULL DEFAULT false,
  "blocked" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "DirectMessageContact_pkey" PRIMARY KEY ("firstUserId", "secondUserId"),
  CONSTRAINT "DirectMessageContact_distinct_users" CHECK ("firstUserId" <> "secondUserId"),
  CONSTRAINT "DirectMessageContact_firstUserId_fkey" FOREIGN KEY ("firstUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "DirectMessageContact_secondUserId_fkey" FOREIGN KEY ("secondUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "DirectMessageContact_secondUserId_idx" ON "DirectMessageContact"("secondUserId");
