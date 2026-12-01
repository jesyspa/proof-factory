#!/usr/bin/env bash
# Run by the deploy-handler as the host-role bot. Builds HEAD into
# $BOTS_DEPLOY_OUT/lib/proof-factory, which the handler publishes as
# /opt/bots/lib/proof-factory, and stamps the listener kit with the revision so
# its content changes on every deploy. The updater of each bot with the kit
# installed then reruns install.sh, which restarts proof-factory-playtest.service.
set -euo pipefail
cd "$(dirname "$0")"
: "${BOTS_DEPLOY_OUT:?BOTS_DEPLOY_OUT is required}"

app=$BOTS_DEPLOY_OUT/lib/proof-factory
kit=$BOTS_DEPLOY_OUT/lib/listeners/proof-factory
mkdir -p "$app" "$kit"
git archive HEAD | tar -x -C "$app"
node "$app/next/app/build.mjs"
cp -a listeners/proof-factory/. "$kit/"
git rev-parse --verify HEAD > "$kit/.release"
