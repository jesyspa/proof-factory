# Proving with Pipes

A prototype for building Lean proofs and programs as factory machines: blocks wired together on nested zones, checked by a small dependent type checker and exported as Lean 4.

## Map

| directory | what it is |
| --- | --- |
| [core/](core/) | The logic: terms, the type checker, unification for implicit arguments, the Lean prelude signatures, the Lean printer, and the display printer both editors share. |
| [editor/](editor/) | The browser machine editor: workspace model, analysis, layout, themes, campaign jobs, the interface, a fuzzer and the end-to-end scripts. |
| [campaign/](campaign/) | A teaching campaign as JSON shifts, with the parser and elaborator for its reference solutions. |
| [next/](next/) | The rewrite's non-visual base in TypeScript: the machine graph and the elaborator, decoupled from layout and drawing. |

See [AGENTS.md](AGENTS.md) for contributor rules and [DESIGN.md](DESIGN.md) for design decisions.

## Running the editor

The editor is plain ES modules, which browsers do not load from `file://`, so serve the repository root:

```sh
python3 -m http.server 8000
```

Then open <http://localhost:8000/editor/>.

The new editor in `next/app/` is TypeScript, so it needs one build step first, which strips the types into the ignored `next/app/dist/`:

```sh
node next/app/build.mjs
```

Then open <http://localhost:8000/next/app/> (add `?campaign=cub-fp-2026` for the link-only campaign). The playtest server below serves it at the same path once it is built; it sends no playtest data by default, and `/` still leads to `editor/`.

## Hosting a playtest

Run the dependency-free server with Node.js 20 or later:

```sh
HOST=127.0.0.1 PORT=8000 ORIGIN=https://playtest.example.org \
  DATA_DIR="$HOME/.proving-with-pipes-playtest" node playtest-server.mjs
```

Set `ORIGIN` to the public HTTPS origin and point a reverse proxy at the Node server; the server refuses to listen beyond localhost without `ORIGIN`. To listen on a Unix socket instead of `HOST` and `PORT`, set `SOCKET` to its absolute path; the server replaces a socket left by an earlier run and makes it group-readable and writable (mode 0660), so put it in a directory whose group is the proxy's. Set `TRUST_PROXY=1` behind the proxy so rate limits key on the client address the proxy appends to `X-Forwarded-For` (only in memory; never stored). Each client may send about 60 events at once, then one every 2 seconds, and 16 MiB per hour; all clients together 64 MiB at once, then 256 MiB per day. The server stops accepting events once `DATA_DIR` holds `MAX_STORAGE_MIB` (default 1024). Pages carry a Content-Security-Policy that blocks inline script. [listeners/proving-with-pipes/units/proving-with-pipes-playtest.service](listeners/proving-with-pipes/units/proving-with-pipes-playtest.service) is the unit and [listeners/proving-with-pipes/playtest-hardening.conf](listeners/proving-with-pipes/playtest-hardening.conf) is a systemd drop-in that sandboxes it. Allow request bodies up to 4 MiB and send playtesters to `/editor/`. For local testing, omit `ORIGIN` and open `http://localhost:8000/editor/`; tab capture requires HTTPS or localhost. Where supported, select the Proving with Pipes tab to capture it. If tab sharing is unavailable or declined, feedback uses an image of the board instead. Review and annotate the image before sending, or send text only if no image could be captured.

The editor's Privacy notice lists the recorded fields. A `level-attempt` event carries `counters` with `hintPresses`, the number of Hint presses in the visit, and `hintActions`, a count per outcome that sums to `hintPresses`: `highlight` (first press, showing the next step), `preview` (second press, showing the result), `apply` (third press, making the change) and `output` (the fallback that only shows the floor output or an open socket). Campaigns that turn Hint off record none. The schema is `editor/playtest-schema.mjs`. Events go to `DATA_DIR/events.jsonl`, with submitted screenshots saved alongside as PNG files. Keep this directory private and decide when to delete the files. The app does not log IP addresses; review your proxy's access logs separately. Plain static hosting shows no feedback button and sends no playtest data.

### Deploying

The public site (https://lean.jesyspa.dev) deploys through the host's deploy-handler. After landing on `main`, run:

```sh
ssh hostbot@jesyspa.dev /opt/bots/bin/host-deploy request jesyspa/proving-with-pipes
```

The handler fast-forwards `~/deployments/proving-with-pipes`, runs `./test.sh`, then [deploy.sh](deploy.sh), which publishes the built app as `/opt/bots/lib/proving-with-pipes` and the kit in `listeners/proving-with-pipes/`. The host user's updater reinstalls the kit, which installs the unit and drop-in and restarts `proving-with-pipes-playtest.service`. Playtest data stays in `~/apps/proving-with-pipes-data`, outside every release. Change the unit or its hardening in the kit, never on the host. First-time setup on a host is `setup-listener proving-with-pipes` as the host user.

To enable logging and feedback in the new editor, build it and serve `/next/app/` from a local playtest server with `<meta name="proving-with-pipes-playtest" content="enabled">` in that page's head. The server's built-in switch only enables the old editor; the new page leaves the tag out. The new editor sends only after the player acknowledges the notice. Its records carry `editor: "next"`; records without an `editor` are from the old editor. The new editor counts Hint outcomes `highlight`, `apply`, and `output`.

### Comparing playtests with Lean

On a Linux analysis machine with `bwrap` (Bubblewrap), `prlimit`, unprivileged user namespaces, and the Lean toolchain listed below, run:

```sh
node compare-playtest-lean.mjs /path/to/events.jsonl
```

The script replays each saved To Lean program in isolation and prints disagreements with their log line and job. Records without a complete program are skipped, and Lean’s `sorry` warning counts as an error. A job can also reject a program for a game rule that Lean does not check, such as a function computing the wrong answer. The exit status is 0 for agreement, 1 for disagreements, or 2 if any replay could not be checked. Run the script offline from the public server; submitted Lean text is untrusted code.

## Tests

The tests need Node and Lean `leanprover/lean4:v4.33.0` through elan; they run Lean on the printed output.

```sh
node --test                                  # unit tests for core, editor and campaign
node editor/e2e/draw.mjs [output-dir]        # draws two machines through the interface
node editor/e2e/campaign.mjs [output-dir]    # plays the first campaign jobs
node editor/e2e/workshop.mjs                 # the link-only campaign, and main jobs replayed through Hint
node editor/e2e/levels.mjs <output-dir>      # screenshots every job with its reference solution
node editor/e2e/history.mjs [output-dir]     # undo and redo
node editor/e2e/playtest.mjs                 # annotates and submits feedback to the playtest server
node next/e2e/playtest.mjs                   # checks the new editor's notice, records, and feedback (build first)
node editor/fuzz.mjs [runs] [steps] [seed]   # random edits; node --test runs a short one
node next/app/build.mjs                      # before the next/ scripts below
node next/e2e/play.mjs                       # every job from its reference solution; sample jobs by mouse
node next/e2e/views.mjs                      # zoom tiers and heights in one room, light and dark, undo, text size
node next/e2e/routes.mjs                     # result services, wire previews and picking at Fit and normal scale
node next/e2e/docking.mjs                    # docking a wire
node next/e2e/palette.mjs                    # palette shortcuts, Shift placing, raising/lowering while carrying
node next/e2e/problems.mjs                   # the Problems panel: status lines, sockets to wire, pressing an entry
```

The end-to-end scripts need Playwright, installed in the project or globally, and the system Chromium; set `CHROMIUM` to use another browser binary. Each serves the repository itself.

See [LICENSE](LICENSE) for licensing.
