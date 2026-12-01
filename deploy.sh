#!/usr/bin/env bash
# Run by the deploy-handler as the host-role bot after it fast-forwards the
# checkout. Builds HEAD into a release under ~/apps/proof-factory-release,
# points `current` at it, installs the unit and its hardening drop-in, and
# restarts the playtest server. Playtest data stays in ~/apps/proof-factory-data.
set -euo pipefail
cd "$(dirname "$0")"

# Unpublished assembly builds must not touch the live service.
[[ ${BOTS_DEPLOY_ASSEMBLY:-} != 1 ]] || exit 0

umask 0022
root=$HOME/apps/proof-factory-release
unit_dir=$HOME/.config/systemd/user
socket=/run/www-sites/lean/http.sock
revision=$(git rev-parse --verify HEAD)
release=$root/releases/$revision

mkdir -p "$root/releases" "$unit_dir/proof-factory-playtest.service.d"
if [[ ! -d $release ]]; then
  stage=$(mktemp -d "$root/releases/.stage.XXXXXX")
  trap 'rm -rf -- "$stage"' EXIT
  git archive HEAD | tar -x -C "$stage"
  node "$stage/next/app/build.mjs"
  mv -T -- "$stage" "$release"
  trap - EXIT
fi
ln -sfn "releases/$revision" "$root/current.new"
mv -T -- "$root/current.new" "$root/current"

install -m 0644 deploy/proof-factory-playtest.service "$unit_dir/proof-factory-playtest.service"
install -m 0644 deploy/playtest-hardening.conf "$unit_dir/proof-factory-playtest.service.d/hardening.conf"
systemctl --user daemon-reload
systemctl --user enable proof-factory-playtest.service
systemctl --user restart proof-factory-playtest.service

for _ in $(seq 20); do
  code=$(curl -s --unix-socket "$socket" -o /dev/null -w '%{http_code}' http://localhost/editor/ || true)
  [[ $code != 200 ]] || break
  sleep 0.5
done
if [[ $code != 200 ]]; then
  echo "proof-factory-playtest did not serve /editor/ (HTTP $code)" >&2
  systemctl --user status --no-pager proof-factory-playtest.service >&2 || true
  exit 1
fi
echo "proof-factory-playtest serving $revision"

# Keep the three newest releases.
ls -1dt "$root"/releases/*/ | tail -n +4 | xargs -r rm -rf --
