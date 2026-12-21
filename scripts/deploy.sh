#!/usr/bin/env bash
# Puts a commit live: backend first, then the site, then one check of the live address.
# Needs CONVEX_DEPLOY_KEY (production) in the environment.
set -euo pipefail
: "${CONVEX_DEPLOY_KEY:?CONVEX_DEPLOY_KEY is not set}"
: "${LIVE_URL:?LIVE_URL is not set, for example https://your-deployment.convex.site}"

if [ -n "$(git status --porcelain)" ]; then
  echo "Commit first, so what is live matches a commit." >&2
  exit 1
fi

npx convex deploy --cmd "npm run build" --cmd-url-env-var-name VITE_CONVEX_URL
npx @convex-dev/static-hosting deploy --skip-build --skip-convex
npx playwright test --config playwright.smoke.config.ts
echo "Live: $(git rev-parse --short HEAD) at $LIVE_URL"
