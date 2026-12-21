#!/usr/bin/env bash
# Scans every commit for secrets, merge commits included (a merge can add a file that neither
# parent has). Every committed file is in some commit's diff, so this covers what is committed.
# Fails if gitleaks finds a secret, fails to run, or scans fewer commits than the repository has
# (a scan of nothing is not a pass).
set -uo pipefail
GITLEAKS="${GITLEAKS:-gitleaks}"
out="$(mktemp)" || exit 1
trap 'rm -f "$out"' EXIT
"$GITLEAKS" git --redact --no-banner --log-level info --log-opts="--all --diff-merges=first-parent" . >"$out" 2>&1
code=$?
cat "$out"
if [ "$code" -ne 0 ]; then
  echo "gitleaks found a secret or did not run (exit $code)." >&2
  exit 1
fi
# Count what gitleaks should walk with the same log options: every commit that has a diff.
# (An empty commit or a merge that changes nothing against its first parent has nothing to scan.)
want=$(git log --all --diff-merges=first-parent --format='commit:%H' --name-only |
  awk '/^commit:/ { c = 1; next } NF && c { n++; c = 0 } END { print n + 0 }')
counted=$?
# A failed count is not a pass: git must succeed and find at least one commit with a diff.
if [ "$counted" -ne 0 ] || ! [ "$want" -gt 0 ] 2>/dev/null; then
  echo "Could not count the commits to scan (exit $counted, count '${want}')." >&2
  exit 1
fi
got=$(grep -oE '[0-9]+ commits scanned' "$out" | grep -oE '^[0-9]+' | tail -1)
if ! [ "$got" -ge "$want" ] 2>/dev/null; then
  echo "gitleaks scanned ${got:-no} commits, but the repository has $want." >&2
  exit 1
fi
echo "gitleaks scanned $got commits (at least $want) and found no secrets."
