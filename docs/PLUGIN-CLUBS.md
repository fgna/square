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
- **Names.** Members appear only with a club nickname and an animal. No
  account id, name, e-mail address or avatar ever leaves the Core; member ids
  are club-scoped.
- **No look-alikes.** No two members of a club share both nickname and
  animal, so children can always tell each other apart. Approving a request
  whose pair a member already has fails with 409 `Club name taken`; the check
  runs under the club lock (simultaneous approvals let at most one in) and a
  unique index backs it. The request stays open for the creator to decline.
- **No free text.** Club names, nicknames and animals are ids of the plugin's
  own fixed choices: lower-case words joined by up to two hyphens, no digits, at
  most 32 characters (`brave-comet`, `fox`). The plugin shows them in the
  child's language. Record data may only hold numbers up to 1,000,000,
  booleans and such ids, in small objects and lists. So the Core stores no
  sentences, e-mail addresses or phone numbers, and records cannot serve as a
  chat.
- **Limits.** At most 8 members per club, 3 clubs and 3 open requests per child
  and plugin. The limits hold under concurrent approvals and joins.
- **Shared records.** Members write immutable records (`kind`, `key`, data as
  above, up to 2 KB): a contribution, a vote, a decision. The first record with a key
  wins: a retry, or a second member closing the same vote, gets the existing
  record with `created: false`, so a vote's result with a random tie-break is
  decided exactly once. Records stay with the club when their author leaves or
  is removed, without an author.
- **Ordering.** Joining with a code and making a new code take the same club
  lock, so a join either lands before the new code or is refused. Records are
  read and written under a share lock on the club and on the author's
  membership. A removal, a leave or an account deletion waits for record
  operations already running, and every later operation sees the change: a
  removed child gets 404, never a stale read or a half-written record.
- **Isolation.** Each plugin sees only its own clubs. A club the child does not
  belong to, or one of another plugin, is reported as 404, exactly like an
  unknown one.

**The installed plugin is the trust boundary.** It is trusted server code. The
Core's format rules make free text impossible, but a word like `anna` is still a
valid id. The plugin must therefore only offer and accept ids from its own fixed
lists (club names, nicknames, animals, and the values in its records), and it
must check record payloads against its own allowlist before writing them. Pass
the acting member from `@CurrentUser('id')`; never read a member or account id
from a request body. The plugin is also responsible for what the records mean: for instance it must take a child's contribution from that child's own,
separately kept progress, and must keep the club out of anything that measures
learning.

Account deletion removes the child's memberships and requests. A restricted
instance must include `clubs` in `SQUARE_CAPABILITIES` (see
[CAPABILITIES.md](CAPABILITIES.md)).

The behaviour is checked on PostgreSQL with synthetic learners:

```sh
PLUGIN_CLUBS_DISPOSABLE_DB=1 DATABASE_URL=… pnpm --dir apps/api exec vitest run src/plugins/plugin-clubs.postgres.spec.ts
```
