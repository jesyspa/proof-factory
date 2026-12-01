#!/usr/bin/env bash
# Stops the service. The playtest data stays in $HOME.
set -euo pipefail
systemctl --user disable --now proof-factory-playtest.service
echo "==> proof-factory-playtest disabled"
