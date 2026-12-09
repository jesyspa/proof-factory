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

# The timeouts only stop hung runs; the time budget is in AGENTS.md.
# A hung fast run must fail within 20 s; the slow sweeps need longer.
limit=18s
[[ ${BOTS_RUN_SLOW:-} != 1 ]] || limit=120s
# --browser runs only the browser smoke, on a fresh build.
browser=(timeout --kill-after=1s 60s node test-support/browser-smoke.mjs)
if [[ ${1:-} == --browser ]]; then
    if [[ $# != 1 ]]; then
        echo 'Usage: ./test.sh --browser' >&2
        exit 2
    fi
    node build-browser.mjs
    exec "${browser[@]}"
fi

unit=(timeout --verbose --kill-after=1s "$limit" node --no-opt --test --test-concurrency=8)
if (( $# )); then
    exec "${unit[@]}" "$@"
fi

# The tests strip types without checking them.
timeout --verbose --kill-after=1s "$limit" npm --prefix editor run typecheck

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

if [[ ${BOTS_RUN_SLOW:-} == 1 ]]; then
    if node build-browser.mjs; then
        "${browser[@]}" || rc=$?
    else
        rc=1
    fi
fi
exit "$rc"
