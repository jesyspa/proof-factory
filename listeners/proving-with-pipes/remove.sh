#!/usr/bin/env bash
# Stops the service. The playtest data stays in $HOME.
set -euo pipefail
systemctl --user disable --now proving-with-pipes-playtest.service
echo "==> proving-with-pipes-playtest disabled"
