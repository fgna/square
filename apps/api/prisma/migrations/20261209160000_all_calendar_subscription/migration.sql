CREATE TABLE "AllCalendarSubscription" (
    "userId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    CONSTRAINT "AllCalendarSubscription_pkey" PRIMARY KEY ("userId")
);
CREATE UNIQUE INDEX "AllCalendarSubscription_token_key" ON "AllCalendarSubscription"("token");
ALTER TABLE "AllCalendarSubscription" ADD CONSTRAINT "AllCalendarSubscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
