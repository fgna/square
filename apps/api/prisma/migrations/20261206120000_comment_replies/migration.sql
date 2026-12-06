-- Replies to comments (one level): a comment may point at another comment on the same post.
-- Additive and nullable: existing comments stay top-level comments. If the answered comment is
-- deleted (e.g. with its writer's account), its replies stay and become top-level comments.
ALTER TABLE "Comment" ADD COLUMN "parentId" TEXT;

CREATE INDEX "Comment_parentId_idx" ON "Comment"("parentId");

ALTER TABLE "Comment" ADD CONSTRAINT "Comment_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Comment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
