#!/usr/bin/env bash
# Per-user setup for the playtest server, run as the bot user by setup-listener
# and again by the updater when a deploy changes the kit. Touches only $HOME and
# the user's systemd manager. Playtest data in ~/apps/proving-with-pipes-data is kept.
set -euo pipefail
cd /
KIT_DIR="${LISTENER_KIT_DIR:-/opt/bots/lib/listeners/proving-with-pipes}"
unit_dir=$HOME/.config/systemd/user
mkdir -p "$unit_dir/proving-with-pipes-playtest.service.d" "$HOME/apps/proving-with-pipes-data"
chmod 0700 "$HOME/apps/proving-with-pipes-data"
install -m 0644 "$KIT_DIR/playtest-hardening.conf" "$unit_dir/proving-with-pipes-playtest.service.d/hardening.conf"
systemctl --user enable "$KIT_DIR/units/proving-with-pipes-playtest.service"
systemctl --user daemon-reload
systemctl --user restart proving-with-pipes-playtest.service
echo "bots-install: restarted proving-with-pipes-playtest.service"
