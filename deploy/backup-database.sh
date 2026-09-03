#!/usr/bin/env bash
#
# Dumps the production database to a timestamped, compressed file.
#
#   ./deploy/backup-database.sh                 # to ./backups
#   BACKUP_DIR=/srv/backups ./deploy/backup-database.sh
#
# Runs before every deploy (see deploy.sh) and from cron nightly:
#
#   0 2 * * * /var/www/naimat-traders/deploy/backup-database.sh >> /var/log/naimat-backup.log 2>&1
#
# The connection string is read from the repository's `.env`, so there is no
# second place for the password to live. `pg_dump` in custom format is
# compressed and restorable table by table:
#
#   pg_restore --clean --if-exists --no-owner -d "$DATABASE_URL" backups/naimat-2026-09-03T02-00-00.dump
#
# Uploaded files (logos, product images) are not in the database; back up
# `server/uploads` alongside, e.g. with rsync or the same cron entry.

set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-$APP_DIR/backups}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"

if [[ -z "${DATABASE_URL:-}" ]]; then
  if [[ ! -f "$APP_DIR/.env" ]]; then
    echo "DATABASE_URL is not set and $APP_DIR/.env does not exist." >&2
    exit 1
  fi
  # Only the one variable is read; the file is not sourced, so nothing else in
  # it can run as shell.
  DATABASE_URL="$(grep -E '^DATABASE_URL=' "$APP_DIR/.env" | head -n1 | cut -d= -f2- | tr -d '"')"
fi

if [[ -z "$DATABASE_URL" ]]; then
  echo "DATABASE_URL is empty." >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y-%m-%dT%H-%M-%S)"
TARGET="$BACKUP_DIR/naimat-$STAMP.dump"

pg_dump --format=custom --no-owner --no-privileges --file="$TARGET" "$DATABASE_URL"
echo "Wrote $TARGET ($(du -h "$TARGET" | cut -f1))"

# Rotate. A backup older than KEEP_DAYS days is removed; keep at least the
# newest one whatever the age, so an idle system never rotates to nothing.
find "$BACKUP_DIR" -name 'naimat-*.dump' -type f -mtime +"$KEEP_DAYS" \
  ! -name "$(basename "$TARGET")" -delete
