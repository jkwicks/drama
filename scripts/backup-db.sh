#!/usr/bin/env bash
# Back up the SQLite library with SQLite's online backup API (safe while the
# server is running), verify the copy, and keep the newest $DRAMA_BACKUP_KEEP.
#
# Usage:
#   scripts/backup-db.sh [label]     # e.g. scripts/backup-db.sh predeploy
#
# Environment (all optional):
#   DATABASE_URL       file:/absolute/path.db  (default: read from .env)
#   DRAMA_BACKUP_DIR   where backups go        (default: iCloud Drive/DramaBackups)
#   DRAMA_BACKUP_KEEP  backups to keep         (default: 30)
#
# Exits non-zero if the database is missing, the copy fails, the copy fails
# PRAGMA integrity_check, or the copy has no Drama rows.

set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
SQLITE="${SQLITE:-/usr/bin/sqlite3}"
command -v "$SQLITE" >/dev/null 2>&1 || SQLITE="sqlite3"

die() { echo "backup-db: $*" >&2; exit 1; }

# DATABASE_URL from the environment, else from the repo's .env file.
url="${DATABASE_URL:-}"
if [ -z "$url" ] && [ -f "$REPO_DIR/.env" ]; then
  url="$(sed -n 's/^[[:space:]]*DATABASE_URL[[:space:]]*=[[:space:]]*//p' "$REPO_DIR/.env" | tail -n 1)"
  url="${url%\"}"; url="${url#\"}"; url="${url%\'}"; url="${url#\'}"
fi
[ -n "$url" ] || die "DATABASE_URL is not set (and not found in .env)."
case "$url" in
  file:*) src="${url#file:}" ;;
  *) die "DATABASE_URL must start with file: (got '$url')." ;;
esac
# Relative paths resolve against the repo root, matching the app and Prisma CLI.
case "$src" in /*) ;; *) src="$REPO_DIR/${src#./}" ;; esac

# Never let sqlite3 create a missing database: check before opening.
[ -f "$src" ] || die "database file not found: $src"
[ -s "$src" ] || die "database file is empty (0 bytes): $src"

dest_dir="${DRAMA_BACKUP_DIR:-$HOME/Library/Mobile Documents/com~apple~CloudDocs/DramaBackups}"
keep="${DRAMA_BACKUP_KEEP:-30}"
case "$keep" in ''|*[!0-9]*) die "DRAMA_BACKUP_KEEP must be a whole number." ;; esac
[ "$keep" -ge 1 ] || die "DRAMA_BACKUP_KEEP must be at least 1."
case "$dest_dir" in *"'"*) die "DRAMA_BACKUP_DIR must not contain a single quote." ;; esac

label="${1:-}"
case "$label" in *[!A-Za-z0-9_-]*) die "label may only contain letters, digits, - and _." ;; esac

mkdir -p "$dest_dir"
stamp="$(date +%Y-%m-%d_%H%M%S)"
name="drama-${stamp}${label:+-$label}.db"
n=1
# Two backups in the same second must not overwrite each other.
while [ -e "$dest_dir/$name" ]; do
  n=$((n + 1))
  name="drama-${stamp}${label:+-$label}-$n.db"
done
final="$dest_dir/$name"
# Write to a hidden temp file first so iCloud never syncs a half-written backup.
tmp="$dest_dir/.${name}.partial"
trap 'rm -f "$tmp"' EXIT

"$SQLITE" -readonly "$src" ".backup '$tmp'" || die "sqlite3 .backup failed for $src"
[ -s "$tmp" ] || die "backup is empty."

check="$("$SQLITE" -readonly "$tmp" "PRAGMA integrity_check;" 2>&1)" || die "integrity_check could not run: $check"
[ "$check" = "ok" ] || die "integrity_check failed: $check"

rows="$("$SQLITE" -readonly "$tmp" "SELECT count(*) FROM Drama;" 2>&1)" || die "could not count Drama rows: $rows"
[ "$rows" -gt 0 ] 2>/dev/null || die "backup has no Drama rows ($rows); refusing to keep it."

mv "$tmp" "$final"
trap - EXIT
echo "backup-db: $final ($rows titles)"

# Retention: names are timestamped, so lexical order is chronological.
# macOS privacy controls let a launchd job create files in iCloud Drive but not
# list or delete them. The backup above is still good, so warn and exit 0;
# the next run from Terminal (npm run db:backup, deploy-local.sh) prunes.
if ! listing="$(find "$dest_dir" -maxdepth 1 -type f -name 'drama-*.db' 2>&1)"; then
  echo "backup-db: warning: could not list $dest_dir to prune old backups (macOS privacy controls?). Run 'npm run db:backup' from Terminal to prune." >&2
  exit 0
fi
pruned=0
while IFS= read -r old; do
  [ -n "$old" ] || continue
  if rm -f "$old" 2>/dev/null; then pruned=$((pruned + 1)); fi
done < <(printf '%s\n' "$listing" | LC_ALL=C sort -r | tail -n +"$((keep + 1))")
[ "$pruned" -eq 0 ] || echo "backup-db: pruned $pruned old backup(s); keeping $keep."
