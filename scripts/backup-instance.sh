#!/usr/bin/env bash
# Encrypted backup of one Square instance: PostgreSQL database and uploads.
# Usage: backup-instance.sh <config file> [--check]
# See docs/BACKUP-AND-RECOVERY.md. Reads the instance, writes only below BACKUP_DIR.
set -euo pipefail
umask 077

fail() { echo "backup failed: $*" >&2; exit 1; }
config="${1:-}"; mode="${2:-}"
[[ -f "$config" && $# -le 2 && ( -z "$mode" || "$mode" == --check ) ]] || { echo "Usage: $0 <config file> [--check]" >&2; exit 2; }
[[ -z "$(find "$config" -maxdepth 0 -perm /022)" ]] || fail "config file must not be writable by others"

BACKUP_DIR= RECIPIENTS_FILE= UPLOADS_DIR= DATABASE_NAME= DATABASE_USER= DATABASE_CONTAINER= KEEP=14 MAX_AGE_HOURS=26 REVISION= ON_FAILURE= AFTER_BACKUP=
# shellcheck disable=SC1090
source "$config"

stage='configuration'; partial=''
finish() {
  local code=$?
  trap - EXIT
  [[ -n "$partial" ]] && rm -rf -- "$partial"
  if ((code)); then
    echo "backup failed during: $stage" >&2
    # The hook gets a plain sentence, never credentials or member data.
    if [[ -n "$ON_FAILURE" ]]; then "$ON_FAILURE" "Square backup failed during: $stage ($(date -u +%FT%TZ))" || echo 'failure hook failed' >&2; fi
  fi
  exit "$code"
}
trap finish EXIT

[[ "$BACKUP_DIR" == /* && "$BACKUP_DIR" != / ]] || fail 'BACKUP_DIR must be an absolute path'
[[ "$KEEP" =~ ^[1-9][0-9]*$ && "$MAX_AGE_HOURS" =~ ^[1-9][0-9]*$ ]] || fail 'KEEP and MAX_AGE_HOURS must be positive numbers'

if [[ "$mode" == --check ]]; then
  # Run this from another schedule: it also notices a backup job that never starts.
  stage="check: no complete backup in the last $MAX_AGE_HOURS hours"
  newest="$(find "$BACKUP_DIR" -mindepth 2 -maxdepth 2 -path '*/20*Z/SHA256SUMS' -mmin "-$((MAX_AGE_HOURS * 60))" 2>/dev/null | sort | tail -1)"
  [[ -n "$newest" ]] || exit 1
  stage='check: files of the newest backup are damaged'
  (cd "$(dirname "$newest")" && sha256sum --quiet --check SHA256SUMS)
  echo "newest backup is complete: $(basename "$(dirname "$newest")")"
  exit 0
fi

for tool in age tar gzip sha256sum flock; do command -v "$tool" >/dev/null || fail "$tool is not installed"; done
[[ -s "$RECIPIENTS_FILE" ]] || fail 'RECIPIENTS_FILE with the public age key is missing'
grep -q 'AGE-SECRET-KEY' "$RECIPIENTS_FILE" && fail 'RECIPIENTS_FILE contains a secret key; keep that away from this server'
[[ -d "$UPLOADS_DIR" ]] || fail 'UPLOADS_DIR does not exist'
[[ -n "$DATABASE_NAME" && -n "$DATABASE_USER" ]] || fail 'DATABASE_NAME and DATABASE_USER are required'
mkdir -p "$BACKUP_DIR"
exec 9>"$BACKUP_DIR/.lock"
stage='another backup is still running'
flock -n 9

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
[[ ! -e "$BACKUP_DIR/$stamp" ]] || fail 'a backup of this second already exists'
find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '.partial-*' -exec rm -rf -- {} +
partial="$BACKUP_DIR/.partial-$stamp"
mkdir "$partial"

# The database first: every upload it names already exists when the files follow.
stage='database dump'
dump=(pg_dump --username="$DATABASE_USER" --dbname="$DATABASE_NAME" --format=custom --no-password)
# Inside the container pg_dump matches the server version and needs no password.
# Without one, libpq reads host and password from its own files (PGSERVICEFILE, PGPASSFILE).
[[ -z "$DATABASE_CONTAINER" ]] || dump=(docker exec "$DATABASE_CONTAINER" "${dump[@]}")
"${dump[@]}" | age --encrypt --recipients-file "$RECIPIENTS_FILE" --output "$partial/database.dump.age"

stage='uploads'
# A file that changes or disappears while reading is reported by tar with 1; anything else is an error.
{ tar --create --directory="$UPLOADS_DIR" --warning=no-file-changed --warning=no-file-removed . || [[ $? == 1 ]]; } | gzip |
  age --encrypt --recipients-file "$RECIPIENTS_FILE" --output "$partial/uploads.tar.gz.age"

stage='checksums'
printf 'created=%s\nrevision=%s\n' "$stamp" "${REVISION:-unknown}" >"$partial/INFO"
(cd "$partial" && sha256sum INFO database.dump.age uploads.tar.gz.age >SHA256SUMS)
sync -f "$partial"
mv -- "$partial" "$BACKUP_DIR/$stamp"
partial=''

stage='copy to another place'
[[ -z "$AFTER_BACKUP" ]] || "$AFTER_BACKUP" "$BACKUP_DIR/$stamp"

stage='removing old backups'
# Only complete backups made by this script count and are removed; the newest KEEP stay.
find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '20[0-9][0-9][0-9][0-9][0-9][0-9]T[0-9][0-9][0-9][0-9][0-9][0-9]Z' |
  sort -r | tail -n "+$((KEEP + 1))" | while IFS= read -r old; do rm -rf -- "$old"; done
echo "backup complete: $BACKUP_DIR/$stamp"
