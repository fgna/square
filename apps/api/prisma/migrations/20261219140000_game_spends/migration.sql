-- Coin spends by scoped application issuers (docs/GAMIFICATION.md). Additive: no existing row changes.
CREATE TABLE "GameSpendDefinition" ("code" TEXT PRIMARY KEY, "price" INTEGER NOT NULL CHECK ("price" > 0), "active" BOOLEAN NOT NULL DEFAULT true, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE "GameSpendEvent" ("id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE, "eventKey" TEXT NOT NULL, "spendCode" TEXT NOT NULL, "price" INTEGER NOT NULL CHECK ("price" > 0), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE UNIQUE INDEX "GameSpendEvent_userId_eventKey_key" ON "GameSpendEvent"("userId","eventKey");
