#!/bin/bash
# Put the no-sign-in commit on top of the latest main, or of another GitHub branch.
set -euo pipefail
cd "$(dirname "$0")/.."
target="${1:-main}"

if [ "$(git branch --show-current)" != "local/no-microsoft-sign-in" ]; then
  echo "Run this in the folder where local/no-microsoft-sign-in is checked out." >&2
  exit 1
fi
if [ -n "$(git status --porcelain)" ]; then
  echo "This folder has uncommitted changes. Commit or remove them first:" >&2
  git status --short >&2
  exit 1
fi

git fetch origin "+refs/heads/$target:refs/remotes/origin/$target"
# Everything before the commit that added this script belongs to the app.
first="$(git log --diff-filter=A --format=%H -1 -- local/use.sh)"
drop_deploy() { git rm -rq --ignore-unmatch deploy; }
if ! git rebase --quiet --onto "origin/$target" "$first^" >/dev/null 2>&1; then
  # This version leaves out deploy/, so a change to it there is not a conflict.
  drop_deploy
  if [ -n "$(git diff --name-only --diff-filter=U)" ] || ! GIT_EDITOR=true git rebase --continue >/dev/null 2>&1; then
    git rebase --abort
    echo "Could not apply the no-sign-in commit to $target. Nothing was changed." >&2
    exit 1
  fi
fi
if [ -n "$(git ls-files deploy)" ]; then
  drop_deploy
  git commit --quiet --amend --no-edit
fi
echo "Ready to test $target: $(git log -1 --format='%h %s' "origin/$target")"
echo "Start it with ./local/start.sh"
