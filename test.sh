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
# Browser smoke checks run nightly (BOTS_RUN_SLOW=1) or one at a time on
# request, with an existing build.
browser=(timeout --kill-after=1s 60s node)
if [[ ${1:-} == --browser ]]; then
    shift
    if [[ $# != 1 || ! ${1:-} =~ ^(next|editor)/e2e/[a-z-]+\.mjs$ || ! -f ${1:-} ]]; then
        echo 'Usage: ./test.sh --browser {next,editor}/e2e/<suite>.mjs' >&2
        exit 2
    fi
    exec "${browser[@]}" "$1"
fi

unit=(timeout --kill-after=1s 120s node --no-opt --test --test-concurrency=8)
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

if [[ ${BOTS_RUN_SLOW:-} == 1 ]]; then
    "${unit[@]}" proving-with-pipes.nightly.mjs || rc=$?
    node build-browser.mjs || rc=1
    for suite in next/e2e/*.mjs editor/e2e/*.mjs; do
        case ${suite##*/} in browser.mjs | helpers.mjs) continue ;; esac
        echo "# browser suite $suite"
        "${browser[@]}" "$suite" || { echo "# FAILED $suite"; rc=1; }
    done
fi
exit "$rc"
