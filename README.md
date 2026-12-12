# Proving with Pipes

A prototype for building Lean proofs and programs on boards: blocks joined by pipes on nested zones, checked by a small dependent type checker and exported as Lean 4.

## Map

| directory | what it is |
| --- | --- |
| [core/](core/) | Terms, type checking, unification, the Lean prelude signatures, and printers for Lean and board labels. |
| [campaign/](campaign/) | Campaign topics as JSON, with the parser and elaborator for reference solutions. |
| [editor/](editor/) | The board graph and elaborator in TypeScript, with the browser editor in `editor/app/`. |
| [playtest/](playtest/) | Feedback and playtest recording in the browser, and the shared event schema. |

See [AGENTS.md](AGENTS.md) for contributor rules.

## Running the editor

Build the browser modules and start the local server with Node.js 26:

```sh
node build-browser.mjs
node author-server.mjs   # --port 8010, --data-dir ~/.local/share/proving-with-pipes/local-playtest
```

It serves the game at <http://127.0.0.1:8010/editor/> and the campaign editor at <http://127.0.0.1:8010/author/>, both from this working tree, with every topic and level open. Feedback sent from the game is stored in `--data-dir`; import it into the campaign editor with `node campaign/import-feedback.mjs <events.jsonl>`.

## Authoring

The campaign editor saves topic files in `campaign/` and refuses a save that would fail the campaign tests. [campaign/README.md](campaign/README.md) describes the topic format, the writing rules and the comment workflow.

## Hosting a playtest

The public site runs `playtest-server.mjs`, which serves only the game. Build the browser modules as above, then run:

```sh
HOST=127.0.0.1 PORT=8000 ORIGIN=https://playtest.example.org \
  DATA_DIR=/path/to/private/dir node playtest-server.mjs
```

- `DATA_DIR` (required) receives `events.jsonl` and feedback screenshots. Keep it private.
- `ORIGIN` is the public HTTPS origin; without it the server listens only on localhost.
- `SOCKET` listens on a Unix socket instead of `HOST` and `PORT`.
- `TRUST_PROXY=1` takes the client address from `X-Forwarded-For` for rate limits.
- `MAX_STORAGE_MIB` (default 1024) caps what `DATA_DIR` may hold.

Put a reverse proxy in front that allows request bodies up to 4 MiB. The systemd unit and its hardening drop-in are in [listeners/proving-with-pipes/](listeners/proving-with-pipes/).

## Tests

The tests need Node.js 26. Run `./worktree-setup.sh` to install the editor's dependencies. Only `--check-lean` needs Lean `leanprover/lean4:v4.33.0` through elan.

- `./test.sh` runs TypeScript's incremental checker and the fast suite, including the server, gameplay and the game's own proof checker. Budget: 5 seconds.
- `BOTS_RUN_SLOW=1 ./test.sh` also checks the campaign and board exports locally, then builds and runs the browser smoke test. Budget: 15 seconds, including the browser build and smoke. Promotion runs this command once. Neither command starts Lean.
- `./test.sh --check-lean` adds compiler checks to the fast suite. Use `BOTS_RUN_SLOW=1 ./test.sh --check-lean` to add them to the nightly suite, or put the flag before paths for a targeted run, e.g. `./test.sh --check-lean editor/lean-agreement.cases.ts`.
- To compare random board edits with Lean, run `node editor/fuzz.ts --check-lean [runs] [edits] [seed]` separately.
- For a campaign edit, run `PIPES_ALL_LAYOUTS=1 BOTS_RUN_SLOW=1 ./test.sh campaign/campaign.cases.mjs editor/campaign.cases.ts editor/level.cases.ts`. This checks all chapters without launching the browser. It also checks room for the solution on every board. Nightly checks every start and solution, but only measures room on boards with supplied blocks or block-only blueprints.
- For a targeted rerun, use `./test.sh editor/gameplay.cases.ts` or `BOTS_RUN_SLOW=1 ./test.sh editor/level.cases.ts`. With paths or Node test flags, the script runs only the requested tests without type-checking or browser smoke. Set `BOTS_RUN_SLOW=1` if the tests are nightly.
- `./test.sh --browser` builds the browser modules and runs only the smoke test. Both browser commands need Playwright and system Chromium, or `CHROMIUM` set to a Chromium binary.

### Campaign exports

The fast suite compares each chapter’s exported reference solutions with a checked-in `.lean` file under `test-support/lean/`. These files are called goldens. Only changes to the exported program need a new golden.

For an intentional change, run `node test-support/lean-goldens.ts --update`. It prints the paths it wrote and does not delete files. Review the diff, remove obsolete goldens if you renamed or deleted a chapter, and check the changed files with Lean before committing them. For example:

```sh
./test.sh --check-lean test-support/lean/products.lean test-support/lean/sums.lean
```

This checks that each file matches the current export and that Lean accepts it on its own.

### Timing

The budgets cover both elapsed time and total CPU time (user plus system across child processes). Measure complete runs with `time ./test.sh` and `time BOTS_RUN_SLOW=1 ./test.sh` in Bash. See [AGENTS.md](AGENTS.md) for what belongs in each suite.

See [LICENSE](LICENSE) for licensing.
