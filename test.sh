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

# Node's test runner interprets extra arguments as paths. Forward the opt-in
# to test workers, never inheriting it from a caller's environment.
export PIPES_TEST_FLAGS=
if [[ ${1:-} == --check-lean ]]; then
    export PIPES_TEST_FLAGS=$1
    shift
fi

# The timeouts only stop hung runs; the time budget is in AGENTS.md.
limit=18s
[[ ${BOTS_RUN_SLOW:-} != 1 && -z $PIPES_TEST_FLAGS ]] || limit=120s
# --browser runs only the browser smoke, on a fresh build.
browser=(timeout --kill-after=1s 60s node test-support/browser-smoke.mjs)
if [[ ${1:-} == --browser ]]; then
    if [[ $# != 1 || -n $PIPES_TEST_FLAGS ]]; then
        echo 'Usage: ./test.sh --browser' >&2
        exit 2
    fi
    node build-browser.mjs
    exec "${browser[@]}"
fi

if [[ -n $PIPES_TEST_FLAGS && ${1:-} == *.lean ]]; then
    exec timeout --verbose --kill-after=1s "$limit" node test-support/lean-goldens.ts --check-lean "$@"
fi

unit=(timeout --verbose --kill-after=1s "$limit" node --no-opt --test)
if (( $# )); then
    exec "${unit[@]}" "$@"
fi

selection=$(python3 -m substrate.test_scope select --match '*.mjs' --match '*.ts')
case "$selection" in
    '') exit 0 ;;
    # Keep process isolation: Node 26 can return success for a failed Lean
    # after-hook with --test-isolation=none.
    all) tests=(proving-with-pipes.test.mjs) ;;
    *) mapfile -t tests <<< "$selection" ;;
esac

# The tests strip types without checking them. Check our sources, not the
# installed declaration files, which the compiler still uses to type our code.
timeout --verbose --kill-after=1s "$limit" editor/node_modules/.bin/tsc -p editor --skipLibCheck --singleThreaded \
    --incremental --tsBuildInfoFile editor/node_modules/.cache/tests.tsbuildinfo

junit=$(mktemp "${TMPDIR:-/tmp}/proving-with-pipes-junit.XXXXXX")
trap 'rm -f -- "$junit"' EXIT
start=$(date +%s)
rc=0
"${unit[@]}" --test-reporter=spec --test-reporter-destination=stdout \
    --test-reporter=junit --test-reporter-destination="$junit" "${tests[@]}" || rc=$?
test-stats record --start "$start" --rc "$rc" --junit "$junit" || true

if [[ $rc == 0 && ${BOTS_RUN_SLOW:-} == 1 ]]; then
    node build-browser.mjs
    "${browser[@]}"
fi
exit "$rc"
