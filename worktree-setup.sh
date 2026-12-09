#!/usr/bin/env bash
# Idempotent setup for a fresh or reused worktree. The host runs the main
# checkout's copy of this script with the worktree as the working directory,
# so it works from $PWD rather than from the script's own directory.
set -euo pipefail
cd editor
# The lockfile is in editor/, so npm ci only works there.
if [[ ! -x node_modules/.bin/tsc ]]; then
    npm ci
fi
