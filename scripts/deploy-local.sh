#!/usr/bin/env bash
# Deploy the current checkout to the production service on this Mac.
# Stops at the first failing step.
#
#   1. Back up the library        (npm run db:backup -- predeploy)
#   2. Install exact dependencies (npm ci; postinstall runs prisma generate)
#   3. Apply migrations           (prisma migrate deploy; never reset/push)
#   4. Convert watch history      (scripts/migrate-history.ts; Phase 3, a no-op once done)
#   5. Build                      (npm run build -> .next)
#   6. Restart the launchd service and wait until it answers.
#
# If step 4's check fails it writes nothing and the deploy stops; the old
# server keeps running (it ignores the new, empty history tables).
#
# The running server keeps serving during steps 2-5, but pages may error
# for about a minute until the restart. Acceptable for a home app.
#
# Environment (optional): DRAMA_SERVICE_LABEL (default com.drama.server),
# DRAMA_PORT (default 3000, used for the health check).

set -euo pipefail

cd "$(dirname "$0")/.."
LABEL="${DRAMA_SERVICE_LABEL:-com.drama.server}"
PORT="${DRAMA_PORT:-3000}"
SERVICE="gui/$(id -u)/$LABEL"
LOG=".run/server.log"

step() { printf '\n==> %s\n' "$*"; }

launchctl print "$SERVICE" >/dev/null 2>&1 || {
  echo "Service $LABEL is not loaded. Install it first: scripts/launchd/install.sh server" >&2
  exit 1
}

echo "Deploying $(git rev-parse --short HEAD) ($(git rev-parse --abbrev-ref HEAD))"
[ -z "$(git status --porcelain)" ] || echo "Note: the working tree has uncommitted changes; they will be deployed too."

step "1/6 Backing up the library"
npm run --silent db:backup -- predeploy

step "2/6 Installing dependencies (npm ci)"
npm ci

step "3/6 Applying migrations"
npx prisma migrate deploy

step "4/6 Converting watch history (Phase 3; no-op once done)"
npm run --silent db:migrate-history

step "5/6 Building"
npm run build

step "6/6 Restarting $LABEL"
launchctl kickstart -k "$SERVICE"
for _ in $(seq 1 30); do
  sleep 1
  code="$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$PORT/" || true)"
  if [ "$code" = "200" ]; then
    echo "Deployed. Serving on http://localhost:$PORT/ (logs: $LOG)"
    exit 0
  fi
done
echo "The service did not answer on port $PORT within 30 seconds. Last log lines:" >&2
tail -n 20 "$LOG" >&2 || true
exit 1
