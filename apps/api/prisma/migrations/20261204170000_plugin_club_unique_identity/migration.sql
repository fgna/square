-- No two members of a club share both nickname and animal: children see each other only by these.
CREATE UNIQUE INDEX "PluginClubMember_clubId_nickname_animal_key" ON "PluginClubMember"("clubId", "nickname", "animal");
