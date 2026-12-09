#!/usr/bin/env bash
# Idempotent setup for a fresh or reused worktree.
set -euo pipefail
cd "$(dirname "$0")/editor"
# The lockfile is in editor/, so npm ci only works there.
if [[ ! -x node_modules/.bin/tsc ]]; then
    npm ci
fi
# Tracked hooks (.githooks/pre-push runs the fast suite). Install a forwarder
# into the shared hooks dir; never set core.hooksPath, which would bypass the
# host-installed hooks for every worktree.
hooks="$(git rev-parse --path-format=absolute --git-common-dir)/hooks"
fwd="$hooks/pre-push"
marker="# proving-with-pipes pre-push forwarder"
if [[ ! -e $fwd ]] || grep -qF "$marker" "$fwd"; then
    cat >"$fwd" <<EOF
#!/usr/bin/env bash
$marker
# Run the tracked pre-push hook of the worktree being pushed from.
root="\$(git rev-parse --show-toplevel)"
[[ -x \$root/.githooks/pre-push ]] || exit 0
exec "\$root/.githooks/pre-push" "\$@"
EOF
    chmod +x "$fwd"
else
    echo "worktree-setup: $fwd exists and is not ours; pre-push hook not installed" >&2
fi
