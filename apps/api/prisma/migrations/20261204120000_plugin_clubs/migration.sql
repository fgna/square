-- Child-safe plugin clubs: code + creator approval, nicknames only, shared immutable records.
-- Deleting an account deletes its memberships and requests; its records stay with the club, unattributed.
CREATE TABLE "PluginClub" (
    "id" TEXT NOT NULL,
    "pluginId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PluginClub_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PluginClub_code_key" ON "PluginClub"("code");
CREATE INDEX "PluginClub_pluginId_idx" ON "PluginClub"("pluginId");

CREATE TABLE "PluginClubMember" (
    "id" TEXT NOT NULL,
    "clubId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "nickname" TEXT NOT NULL,
    "animal" TEXT NOT NULL,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PluginClubMember_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PluginClubMember_clubId_userId_key" ON "PluginClubMember"("clubId", "userId");
CREATE INDEX "PluginClubMember_userId_idx" ON "PluginClubMember"("userId");
ALTER TABLE "PluginClubMember" ADD CONSTRAINT "PluginClubMember_clubId_fkey"
    FOREIGN KEY ("clubId") REFERENCES "PluginClub"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PluginClubMember" ADD CONSTRAINT "PluginClubMember_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "PluginClubRequest" (
    "id" TEXT NOT NULL,
    "clubId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "nickname" TEXT NOT NULL,
    "animal" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PluginClubRequest_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PluginClubRequest_clubId_userId_key" ON "PluginClubRequest"("clubId", "userId");
CREATE INDEX "PluginClubRequest_userId_idx" ON "PluginClubRequest"("userId");
ALTER TABLE "PluginClubRequest" ADD CONSTRAINT "PluginClubRequest_clubId_fkey"
    FOREIGN KEY ("clubId") REFERENCES "PluginClub"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PluginClubRequest" ADD CONSTRAINT "PluginClubRequest_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "PluginClubRecord" (
    "id" TEXT NOT NULL,
    "clubId" TEXT NOT NULL,
    "authorId" TEXT,
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PluginClubRecord_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PluginClubRecord_clubId_key_key" ON "PluginClubRecord"("clubId", "key");
CREATE INDEX "PluginClubRecord_clubId_kind_createdAt_idx" ON "PluginClubRecord"("clubId", "kind", "createdAt");
CREATE INDEX "PluginClubRecord_authorId_idx" ON "PluginClubRecord"("authorId");
ALTER TABLE "PluginClubRecord" ADD CONSTRAINT "PluginClubRecord_clubId_fkey"
    FOREIGN KEY ("clubId") REFERENCES "PluginClub"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PluginClubRecord" ADD CONSTRAINT "PluginClubRecord_authorId_fkey"
    FOREIGN KEY ("authorId") REFERENCES "PluginClubMember"("id") ON DELETE SET NULL ON UPDATE CASCADE;
