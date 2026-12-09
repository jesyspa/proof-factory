# Proving with Pipes

A prototype for building Lean proofs and programs as factory machines: blocks wired together on nested zones, checked by a small dependent type checker and exported as Lean 4.

## Map

| directory | what it is |
| --- | --- |
| [core/](core/) | Terms, type checking, unification, the Lean prelude signatures, and printers for Lean and board labels. |
| [campaign/](campaign/) | Campaign topics as JSON, with the parser and elaborator for reference solutions. |
| [editor/](editor/) | The machine graph and elaborator in TypeScript, with the browser editor in `editor/app/`. |
| [playtest/](playtest/) | Feedback and playtest recording in the browser, and the shared event schema. |

See [AGENTS.md](AGENTS.md) for contributor rules and [DESIGN.md](DESIGN.md) for design decisions.

## Running the editor

Build the browser modules and start the local server with Node.js 26:

```sh
node build-browser.mjs
node author-server.mjs   # --port 8010, --data-dir ~/.local/share/proving-with-pipes/local-playtest
```

It serves the game at <http://127.0.0.1:8010/editor/> and the campaign editor at <http://127.0.0.1:8010/author/>, both from this working tree. `/` and `/next/app/` redirect to the game with the query string intact. The browser build writes modules and their assets to `editor/app/dist/`. The local server lets the player open any topic and level without solving earlier ones: it adds `<meta name="proving-with-pipes-free-play">` to the game page, which `playtest-server.mjs` never does. The map still marks topics complete, in progress, open or locked from the saved progress. Add `?campaign=classic` to play the earlier [campaign](campaign/README.md).

The game always offers Send feedback. Feedback and other playtest events are recorded as the [playtest server](#hosting-a-playtest) records them, in `--data-dir` (default `local-playtest` beside the authoring directory, `~/.local/share/proving-with-pipes/local-playtest`); import them into the campaign editor with `node campaign/import-feedback.mjs <events.jsonl>`.

On first load, the editor imports solved marks from the earlier editor's progress on the same origin. Imported levels open on fresh boards.

## Authoring

Open the campaign editor at <http://127.0.0.1:8010/author/>. Its pages and boards take their light or dark colours as the game does, when they load. The server listens on 127.0.0.1 only and saves topic files through `PUT /author/api/file/campaign/<name>.json`. A save is written only if the topic passes what the tests check of a topic: it parses and builds, its scenes elaborate, every reference solution type-checks and completes its level, and the writing and palette rules in `campaign/lints.mjs` hold. A save from a page loaded before the file last changed is refused. Saving also refreshes the manifest outlines, and changes the working tree and nothing else.

The level screen lists the topics of the main campaign in play order, then those only the classic or student campaign has. Drag a level or scene to move it within its topic. The bar compares the working tree with `origin/main` as of the last fetch.

Levels and scenes are added, deleted and renamed from their forms. Renaming a level also rewrites the scene anchors, palettes and terms that name it, and comments move with it at the next save. Players' progress is stored by level id, so a renamed level reads as unsolved. A level named in `campaign/behavior.mjs` or `behavior-goals.mjs` can only be renamed or deleted in code. A save that removes something with comments on it asks before discarding them.

Edit starting board opens the level on the game's own board. Start writes what is on it to the level as `start`, with `startingBlocks` for single loose blocks, or as wired `startingBlocks` when a term cannot say it; Solution and Player view only look. The checkboxes set `highlights`. Layout is not saved. Select a port, block or zone and press C to comment on it; its numbered pin stays on the element however the board is laid out.

The right pane holds the [comments](campaign/README.md#authoring-comments) on the selection. To comment on a field, click its label (or press Esc in it) and press C. Send to agent queues the ticked open comments; imported playtest feedback starts unticked. Review shows a playtest comment’s screenshot and board until they expire; a board too large or slow to draw is left out, and one from the retired editor is only noted.

A scene opens its beat in the player's 16:9 frame above a filmstrip: drag to reorder, + adds. Clicking something on the preview's board toggles it in `focus`. The player runs `play`. Play scene opens the game's player on the unsaved draft.

Review lists every comment by state. For one an agent has resolved it shows the commits, each changed topic field before and after, other changes as a patch, and the anchored board before and after (drawn by this checkout's renderer). Accept (A) records the approval in the comment log and changes nothing else; the agent that resolved the comment then [lands it](campaign/README.md#authoring-comments), and replies if it cannot. R replies, which sends unlanded work back to the agent, and O opens the level. Discard closes the comment and leaves the agent's branch.

## Hosting a playtest

The public site runs `playtest-server.mjs`, which serves only the game. Build the browser modules as above, then run it with Node.js 26:

```sh
HOST=127.0.0.1 PORT=8000 ORIGIN=https://playtest.example.org \
  DATA_DIR=/path/to/private/dir node playtest-server.mjs
```

Set `ORIGIN` to the public HTTPS origin and point a reverse proxy at the Node server; the server refuses to listen beyond localhost without `ORIGIN`. To listen on a Unix socket instead of `HOST` and `PORT`, set `SOCKET` to its absolute path; the server replaces a socket left by an earlier run and makes it group-readable and writable (mode 0660), so put it in a directory whose group is the proxy's. Set `TRUST_PROXY=1` behind the proxy so rate limits key on the client address the proxy appends to `X-Forwarded-For` (only in memory; never stored). Each client may send about 60 events at once, then one every 2 seconds, and 16 MiB per hour; all clients together 64 MiB at once, then 256 MiB per day. The server stops accepting events once `DATA_DIR` holds `MAX_STORAGE_MIB` (default 1024). Pages carry a Content-Security-Policy that blocks inline script. [listeners/proving-with-pipes/units/proving-with-pipes-playtest.service](listeners/proving-with-pipes/units/proving-with-pipes-playtest.service) is the unit and [listeners/proving-with-pipes/playtest-hardening.conf](listeners/proving-with-pipes/playtest-hardening.conf) is a systemd drop-in that sandboxes it. Allow request bodies up to 4 MiB and send playtesters to `/editor/`. For local testing, omit `ORIGIN`; tab capture requires HTTPS or localhost. Where supported, select the Proving with Pipes tab to capture it. If tab sharing is unavailable or declined, feedback uses an image the page draws of itself instead. Review and annotate the image before sending, or send text only if no image could be captured.

The server enables logging and feedback with the `proving-with-pipes-playtest` meta tag. Feedback can be sent from the first screen; the editor sends other events only after the player acknowledges the Privacy notice, which lists the recorded fields. Events carry `editor: "next"`; the schema is in `playtest/playtest-schema.mjs`. `DATA_DIR` is required; the server refuses to start without it. Events go to `DATA_DIR/events.jsonl`, with submitted screenshots saved alongside as PNG files. Keep this directory private and decide when to delete the files. The app does not log IP addresses; review your proxy's access logs separately.

### Deploying

The public site (https://lean.jesyspa.dev) deploys through the host's deploy-handler. After landing on `main`, run:

```sh
ssh hostbot@jesyspa.dev /opt/bots/bin/host-deploy request jesyspa/proving-with-pipes
```

The handler fast-forwards `~/deployments/proving-with-pipes`, runs `./test.sh`, then [deploy.sh](deploy.sh), which publishes the built app as `/opt/bots/lib/proving-with-pipes` and the kit in `listeners/proving-with-pipes/`. The host user's updater reinstalls the kit, which installs the unit and drop-in and restarts `proving-with-pipes-playtest.service`. Playtest data stays in `~/apps/proving-with-pipes-data`, outside every release. Change the unit or its hardening in the kit, never on the host. First-time setup on a host is `setup-listener proving-with-pipes` as the host user.

### Comparing playtests with Lean

On a Linux analysis machine with `bwrap` (Bubblewrap), `prlimit`, unprivileged user namespaces, and the Lean toolchain listed below, run:

```sh
node compare-playtest-lean.mjs /path/to/events.jsonl
```

The script replays each saved To Lean program in isolation and prints disagreements with their log line and level. Records without a complete program are skipped, and Lean’s `sorry` warning counts as an error. A level can also reject a program for a game rule that Lean does not check, such as a function computing the wrong answer. The exit status is 0 for agreement, 1 for disagreements, or 2 if any replay could not be checked. Run the script offline from the public server; submitted Lean text is untrusted code.

## Tests

Run `./test.sh` (or `node --test`) for the fast suite. `proving-with-pipes.test.mjs` imports the `*.cases.*` files into one process, sharing fixtures and batching the Lean checks. `./worktree-setup.sh` installs the editor's dependencies. The pre-push hook, declared in `.pre-commit-config.yaml` and installed by the host into the shared hooks dir, runs `./pre-push-suite.sh` (the fast suite with `GIT_*` cleared) and refuses the push on failure; run `pre-commit install` once if the host has not. To rerun a file, use `./test.sh editor/level.cases.ts`. The tests need Node.js 26 and Lean `leanprover/lean4:v4.33.0` through elan.

Run `BOTS_RUN_SLOW=1 ./test.sh` to include campaign sweeps, fuzzing, and the browser smoke test. Set the same variable when rerunning a file with nightly cases. Use `node editor/fuzz.ts [runs] [edits] [seed]` for a longer manual fuzz session.

The browser smoke test opens the retired student campaign link, follows its button to the main campaign, acknowledges the notice and sends feedback over the opening scene, skips and replays it, solves one level, moves the layer range, and checks that the feedback reaches disk. To build the browser modules and run it by itself, use `./test.sh --browser`.

Install Playwright in the project or globally and use system Chromium, or set `CHROMIUM` to another browser binary. Scope and timing rules are in [AGENTS.md](AGENTS.md).

See [LICENSE](LICENSE) for licensing.
