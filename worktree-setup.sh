#!/usr/bin/env bash
# Idempotent setup for a fresh or reused worktree.
set -euo pipefail
cd "$(dirname "$0")/editor"
# The lockfile is in editor/, so npm ci only works there.
if [[ ! -x node_modules/.bin/tsc ]]; then
    npm ci
fi
# Tracked hooks (.githooks/pre-push runs the fast suite).
git -C .. config core.hooksPath .githooks
