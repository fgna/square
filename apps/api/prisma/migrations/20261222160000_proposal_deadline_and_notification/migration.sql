-- Event proposals: optional voting deadline, members are told about new ones. Additive only.
ALTER TYPE "NotificationType" ADD VALUE 'EVENT_PROPOSAL';

ALTER TABLE "EventProposal" ADD COLUMN "votingEndsAt" TIMESTAMP(3);
ALTER TABLE "EventProposal" ADD COLUMN "announcedAt" TIMESTAMP(3);

-- Existing proposals count as announced, so the update does not send old ones.
UPDATE "EventProposal" SET "announcedAt" = "createdAt";
