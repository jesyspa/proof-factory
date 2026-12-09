#!/usr/bin/env bash
# Run the fast suite for the pre-push hook and exit with its status.
# Git's hook environment (GIT_DIR and friends) would point the fixture tests
# at this repo, so clear it first.
set -uo pipefail
while IFS= read -r var; do unset "$var"; done < <(git rev-parse --local-env-vars)
while IFS= read -r var; do unset "$var"; done < <(compgen -v GIT_)
cd "$(dirname "$0")" || exit 1
./test.sh
