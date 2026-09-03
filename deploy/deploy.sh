#!/usr/bin/env bash
#
# Deploys the current branch on the production server.
#
#   cd /var/www/naimat-traders && ./deploy/deploy.sh
#
# What it does, in order, and why the order matters:
#
#   1. Backs the database up. Migrations are forward-only; the backup is the
#      rollback.
#   2. Pulls the code (fast-forward only — a server never has local commits).
#   3. Installs and builds both applications. The server build needs its dev
#      dependencies (TypeScript, the Prisma CLI), so `npm ci` installs everything.
#   4. Applies pending migrations with `migrate deploy`, which never prompts and
#      never creates a migration.
#   5. Reloads the API under PM2 and rebuilds the SPA into the directory Nginx
#      serves. The client build is written last so a failed server step never
#      leaves a new front end talking to an old API.
#   6. Runs the smoke check against the public origin and fails loudly if the
#      site or the API did not come back.
#
# Every step stops the script on failure (`set -e`), so a broken build never
# reaches the "reload" step.

set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BRANCH="${DEPLOY_BRANCH:-master}"
ORIGIN="${SMOKE_ORIGIN:-}"

cd "$APP_DIR"

if [[ ! -f .env ]]; then
  echo "No .env at $APP_DIR/.env — copy .env.example and fill in the production values first." >&2
  exit 1
fi

echo "==> Backing up the database"
"$APP_DIR/deploy/backup-database.sh"

echo "==> Updating code ($BRANCH)"
git fetch --prune origin
git checkout -q "$BRANCH"
git pull --ff-only origin "$BRANCH"

echo "==> Building the API"
(cd server && npm ci --no-audit --no-fund && npm run build)

echo "==> Applying migrations"
(cd server && npm run db:deploy)

echo "==> Reloading the API"
mkdir -p logs
pm2 startOrReload deploy/ecosystem.config.cjs --update-env
pm2 save

echo "==> Building the web app"
(cd client && npm ci --no-audit --no-fund && npm run build)

if [[ -n "$ORIGIN" ]]; then
  echo "==> Smoke check against $ORIGIN"
  SMOKE_ORIGIN="$ORIGIN" node server/scripts/smoke.mjs
else
  echo "==> Smoke check against the local API"
  SMOKE_ORIGIN="http://127.0.0.1:${PORT:-4010}" SMOKE_API_ONLY=1 node server/scripts/smoke.mjs
fi

echo "==> Deployed $(git rev-parse --short HEAD)"
