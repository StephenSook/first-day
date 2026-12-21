#!/usr/bin/env bash
# Scans every commit for secrets, merge commits included (a merge can add a file that neither
# parent has). Every committed file is in some commit's diff, so this covers what is committed.
# Fails if gitleaks finds a secret, fails to run, or scans fewer commits than the repository has
# (a scan of nothing is not a pass).
set -uo pipefail
GITLEAKS="${GITLEAKS:-gitleaks}"
out="$(mktemp)"
"$GITLEAKS" git --redact --no-banner --log-level info --log-opts="--all --diff-merges=first-parent" . >"$out" 2>&1
code=$?
cat "$out"
if [ "$code" -ne 0 ]; then
  echo "gitleaks found a secret or did not run (exit $code)." >&2
  exit 1
fi
# A merge that changes nothing against its first parent has no diff to scan, so merges are not
# counted in the floor.
want=$(git rev-list --count --all --no-merges)
got=$(grep -oE '[0-9]+ commits scanned' "$out" | grep -oE '^[0-9]+' | tail -1)
if [ -z "$got" ] || [ "$got" -lt "$want" ]; then
  echo "gitleaks scanned ${got:-no} commits, but the repository has $want." >&2
  exit 1
fi
echo "gitleaks scanned $got commits (at least $want) and found no secrets."
