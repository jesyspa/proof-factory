# Working on Proving with Pipes

- The browser editor lives in `editor/app/` and is served at `/editor/`. Use [README.md](README.md#running-the-editor) to build and serve it locally.
- Use [editor/README.md](editor/README.md#principles-for-the-look-and-interface) when changing how the board looks or responds to the player.
- Use [README.md](README.md#tests) to run the tests. Before landing, run `node --test` and, after changing TypeScript, `npm run typecheck` in `editor/`: the tests strip types without checking them. Run the nightly browser smoke test by hand to verify UI changes.
- Keep the fast suite under 5 s of CPU time (user plus system, across all processes) and the CPU time of Chromium's processes, across all browser suites, under about 5 s; the point is to keep browser tests few. Add fast `*.cases.*` files to `proving-with-pipes.test.mjs`; register expensive sweeps with `nightlyTest`. Use the shared browser smoke test for UI wiring. Test properties of the whole campaign, without a browser, rather than of single levels, because levels change often.
- Tests never assert the verbatim text players see: messages, labels, headings, captions, hints, problem-list entries and Lean notes. Assert behavior (refused, present, counted, error kind). A lookup that finds an element by its name may stay if it asserts nothing about the text.
- Render screenshots and mockups of the game in light mode.
- Promote `dev` to `main`, which deploys to playtest, only with the promotion script, `./promote.sh <commit>`, which updates `main` once the tests pass; `--dry-run` stops before the push. Promoting needs the operator's approval of that specific commit.
- Use a browser, beyond running the browser smoke test, only when the task is visual design, and drive it from a cheap model such as Haiku rather than from Opus. Check everything else, campaign content included, with the test suites and the Lean sweep.
- Play through the campaign, whole or by topic, only when the operator asks for it.
- Use [campaign/README.md](campaign/README.md) to write campaign levels.
- Agree a design with the operator before building a new topic or changing how the game looks or plays: give an overview before the details, mock up visible changes, and present the real choices with their trade-offs, because work built on an unsettled design gets redone.
- Show the operator a design or a batch of work once, on one review page with small images and the items grouped by category, and turn the answers into fixes and principles in one pass, because each extra round of review costs the operator's time.
- Keep work on campaign content and work on the editor's look in separate tasks and commits, so that each can be reviewed and reverted on its own.
- Keep playtest data, material from individual player sessions, and working material (explorations, mockups, concept art, review feedback, notes) out of git.
- State decisions directly in commits, comments and docs, without quoting or attributing remarks.
- The repo is public. Never commit the operator's words: no quotes and no "the operator said", in commit messages too. Restate agreed decisions as plain design rules.
