#!/usr/bin/env bash
# Restores a backup made by backup-instance.sh into an EMPTY database and an EMPTY uploads folder.
# Usage: restore-instance.sh <backup folder> <age identity file> <empty uploads folder>
# Target database: RESTORE_DATABASE_NAME, RESTORE_DATABASE_USER and optionally RESTORE_DATABASE_CONTAINER.
# See docs/BACKUP-AND-RECOVERY.md. Nothing existing is overwritten.
set -euo pipefail
umask 077
fail() { echo "restore refused: $*" >&2; exit 1; }
[[ $# == 3 ]] || { echo "Usage: $0 <backup folder> <age identity file> <empty uploads folder>" >&2; exit 2; }
backup="$1"; identity="$2"; uploads="$3"
name="${RESTORE_DATABASE_NAME:?}"; user="${RESTORE_DATABASE_USER:?}"; container="${RESTORE_DATABASE_CONTAINER:-}"
db() { if [[ -n "$container" ]]; then docker exec -i "$container" "$@"; else "$@"; fi; }

[[ -f "$backup/SHA256SUMS" ]] || fail 'not a complete backup'
[[ -f "$identity" ]] || fail 'identity file missing'
for file in INFO database.dump.age uploads.tar.gz.age; do grep -q "  $file\$" "$backup/SHA256SUMS" || fail "checksum of $file missing"; done
(cd "$backup" && sha256sum --quiet --strict --check SHA256SUMS) || fail 'backup files are damaged'
mkdir -p "$uploads"
[[ -z "$(ls -A "$uploads")" ]] || fail 'uploads folder is not empty'
tables="$(db psql -X -At --no-password -U "$user" -d "$name" -c "select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r','p','v','m','S') and n.nspname not in ('pg_catalog','information_schema') and n.nspname !~ '^pg_toast'")"
[[ "$tables" == 0 ]] || fail 'database is not empty'

work="$(mktemp -d)"; trap 'rm -rf -- "$work"' EXIT
# Decrypt both files completely before changing anything: a wrong key or a cut file ends here.
age --decrypt --identity "$identity" --output "$work/database.dump" "$backup/database.dump.age"
age --decrypt --identity "$identity" --output "$work/uploads.tar.gz" "$backup/uploads.tar.gz.age"
gzip --test "$work/uploads.tar.gz"
db pg_restore --no-password -U "$user" -d "$name" --no-owner --no-privileges --exit-on-error --single-transaction <"$work/database.dump"
tar --extract --gzip --no-same-owner --directory="$uploads" --file="$work/uploads.tar.gz"
echo "restored $(sed -n 's/^created=//p' "$backup/INFO"), revision $(sed -n 's/^revision=//p' "$backup/INFO")"
