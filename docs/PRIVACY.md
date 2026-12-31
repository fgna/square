# Personal data: export, deletion and notices

For operators and plugin authors (#153). Which legal basis an instance has, what its
privacy information says and whether parents must consent are the operator's decisions.

## Export

**Settings → Privacy** gives an adult one JSON file with everything they wrote, chose or
joined, and one section per child profile. Children cannot export, and nobody can export
another account. At most three exports per quarter of an hour.

Left out are sign-in data and secret addresses, messages other people wrote, and entries
derived from others. Direct-message permissions include the counterpart’s opaque ID
and bilateral approval/block flags, without other profile details. Lists of posts and
comments stop at the newest 1000.

## Deletion

| | |
|---|---|
| Removed at once | journal, assessments, notes, goals, progress, saves, coins, memberships, sign-ins, confirmations, invitations to the address, profile picture, all child profiles, family devices, connected apps and direct-message permission rows (either side of a pair) |
| Kept, shown as "Gelöschtes Mitglied" | posts, comments, messages, testimonials, proposals, reports and the files in them, so that conversations stay readable |
| Kept | the record of admin actions |
| Later | copies in backups, until those expire ([BACKUP-AND-RECOVERY.md](BACKUP-AND-RECOVERY.md)). After a restore, delete the account again |

A family device that is signed out loses access at once; the child's data stays.

`apps/api/src/gdpr/personal-data.spec.ts` compares export and deletion with the database.
A new table about members fails there until someone decides both.

Plugins store personal data only in tables with a relation to `User`. Data in other
schemas is not covered; such an extension needs its own export and deletion.

## Notice and confirmation

Square stores only what it needs to work, so it asks for no cookie consent. In Admin →
Settings an operator can show a short notice. With a **version**, for example a date:

- a new version shows the notice again to everyone;
- Square stores which member confirmed which version and when. The entry is written once,
  never changed, part of the export and deleted with the account;
- a confirmation given before sign-in is stored after it. Child profiles do not confirm;
  the parent does with the adult account.

This records that the notice was seen. It is not a consent.
