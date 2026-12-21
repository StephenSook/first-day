#!/usr/bin/env bash
# Puts a commit live: backend first, then the site, then one check of the live address.
# Run it from a clean clone whose .env.local points at the project's cloud deployment (made with
# `npx convex dev --once --configure new`), or with CONVEX_DEPLOY_KEY set for production.
set -euo pipefail
LIVE_URL="${LIVE_URL:-https://wary-mule-300.convex.site}"

if [ -n "$(git status --porcelain)" ]; then
  echo "Commit first, so what is live matches a commit." >&2
  exit 1
fi

npx convex deploy -y
npx @convex-dev/static-hosting upload --build --prod
LIVE_URL="$LIVE_URL" npx playwright test --config playwright.smoke.config.ts
echo "Live: $(git rev-parse --short HEAD) at $LIVE_URL"
