#!/usr/bin/env bash
# Usage: post-comment.sh <pr-number> <markdown-file>. Updates the existing AlertDrill comment or creates one.
# A failure to post is a warning, never a failed job: the results are in the log and the artifact.
set -euo pipefail
pr="$1"; body_file="$2"
[ -s "$body_file" ] || { echo "no report to post"; exit 0; }
warn() {
  echo "::warning title=AlertDrill::could not post the PR comment (the workflow needs permissions: pull-requests: write)"
  exit 0
}
marker='<!-- alertdrill-report -->'
# Only reuse our own comment: anyone can post a comment that starts with the marker.
ids=$(gh api "repos/$GITHUB_REPOSITORY/issues/$pr/comments" --paginate \
  --jq ".[] | select(.user.login == \"github-actions[bot]\" and (.body | startswith(\"$marker\"))) | .id") || warn
id=$(printf '%s\n' "$ids" | head -n1)
if [ -n "$id" ]; then
  gh api -X PATCH "repos/$GITHUB_REPOSITORY/issues/comments/$id" -F body=@"$body_file" >/dev/null || warn
else
  gh api -X POST "repos/$GITHUB_REPOSITORY/issues/$pr/comments" -F body=@"$body_file" >/dev/null || warn
fi
echo "AlertDrill comment updated on #$pr"
