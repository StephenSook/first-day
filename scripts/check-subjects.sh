#!/usr/bin/env bash
# Fails when a commit subject is longer than 100 characters. Five commits up to d3777c5 broke
# this and are on main, which is never rewritten, so the check starts after that commit.
set -euo pipefail
BASE=d3777c5eb5cb093d4957d06fbf27af8d33c3675f
LIMIT=100
git cat-file -e "$BASE^{commit}" 2>/dev/null || { echo "Base commit $BASE is missing: fetch the full history." >&2; exit 1; }
list="$(mktemp)" || exit 1
trap 'rm -f "$list"' EXIT
git log --format='%h %s' "$BASE..HEAD" > "$list"
checked=$(wc -l < "$list" | tr -d ' ')
if ! [ "$checked" -ge 1 ] 2>/dev/null; then
  echo "No commits after ${BASE:0:7} to check (count '$checked')." >&2
  exit 1
fi
long=$(awk -v n="$LIMIT" '{ s = $0; sub(/^[^ ]+ /, "", s); if (length(s) > n) print }' "$list")
if [ -n "$long" ]; then
  echo "Commit subjects over $LIMIT characters:" >&2
  echo "$long" >&2
  exit 1
fi
echo "Checked $checked commit subjects after ${BASE:0:7}: none over $LIMIT characters."
