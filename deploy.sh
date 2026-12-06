#!/usr/bin/env bash
# Run by the deploy-handler as the host-role bot. Builds HEAD into
# $BOTS_DEPLOY_OUT/lib/proving-with-pipes, which the handler publishes as
# /opt/bots/lib/proving-with-pipes, and stamps the listener kit with the revision so
# its content changes on every deploy. The updater of each bot with the kit
# installed then reruns install.sh, which restarts proving-with-pipes-playtest.service.
set -euo pipefail
cd "$(dirname "$0")"
: "${BOTS_DEPLOY_OUT:?BOTS_DEPLOY_OUT is required}"

app=$BOTS_DEPLOY_OUT/lib/proving-with-pipes
kit=$BOTS_DEPLOY_OUT/lib/listeners/proving-with-pipes
mkdir -p "$app" "$kit"
git archive HEAD build-browser.mjs campaign core editor playtest playtest-server.mjs playtest-retention.mjs | tar -x -C "$app"
node "$app/build-browser.mjs"
cp -a listeners/proving-with-pipes/. "$kit/"
git rev-parse --verify HEAD > "$kit/.release"
