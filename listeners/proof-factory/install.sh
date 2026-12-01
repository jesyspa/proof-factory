#!/usr/bin/env bash
# Per-user setup for the playtest server, run as the bot user by setup-listener
# and again by the updater when a deploy changes the kit. Touches only $HOME and
# the user's systemd manager. Playtest data in ~/apps/proof-factory-data is kept.
set -euo pipefail
cd /
KIT_DIR="${LISTENER_KIT_DIR:-/opt/bots/lib/listeners/proof-factory}"
unit_dir=$HOME/.config/systemd/user
mkdir -p "$unit_dir/proof-factory-playtest.service.d" "$HOME/apps/proof-factory-data"
chmod 0700 "$HOME/apps/proof-factory-data"
install -m 0644 "$KIT_DIR/playtest-hardening.conf" "$unit_dir/proof-factory-playtest.service.d/hardening.conf"
systemctl --user enable "$KIT_DIR/units/proof-factory-playtest.service"
systemctl --user daemon-reload
systemctl --user restart proof-factory-playtest.service
echo "bots-install: restarted proof-factory-playtest.service"
