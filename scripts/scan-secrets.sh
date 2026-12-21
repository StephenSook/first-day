#!/usr/bin/env bash
# Scans every commit for secrets. Fails if gitleaks finds one, fails to run,
# or scans fewer commits than the repository has (a scan of nothing is not a pass).
set -uo pipefail
GITLEAKS="${GITLEAKS:-gitleaks}"
out="$(mktemp)"
"$GITLEAKS" git --redact --no-banner --log-level info --log-opts="--all" . >"$out" 2>&1
code=$?
cat "$out"
if [ "$code" -ne 0 ]; then
  echo "gitleaks found a secret or did not run (exit $code)." >&2
  exit 1
fi
want=$(git rev-list --count --all --no-merges)
got=$(grep -oE '[0-9]+ commits scanned' "$out" | grep -oE '^[0-9]+' | tail -1)
if [ -z "$got" ] || [ "$got" -lt "$want" ]; then
  echo "gitleaks scanned ${got:-no} commits, but the repository has $want." >&2
  exit 1
fi
echo "gitleaks scanned $got of $want commits and found no secrets."
