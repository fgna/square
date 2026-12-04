# Clubs in installed plugins

`ctx.data.clubs` lets a plugin's children work towards something together (for
example a shared castle) without any of the risks of a social network. It is
deliberately small:

- **Joining.** A club has a code of 8 characters (no `0`, `O`, `1`, `I`, `L`;
  spaces, hyphens and lower case are accepted when typing). A child asks to join
  with the code; the club's creator approves or declines. A request alone shows
  nothing of the club. There is no search and no list of clubs.
- **Who decides.** The creator is the longest-standing member. Only the creator
  sees the code and the open requests, approves, declines, removes members and
  makes a new code (the old one stops working). Anyone may leave. When the
  creator leaves or their account is deleted, the next longest-standing member
  takes over; when the last member leaves, the club and its records are deleted.
- **Names.** Members appear only with a club nickname (1–20 letters, digits,
  spaces or hyphens) and an animal id from the plugin's own set. No account id,
  name, e-mail address or avatar ever leaves the Core; member ids are
  club-scoped.
- **No messages.** There is no free text besides the club name and the
  nicknames, both short and plain. A plugin offers fixed choices instead.
- **Limits.** At most 8 members per club, 3 clubs and 3 open requests per child
  and plugin. The limits hold under concurrent approvals and joins.
- **Shared records.** Members write immutable records (`kind`, `key`, plain JSON
  up to 2 KB): a contribution, a vote, a decision. The first record with a key
  wins: a retry, or a second member closing the same vote, gets the existing
  record with `created: false`, so a vote's result with a random tie-break is
  decided exactly once. Records stay with the club when their author leaves or
  is removed, without an author.
- **Isolation.** Each plugin sees only its own clubs. A club the child does not
  belong to, or one of another plugin, is reported as 404, exactly like an
  unknown one.

Pass the acting member from `@CurrentUser('id')`; never read a member or
account id from a request body. The plugin is responsible for what the records
mean: for instance it must take a child's contribution from that child's own,
separately kept progress, and must keep the club out of anything that measures
learning.

Account deletion removes the child's memberships and requests. A restricted
instance must include `clubs` in `SQUARE_CAPABILITIES` (see
[CAPABILITIES.md](CAPABILITIES.md)).

The behaviour is checked on PostgreSQL with synthetic learners:

```sh
PLUGIN_CLUBS_DISPOSABLE_DB=1 DATABASE_URL=… pnpm --dir apps/api exec vitest run src/plugins/plugin-clubs.postgres.spec.ts
```
