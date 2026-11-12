#!/usr/bin/env bash
# Usage: post-comment.sh <pr-number> <markdown-file>. Updates the existing AlertDrill comment or creates one.
set -euo pipefail
pr="$1"; body_file="$2"
[ -s "$body_file" ] || { echo "no report to post"; exit 0; }
marker='<!-- alertdrill-report -->'
id=$(gh api "repos/$GITHUB_REPOSITORY/issues/$pr/comments" --paginate \
  --jq ".[] | select(.body | startswith(\"$marker\")) | .id" | head -n1)
if [ -n "$id" ]; then
  gh api -X PATCH "repos/$GITHUB_REPOSITORY/issues/comments/$id" -F body=@"$body_file" >/dev/null
else
  gh api -X POST "repos/$GITHUB_REPOSITORY/issues/$pr/comments" -F body=@"$body_file" >/dev/null
fi
echo "AlertDrill comment updated on #$pr"
