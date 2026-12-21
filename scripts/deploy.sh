#!/usr/bin/env bash
# Puts the current commit live, in an order that never leaves half a release:
#   1. refuse unless the tree is exactly the commit (no edits, no untracked or ignored files in public/)
#   2. ask production for its addresses and refuse unless they are the expected deployment
#   3. build the site first, stamped with the commit, so a failed build changes nothing live
#   4. push the backend, then upload that exact build
#   5. refuse to call it live until the live page serves this commit, then run the smoke test
# Run it from a clean clone whose .env.local points at the project's cloud deployment (made with
# `npx convex dev --once --configure new`), or with CONVEX_DEPLOY_KEY set for production.
set -euo pipefail
EXPECTED="${FIRST_DAY_DEPLOYMENT:-wary-mule-300}"

# The site build reads public/ and the backend push reads convex/ from disk, ignored files included.
if [ -n "$(git status --porcelain)" ] || [ -n "$(git status --porcelain --ignored -- public convex)" ]; then
  echo "Commit first, and clear untracked or ignored files from public/ and convex/, so what is live matches a commit." >&2
  exit 1
fi
# A preview or other deployment's key would send the backend somewhere else while --prod sends the site here.
for var in CONVEX_DEPLOY_KEY CONVEX_DEPLOYMENT_TOKEN; do
  if [ -n "${!var:-}" ] && [[ "${!var}" != "prod:$EXPECTED|"* ]]; then
    echo "$var is not a production key for $EXPECTED. Nothing deployed." >&2
    exit 1
  fi
done
SHA="$(git rev-parse HEAD)"

URLS="$(npx convex run --prod --component staticHosting lib:getUrls '{}' --typecheck=disable --codegen=disable)"
read -r CLOUD_URL SITE_URL < <(python3 -I -c '
import json, sys
u = json.loads(sys.argv[1])
print(u["cloudUrl"].rstrip("/"), u["siteUrl"].rstrip("/"))' "$URLS")
if [ "$CLOUD_URL" != "https://$EXPECTED.convex.cloud" ] || [ "$SITE_URL" != "https://$EXPECTED.convex.site" ]; then
  echo "Production here is $CLOUD_URL, not $EXPECTED. Nothing deployed." >&2
  exit 1
fi

STATIC_HOSTING_BASE_PATH=/ VITE_CONVEX_URL="$CLOUD_URL" VITE_BUILD="$SHA" npm run build
grep -q "content=\"$SHA\"" dist/index.html || { echo "The build is not stamped with $SHA." >&2; exit 1; }

npx convex deploy -y
npx @convex-dev/static-hosting upload --prod

python3 -I - "$SITE_URL" "$SHA" <<'EOF'
import sys, time, urllib.error, urllib.request
site, sha = sys.argv[1], sys.argv[2]
last = "no answer"
for attempt in range(10):
    req = urllib.request.Request(f"{site}/?build={attempt}", headers={"Cache-Control": "no-cache"})
    try:
        page = urllib.request.urlopen(req, timeout=10).read().decode()
        if f'content="{sha}"' in page:
            print(f"The live page serves {sha}.")
            sys.exit(0)
        last = "an older build"
    except (urllib.error.URLError, TimeoutError) as error:
        last = str(error)
    time.sleep(3)
sys.exit(f"The live page does not serve {sha} after 10 tries (last: {last}).")
EOF

LIVE_URL="$SITE_URL" npx playwright test --config playwright.smoke.config.ts
echo "Live: ${SHA:0:7} at $SITE_URL"
