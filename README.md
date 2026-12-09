# Proving with Pipes

A prototype for building Lean proofs and programs as factory machines: blocks joined by pipes on nested zones, checked by a small dependent type checker and exported as Lean 4.

## Map

| directory | what it is |
| --- | --- |
| [core/](core/) | Terms, type checking, unification, the Lean prelude signatures, and printers for Lean and board labels. |
| [campaign/](campaign/) | Campaign topics as JSON, with the parser and elaborator for reference solutions. |
| [editor/](editor/) | The machine graph and elaborator in TypeScript, with the browser editor in `editor/app/`. |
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

### Deploying

The public site (https://lean.jesyspa.dev) deploys through the host's deploy-handler. After landing on `main`, run:

```sh
ssh hostbot@jesyspa.dev /opt/bots/bin/host-deploy request jesyspa/proving-with-pipes
```

The handler runs `./test.sh` and then [deploy.sh](deploy.sh), and the host reinstalls and restarts `proving-with-pipes-playtest.service`. Playtest data stays in `~/apps/proving-with-pipes-data`. Change the unit or its hardening in `listeners/proving-with-pipes/`, never on the host.

## Tests

The tests need Node.js 26 and Lean `leanprover/lean4:v4.33.0` through elan; `./worktree-setup.sh` installs the editor's dependencies.

- `./test.sh` type-checks the editor and runs the fast suite, failing a hung run within 20 s; `./test.sh editor/level.cases.ts` reruns one file.
- `BOTS_RUN_SLOW=1 ./test.sh` adds the campaign sweeps, fuzzing and the browser smoke test.
- `./test.sh --browser` builds the browser modules and runs only the smoke test. It needs Playwright and system Chromium, or `CHROMIUM` set to a browser binary.

The pre-push hook runs the fast suite. Scope and timing rules for tests are in [AGENTS.md](AGENTS.md).

See [LICENSE](LICENSE) for licensing.
