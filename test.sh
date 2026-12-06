#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
# Private test scratch: docs/substrate/testing.md § Private test scratch.
_scratch_lib="${BOTS_HOST_SOURCE_ROOT:-${BOTS_LIB:-/opt/bots/lib}}"
if [[ -z "${BOTS_PRIVATE_SCRATCH:-}" ]]; then
    exec python3 -I "$_scratch_lib/substrate/testkit/private_scratch.py" run -- bash "$SCRIPT_DIR/test.sh" "$@"
fi
python3 -I "$_scratch_lib/substrate/testkit/private_scratch.py" verify
unset _scratch_lib
cd "$SCRIPT_DIR"

# Browser smoke checks are opt-in and run one at a time with an existing build.
if [[ ${1:-} == --browser ]]; then
    shift
    if [[ $# != 1 || ! ${1:-} =~ ^(next|editor)/e2e/[a-z-]+\.mjs$ || ! -f ${1:-} ]]; then
        echo 'Usage: ./test.sh --browser {next,editor}/e2e/<suite>.mjs' >&2
        exit 2
    fi
    exec timeout --kill-after=0.1s 4.5s node "$1"
fi

unit=(timeout --kill-after=0.1s 4.5s node --no-opt --test --test-concurrency=8)
if (( $# )); then
    exec "${unit[@]}" "$@"
fi

selection=$(python3 -m substrate.test_scope select --match '*.mjs' --match '*.ts')
case "$selection" in
    '') exit 0 ;;
    all) tests=() ;;
    *) mapfile -t tests <<< "$selection" ;;
esac

junit=$(mktemp "${TMPDIR:-/tmp}/proving-with-pipes-junit.XXXXXX")
trap 'rm -f -- "$junit"' EXIT
start=$(date +%s)
rc=0
"${unit[@]}" --test-reporter=spec --test-reporter-destination=stdout \
    --test-reporter=junit --test-reporter-destination="$junit" "${tests[@]}" || rc=$?
test-stats record --start "$start" --rc "$rc" --junit "$junit" || true
exit "$rc"
