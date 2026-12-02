# Working on Proving with Pipes

Use this when changing anything in this repository. The README files hold the details: `README.md` for running and testing, `core/README.md`, `editor/README.md` and `next/README.md` for the code, and `campaign/README.md` for writing campaign jobs.

## What the repository holds

Commit code, campaign files, tests, and the docs needed to work on them. Keep design explorations, concept art, mockups, review feedback and working notes outside the repository; `.gitignore` lists the directories they used to occupy.

- Never quote people or attribute remarks to them in commits, comments or docs. State a decision as the rule it sets.
- Never commit playtest data or anything taken from individual players' sessions.

## Rules the code keeps

- The display knows nothing about what a constant means. There are two exceptions, and both live only in `core/notation.mjs`: `blockLabel` shows `Nat.add`, `Nat.mul`, `Nat.le` and `Nat.lt` as their operators on blocks, and `termName` shows `Nat.zero` as `0` in terms.
- Statements show as written. A floor's inputs come from the statement's explicit binders only, and `¬p` stays `¬p`.
- Socket labels show only types, after substituting what is already wired. A type that depends on an unwired input shows a hole.

## Checks

Run `node --test` before landing any change, and run the browser suites in `README.md` § Tests that cover the parts you changed.
