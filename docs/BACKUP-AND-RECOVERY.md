# Backup and recovery

`scripts/backup-instance.sh` makes an encrypted copy of the database and the uploaded
files. `scripts/restore-instance.sh` puts it into an empty database and folder. Both
work for any instance; the operator owns the schedule, the storage and the key.

| | |
|---|---|
| Covered | all database tables including plugin and extension data, `uploads/` |
| Not covered | environment variables and secrets, the reverse proxy, the instance repository, Redis (short-lived limits only) |
| Possible loss | everything written after the last backup: at most one day with a daily schedule |
| Recovery time | mostly copying and importing; measure it in your own rehearsal |

Keep the secrets that are not covered in a password manager. New JWT secrets are
harmless: members sign in again.

## Set up once

Needed on the server: `age`, `tar`, `gzip`, `flock`, and either Docker or a `pg_dump`
of the server's PostgreSQL version.

1. On **another** computer create the key pair and store the file safely, twice.
   Without it no backup can be read, and nobody can recover it for you.

   ```bash
   age-keygen -o square-backup-key.txt
   ```

2. On the server save only the public line (`age1…`) as `/etc/square-backup/recipients`.
   The server can then write backups, but not read them.
3. Create `/etc/square-backup/config`, readable and writable only by the account that
   runs the job:

   ```bash
   BACKUP_DIR=/var/backups/square
   RECIPIENTS_FILE=/etc/square-backup/recipients
   UPLOADS_DIR=/srv/square/uploads
   DATABASE_CONTAINER=square-postgres-1   # leave out to use pg_dump on this host
   DATABASE_NAME=square
   DATABASE_USER=square
   KEEP=14                                # backups to keep
   MAX_AGE_HOURS=26                       # for --check
   REVISION=<deployed Square commit>
   ON_FAILURE=/etc/square-backup/notify   # called with one sentence
   AFTER_BACKUP=/etc/square-backup/copy   # called with the finished folder
   ```

   Without a container, `pg_dump` takes host and password from `PGSERVICEFILE` or
   `PGPASSFILE`. Never put a password into the config or the command line.
4. `copy` must bring the folder to a second place, for example another computer at
   home or a rented storage. A backup on the same disk is lost with that disk. If the
   copy fails, the run counts as failed. Old copies there need their own clean-up.
5. `notify` is any small program that reaches you, for example by e-mail.

Run it daily, and the check at a different time. The check also notices a job that
never started. An example with cron:

```cron
15 3 * * * /srv/square/core/scripts/backup-instance.sh /etc/square-backup/config
0 9 * * *  /srv/square/core/scripts/backup-instance.sh /etc/square-backup/config --check
```

A backup appears under its final name only when it is complete. The database is read
first, so every file it names is in the archive too, unless a member deleted that file
in between.

## Restore

Always restore into a **new, empty** database and folder. The script refuses anything
else, so the damaged instance stays available for a closer look.

```bash
createdb square_recovered   # in the container: docker exec … createdb -U square square_recovered
RESTORE_DATABASE_CONTAINER=square-postgres-1 RESTORE_DATABASE_NAME=square_recovered RESTORE_DATABASE_USER=square \
  scripts/restore-instance.sh /var/backups/square/20260105T031500Z square-backup-key.txt /srv/square/uploads-recovered
```

1. Checksums and both encrypted files are checked before anything is written.
2. Give the restored files to the account that runs the API.
3. Start the Square revision named in the backup's `INFO` against the restored database,
   with outgoing mail and jobs off. Sign in, open a member's journal or saved game and an
   uploaded picture.
4. Apply again what must not come back: accounts deleted after the backup was made.
5. Only then switch the instance over. Remove the key from the server.

Rehearse this once after the set-up and after larger changes, and note date, duration
and revision.

## Privacy

Deleted accounts stay in older backups until those are removed: with a daily schedule
after `KEEP` days, plus the time copies are kept elsewhere. Name that period in the
instance's privacy information.

## Automated proof

`node scripts/test-instance-backup.mjs` needs Docker, `age`, installed dependencies and
a built API. It creates its own temporary instance with synthetic members and shows that
failures are reported, files are encrypted, a wrong key or damaged file is refused and
nothing is overwritten. It then starts the API on the restored data, signs in with the old
password and reads journal, saves and a picture. It does not prove your schedule,
your copy or your key: that is what the rehearsal is for.
