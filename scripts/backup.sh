#!/usr/bin/env bash
# Run from the Compose project directory after pausing application writes.
set -euo pipefail
umask 077

backup_dir="${BACKUP_DIR:-backups}"
mkdir -p "$backup_dir"
backup_dir="$(cd "$backup_dir" && pwd)"
timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
working="$(mktemp -d "$backup_dir/.greenloop-$timestamp.XXXXXXXX")"
trap 'rm -rf "$working"' EXIT

docker compose exec -T db sh -ec 'pg_dump --format=custom -U "$POSTGRES_USER" "$POSTGRES_DB"' \
    > "$working/postgres.dump"
docker compose exec -T backend tar -czf - -C /app/uploads . \
    > "$working/uploads.tar.gz"
docker compose exec -T db pg_restore --list < "$working/postgres.dump" >/dev/null
tar -tzf "$working/uploads.tar.gz" >/dev/null
(
    cd "$working"
    shasum -a 256 postgres.dump uploads.tar.gz > SHA256SUMS
)
destination="$backup_dir/${working##*/.}"
mv "$working" "$destination"
printf 'Backup completed in %s\n' "$destination"
