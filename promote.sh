#!/usr/bin/env bash
# Promote a commit on origin/dev to main: list what main would gain, test that
# commit in a temporary worktree, and fast-forward origin/main to it. With
# --dry-run, stop before pushing.
set -euo pipefail

usage() {
    echo 'Usage: ./promote.sh [--dry-run] <commit>' >&2
    exit 2
}
refuse() {
    echo "promote: $*" >&2
    exit 1
}

dry_run=0
commit=
for arg; do
    case "$arg" in
        --dry-run) dry_run=1 ;;
        -*) usage ;;
        *) [[ -z $commit ]] || usage; commit=$arg ;;
    esac
done
[[ -n $commit ]] || usage

# BOTS_TEST_KIND narrows the suite, and GIT_ variables can point git elsewhere.
unset BOTS_TEST_KIND
while IFS= read -r var; do unset "$var"; done < <(git rev-parse --local-env-vars)
cd "$(dirname "$0")"

fetch() {
    git fetch --quiet origin \
        "+refs/heads/main:refs/remotes/origin/main" \
        "+refs/heads/dev:refs/remotes/origin/dev"
}
fetch
sha=$(git rev-parse --verify --quiet "$commit^{commit}") || refuse "no such commit: $commit"
base=$(git rev-parse --verify origin/main)
git merge-base --is-ancestor "$sha" origin/dev || refuse "$sha is not on origin/dev"
git merge-base --is-ancestor "$base" "$sha" || refuse "origin/main ($base) is not an ancestor of $sha"
[[ $sha != "$base" ]] || refuse "origin/main is already at $sha"

echo "main $base would gain:"
git --no-pager log --format='%H %an: %s' "$base..$sha"

scratch=$(mktemp -d "${TMPDIR:-/tmp}/proving-with-pipes-promote.XXXXXX")
tree=$scratch/tree
cleanup() {
    [[ ! -e $tree ]] || git worktree remove --force "$tree"
    rmdir "$scratch"
}
trap cleanup EXIT
git worktree add --quiet --detach "$tree" "$sha"
# Chained, because set -e is off inside a subshell followed by ||.
(cd "$tree" && ./worktree-setup.sh && ./test.sh && ./test.sh --browser) ||
    refuse "tests failed on $sha"
echo "tests passed on $sha"

if (( dry_run )); then
    echo "dry run, not pushed; run './promote.sh $sha' to promote"
    exit 0
fi
fetch
now=$(git rev-parse --verify origin/main)
[[ $now == "$base" ]] || refuse "origin/main moved from $base to $now"
# No force: the remote rejects anything but a fast-forward.
git push origin "$sha:refs/heads/main"
echo "main is now $sha"
