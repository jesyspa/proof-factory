# Proving with Pipes

A prototype for building Lean proofs and programs as factory machines: blocks wired together on nested zones, checked by a small dependent type checker and exported as Lean 4.

## Map

| directory | what it is |
| --- | --- |
| [core/](core/) | The logic: terms, the type checker, unification for implicit arguments, the Lean prelude signatures, the Lean printer, and the display printer both editors share. |
| [editor/](editor/) | The browser machine editor served at `/` and `/editor/`: workspace model, analysis, layout, themes, campaign jobs, the interface, a fuzzer and the end-to-end scripts. |
| [campaign/](campaign/) | A teaching campaign as JSON shifts, with the parser and elaborator for its reference solutions. |
| [next/](next/) | The editor at `/next/app/`, in TypeScript: the machine graph and the elaborator, decoupled from layout and drawing, and the browser app in `next/app/`. |

See [AGENTS.md](AGENTS.md) for contributor rules and [DESIGN.md](DESIGN.md) for design decisions.

## Running the editor

Build the browser modules with Node.js 26, then serve the repository root:

```sh
node build-browser.mjs
python3 -m http.server 8000
```

The build strips TypeScript types and writes browser modules into the ignored `editor/dist/` and `next/app/dist/` directories. Open <http://localhost:8000/editor/> or <http://localhost:8000/next/app/> for the new editor (add `?campaign=cub-fp-2026` for the link-only campaign). The playtest server serves the same paths and redirects `/` to `editor/`.

On its first load, the new editor marks as solved the jobs that the earlier editor's saved progress in the same browser lists as solved. Those jobs open on fresh boards, since the earlier editor's boards do not load.

## Hosting a playtest

Build the browser modules as above, then run the dependency-free server with Node.js 26:

```sh
HOST=127.0.0.1 PORT=8000 ORIGIN=https://playtest.example.org \
  DATA_DIR="$HOME/.proving-with-pipes-playtest" node playtest-server.mjs
```

Set `ORIGIN` to the public HTTPS origin and point a reverse proxy at the Node server; the server refuses to listen beyond localhost without `ORIGIN`. To listen on a Unix socket instead of `HOST` and `PORT`, set `SOCKET` to its absolute path; the server replaces a socket left by an earlier run and makes it group-readable and writable (mode 0660), so put it in a directory whose group is the proxy's. Set `TRUST_PROXY=1` behind the proxy so rate limits key on the client address the proxy appends to `X-Forwarded-For` (only in memory; never stored). Each client may send about 60 events at once, then one every 2 seconds, and 16 MiB per hour; all clients together 64 MiB at once, then 256 MiB per day. The server stops accepting events once `DATA_DIR` holds `MAX_STORAGE_MIB` (default 1024). Pages carry a Content-Security-Policy that blocks inline script. [listeners/proving-with-pipes/units/proving-with-pipes-playtest.service](listeners/proving-with-pipes/units/proving-with-pipes-playtest.service) is the unit and [listeners/proving-with-pipes/playtest-hardening.conf](listeners/proving-with-pipes/playtest-hardening.conf) is a systemd drop-in that sandboxes it. Allow request bodies up to 4 MiB and send playtesters to `/`. For local testing, omit `ORIGIN` and open `http://localhost:8000/`; tab capture requires HTTPS or localhost. Where supported, select the Proving with Pipes tab to capture it. If tab sharing is unavailable or declined, feedback uses an image of the board instead. Review and annotate the image before sending, or send text only if no image could be captured.

The server adds `<meta name="proving-with-pipes-playtest" content="enabled">` to both editors' pages, which turns on logging and feedback; each editor's Privacy notice lists the recorded fields. The editor at `/next/app/` sends only after the player acknowledges the notice. Its records carry `editor: "next"` and it counts Hint outcomes `highlight`, `apply`, and `output`; records without an `editor` are from the earlier editor at `/editor/`. A `level-attempt` event from the earlier editor carries `counters` with `hintPresses`, the number of Hint presses in the visit, and `hintActions`, a count per outcome that sums to `hintPresses`: `highlight` (first press, showing the next step), `preview` (second press, showing the result), `apply` (third press, making the change) and `output` (the fallback that only shows the floor output or an open socket). Campaigns that turn Hint off record none. The schema is `editor/playtest-schema.mjs`. Events go to `DATA_DIR/events.jsonl`, with submitted screenshots saved alongside as PNG files. Keep this directory private and decide when to delete the files. The app does not log IP addresses; review your proxy's access logs separately. Plain static hosting shows no feedback button and sends no playtest data.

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

The script replays each saved To Lean program in isolation and prints disagreements with their log line and job. Records without a complete program are skipped, and Lean’s `sorry` warning counts as an error. A job can also reject a program for a game rule that Lean does not check, such as a function computing the wrong answer. The exit status is 0 for agreement, 1 for disagreements, or 2 if any replay could not be checked. Run the script offline from the public server; submitted Lean text is untrusted code.

## Tests

The tests need Node.js 26 and Lean `leanprover/lean4:v4.33.0` through elan; they run Lean on the printed output.

```sh
node --test                                  # unit tests for core, editor, campaign and next
node build-browser.mjs                       # before running browser suites for either editor
node editor/e2e/draw.mjs [output-dir]        # draws two machines through the interface
node editor/e2e/campaign.mjs [output-dir]    # plays the first campaign jobs
node editor/e2e/workshop.mjs                 # the link-only campaign, and main jobs replayed through Hint
node editor/e2e/levels.mjs <output-dir>      # screenshots every job with its reference solution
node editor/e2e/history.mjs [output-dir]     # undo and redo
node editor/e2e/playtest.mjs                 # annotates and submits feedback to the playtest server
node next/e2e/playtest.mjs                   # checks the new editor's notice, records, and feedback
node editor/fuzz.mjs [runs] [steps] [seed]   # random edits; node --test runs a short one
node next/e2e/build.mjs [job-id ...]         # build every campaign reference by mouse and keyboard
node next/e2e/play.mjs                       # every job from its reference solution; sample jobs by mouse
node next/e2e/palette.mjs                    # palette shortcuts, Shift placing, choosing a layer by where a block goes
node next/e2e/problems.mjs                   # the Problems panel: status lines, sockets to wire, pressing an entry
node next/e2e/theme.mjs                      # the saved or preferred colour scheme shows while the campaign loads
node next/e2e/layer-range.mjs [output-dir]   # the visible-layer rail, stable board geometry, and revealing hidden targets
```

The end-to-end scripts need Playwright, installed in the project or globally, and the system Chromium; set `CHROMIUM` to use another browser binary. Each serves the repository itself.

See [LICENSE](LICENSE) for licensing.
