# Working on Proving with Pipes

- The browser editor lives in `editor/app/` and is served at `/editor/`. Use [README.md](README.md#running-the-editor) to build and serve it locally.
- Use [README.md](README.md#tests) to run the tests. Before landing, run `node --test` and, after changing TypeScript, `npm run typecheck` in `editor/`: the tests strip types without checking them. Run the nightly browser smoke test by hand to verify UI changes.
- Keep the fast suite under 5 s of CPU time (user plus system, across all processes) and the CPU time of Chromium's processes, across all browser suites, under about 5 s; the point is to keep browser tests few. Add fast `*.cases.*` files to `proving-with-pipes.test.mjs`; register expensive sweeps with `nightlyTest`. Use the shared browser smoke test for UI wiring and test campaign-wide properties without a browser.
- Tests never assert the verbatim text players see: messages, labels, headings, captions, hints, problem-list entries and Lean notes. Assert behaviour (refused, present, counted, error kind). A lookup that finds an element by its name may stay if it asserts nothing about the text.
- Render screenshots and mockups of the game in light mode.
- Use a browser, beyond running the browser smoke test, only when the task is visual design, and drive it from a cheap model such as Haiku rather than from Opus. Check everything else, campaign content included, with the test suites and the Lean sweep.
- Play through the campaign, whole or by topic, only when the operator asks for it.
- Use [campaign/README.md](campaign/README.md) to write campaign levels.
- Keep playtest data, material from individual player sessions, and working material (explorations, mockups, concept art, review feedback, notes) out of git.
- State decisions directly in commits, comments and docs, without quoting or attributing remarks.
- The repo is public. Never commit the operator's words: no quotes and no "the operator said", in commit messages too. Restate agreed decisions as plain design rules.
