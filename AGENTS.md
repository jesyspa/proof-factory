# Working on Proving with Pipes

- Use [README.md](README.md#tests) to run the tests. Before landing, run `node --test`. The browser suites run nightly; run the ones that cover a UI change by hand when you need them, one suite at a time.
- Keep the fast suite under 5 s of CPU time (user plus system, across all processes), and each browser suite under 1 s from Chromium launch through shutdown. Add fast `*.cases.*` files to `proving-with-pipes.test.mjs`; register expensive sweeps with `nightlyTest` or add nightly-only files to `proving-with-pipes.nightly.mjs`. Browser suites check UI wiring on one or two small jobs; check campaign-wide properties without a browser.
- Use [campaign/README.md](campaign/README.md) to write campaign jobs.
- Keep playtest data, material from individual player sessions, and working material (explorations, mockups, concept art, review feedback, notes) out of git.
- State decisions directly in commits, comments and docs, without quoting or attributing remarks.
