-- Keys of native apps, each limited to one member and one plugin (docs/PLUGINS.md, "Native app"). Additive: no existing row changes.
CREATE TABLE "AppConnection" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "pluginId" TEXT NOT NULL,
  "keyHash" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AppConnection_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AppConnection_keyHash_key" ON "AppConnection"("keyHash");
CREATE INDEX "AppConnection_userId_idx" ON "AppConnection"("userId");
ALTER TABLE "AppConnection" ADD CONSTRAINT "AppConnection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
