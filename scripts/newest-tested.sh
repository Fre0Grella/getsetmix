#!/usr/bin/env bash
# Is this commit the newest one on main that CI tests?
#
#   scripts/newest-tested.sh <sha>    prints newest=true or newest=false
#
# The Release and Publish image workflows run when CI ends green on main
# (workflow_run). They ship only the newest tested commit: when a later commit
# that CI will test landed meanwhile, its own green run ships everything at
# once, and a red one ships nothing. Commits marked [skip ci] (the release
# bot's version bumps) are never tested, so they do not count as later.
set -euo pipefail

sha="$1"
git fetch -q origin main
if ! git merge-base --is-ancestor "$sha" origin/main; then
  echo "newest=false"   # not on main (a pull request's run, or a rewritten main)
  exit 0
fi
for c in $(git rev-list "$sha"..origin/main); do
  if ! git log -1 --format=%B "$c" | grep -qF "[skip ci]"; then
    echo "newest=false"
    exit 0
  fi
done
echo "newest=true"
