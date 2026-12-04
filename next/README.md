# next/

The rewrite, in TypeScript: the machine graph and the elaborator that turns a machine into a core definition, the job layer, and the editor in `app/`. Outside `app/` nothing lays out or draws. It imports `core/` and `campaign/` as they are. Modules marked `// @ts-check` are type checked strictly from their own JSDoc. That is every module in `core/` and `campaign/` except `campaign/solution.mjs`, whose JSDoc types its parsed syntax without checking its body; `core/term-types.d.mts` declares the term shapes. `tsconfig.json` names `core/unify.mjs` and `core/lean-tactics.mjs` explicitly, so that `npm run typecheck` checks them even though nothing in `next/` imports them.

Node 26 runs the `.ts` files directly. From `next/`:

```sh
npm install         # TypeScript, for type checking only
npm run typecheck   # tsc
node --test         # needs Lean leanprover/lean4:v4.33.0 through elan
```

Write erasable TypeScript only (no enums, namespaces or parameter properties): Node strips the types and runs the rest.

| file | what it is |
| --- | --- |
| `graph.ts` | The graph model: nodes, zone nesting, wires, blueprint flags. Ports are structured values (`{ kind: 'arg', index: 0 }`); `portKey` gives a string for maps. Geometry lives in a separate `Layout` keyed by node id. |
| `import.ts` | Core terms to a machine, without layout; `importChapter` makes a campaign chapter one workspace of its reference solutions. |
| `metas.ts` | Metavariables with local contexts, and unification: Miller patterns with pruning, Match motives by abstracting the discriminants, and a constant approximation as a last resort. `Metas.show` writes a term for labels and messages through `core/show.mjs`, with unsolved metavariables as `?`. |
| `elaborate.ts` | `elaborateMachine(core, machine)`: per-socket expected types, filled inputs, errors on the wire, socket or node at fault, `mentions` (which ports' values each port's type mentions), and the definition. |
| `workspace.ts` | `elaborateWorkspace`: machines in order, each a constant to later ones, printed as one Lean program; a rejected last machine as `rejectedLean`. |
| `level.ts` | `Shift`: a campaign chapter's jobs on the machine model. A job has a machine with its statement locked; `workspace` puts earlier jobs it uses first; `solved` checks the machine's type against the reference solution's and, for a definition, the [campaign's behavioral cases](../campaign/README.md#behavioral-cases). Map and bind zones are found here (`zones`). |
| `edit.ts` | The edits a player makes: add a block, wire, delete, blueprint a socket, add or rename an input, and `syncArms`, which gives each Match an arm per constructor of its scrutinee's family. Each returns the reason it refuses, or nothing. |
| `campaign.ts` | The campaign chapters as workspaces. The authoring format and its parsers are `campaign/schema.mjs`, and the Node reader is `campaign/read.mjs`. |
| `fuzz.ts` | Random edits to the campaign solutions; checks that Lean accepts what the elaborator accepts and rejects what it rejects. `node fuzz.ts [runs] [edits] [seed]`; `fuzz.test.ts` runs a short one. A rejection counts only when a fault is in a block the definition uses, is not an unwired input whose value inference found, and is not in a wired motive or index, which the Lean printer leaves out. |

## The editor (`app/`)

Browsers cannot load `.ts`, so `node next/app/build.mjs` strips the types from what `app/main.ts` imports into `app/dist/` (ignored), and the repository root is the web root: <http://localhost:8000/next/app/>.

| file | what it is |
| --- | --- |
| `state.ts`, `board.ts`, `history.ts` | `Game` checks the machine and builds a scene using its presentation. Each edit copies the board, including parent-relative positions, docked wire IDs, and decks, as one undo step. Progress and boards are in `localStorage` under `proving-with-pipes-next:`. |
| `decks.ts` | The heights in [the board presentation rules](../design/display.md#heights). The presentation stores each block's deck. `assignDecks` takes those, derives the rest (the statement's blocks, and blocks of a board saved without decks, stand on the deck of what they feed), sets socket decks relative to their block from `Elaboration.mentions`, and puts an input on the highest deck it is used on. `wireFault` says why a wire cannot join two decks: an edit that adds one is refused, and one that a later edit causes is a Problem and keeps the job unsolved. |
| `layout.ts` | The scene. Flow runs top to bottom: a block's sockets on its top edge and its outlet at the bottom, a Build's function on its left, a blueprint's outlet on its right. A zone's inputs enter through its top wall or the front of a terrace step, with the type slot on the left. The result leaves through the bottom wall. Blocks stand in dependency order, and the blocks that build an input's type stand above its type slot on the terrace. |
| `routing.ts` | Orthogonal wires through the gutters: the shortest path with fewest bends that keeps clear of every block holding something on the wire's deck, with parallel lanes where wires from different outlets share a gutter. |
| `camera.ts`, `render/` | Zoom around the pointer, and the SVG for the scene. See the [board presentation rules](../design/display.md#board). The tiers are far (names), closed (port types), open (filled values), and inside (chamber). Hover over a tag for its full text. Closed starts at the scale where type tags read at 14 px; Fit lands there when the floor fits at that scale, and at far otherwise. The room shows all heights together. The first wiring jobs open on their bottom inputs; panning or Fit reveals the statement blocks. Grey walls have ports cut into them, and carriers are pipes for proofs, belts for data, and dashed lines for types. Raised blocks and wires stand on posts and cast shadows. |
| `docking.ts` | Bring an outlet and inlet close while dragging a block to snap them together. Dragging a block takes the blocks docked downstream with it; the joint above becomes an ordinary wire. Double click a wire, or select it and press `d`, to toggle its joint. |
| `problem-list.ts` | The Problems panel's content: a status line, the sockets still to wire named by block, deck and type (only the first step: sockets inference cannot fill, then those other sockets' types depend on, then plumbing), the job inputs on a higher deck that can feed them, and the checker's other errors, each with the block, socket or wire it sits on and that one's deck. |
| `interact/`, `lean-panel.ts`, `main.ts` | Campaign dialogs, the job palette, board input, Problems navigation and the Lean export. Job prose uses `campaign/text.mjs` for Lean examples and deck names. |
| `job-hint.ts`, `app/interact/hint.ts` | Find the next edit on the current board. The first Hint press points to the edit; the second applies it as one undoable change. If no edit fits, Hint points to an open socket without editing. |

Choose Campaign on the welcome screen. Menu opens Levels, resumes or restarts the current job, and switches the theme. Arrange blocks lays out the current proof again without changing its wires, decks, docked joints or requested room sizes. Undo restores the previous arrangement. The theme follows the system until you pick Light or Dark. Help shows an example of wiring. Problems entries select the affected block, socket or wire and bring it into view.

Drag between an outlet and a socket, or click the two ends in turn. Select a block, zone or outlet to see its actions beside the palette. Double-click an editable input to change its name. In a λ blueprint, Edit input also sets whether the blueprint binds that parameter or takes a value from outside. Save commits the name and binding together. Select an open socket and choose a palette block to place that block on the socket's deck, wired to it. Hold Shift while placing to keep the palette block chosen. Blocks keep their positions relative to their zone. Automatic layout gives new blocks a position and can move a group that no longer fits. A drag that would overlap another part is refused. Rooms can grow and wires find new paths. Drag the lower-right grip on the working floor or an editable λ zone to resize it. The grip stops at the room's contents, and growth needs clear space beside the room.

| Keys | Action |
| --- | --- |
| `P`, digits, Shift+digit | Focus the palette or choose a block by its displayed shortcut |
| Tab, Enter or Space | Focus a block, port or grip, then select, wire or grow it; focus on a port shows the full formula |
| Arrow keys on a resize grip | Grow or shrink the room on one axis |
| `−`, `=`, `F` | Zoom out, zoom in, or fit the machine |
| PageUp, PageDown | Raise or lower a carried or selected block, including its docked chain. Deck buttons appear when the job has editable work above the floor. |
| `B`, `I`, `F2`, Delete | To blueprint, Add input, rename an input, or delete the selection, where allowed |
| Escape | Cancel a placement, wire, resize or selection |
| Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y | Undo or redo |
| `T` | Switch light and dark |

Run `node --test` from the repository root for both editors and the shared code. Build the new app before running its browser suites (`next/e2e/{docking,hint,page,palette,play,playtest,problems,resize,settle,views}.mjs`); see the [repository test instructions](../README.md#tests) for Playwright and Chromium setup.

## Elaboration

Every unknown is a metavariable of one store, and every equation a constraint that waits until it can be decided. Work that needs a type first is a task that waits the same way: a Build waits for its function's type, a Match for its scrutinee's family, an arm of an indexed family for the scrutinee's indices (its refinement, `core/terms.mjs::refinement`). A Build's or Match's value is a metavariable the task defines when it runs.

A metavariable's context lists the local variables its solution may mention. `Metas.lam` and `Metas.pi` keep the invariant that no binder encloses a metavariable whose context holds the binder's variable (Lean's elimMVarDeps), so substitution needs no delayed holes. A parameter's type sees only the parameters before it (`Metas.prune`).

For [inference on incomplete boards](../design/lean.md#incomplete-boards), an inferable socket (a constant's, Self's or Build's argument unless the job's `noInfer` lists it, a Match index, an unwired parameter type or motive) stands for a metavariable. The workspace carries each job's `noInfer` rules by machine name, so a machine or a saved board never holds them. A wire into it does not feed inference: once inference is stuck, wired values are checked against their metavariables one at a time, upstream first, and a disagreement is an error on that wire. A metavariable inference leaves open takes the wired value. The definition uses the wired values.

The solver loop (`elaborate.ts::solve`): inference constraints and tasks to a fixpoint; then one wire check; then a constant approximation of a stuck `?n a… =?= t`; repeat until nothing moves. It runs first on the constraints of the values the definition uses, then on all of them, so a conflict between a used block and an unused one is blamed on the unused one.

For [dependent Match](../design/lean.md#dependent-match), see `core/terms.mjs::refinement`. Scrutinee substitution follows `core/lean.mjs::refine` when every discriminant is a distinct local variable and neither the motive nor a local's type mentions one.

## Known gaps

- Campaign only: no Sandbox, file tools or multi-machine tabs. Playtest logging and feedback are off by default; see the [playtest setup](../README.md#hosting-a-playtest).
- The Lean panel shows diagnostics or a rejected program when the machine does not check. It does not generate a `sorry` draft for missing inputs.
- A Match case input's type cannot be edited.
- The open tier shows forced values, not how each port's type is built from them.
- A map or bind zone's container family is fixed when it is placed (the palette has one per family, and a starting zone takes the family of the job's reference solution); it does not follow what is wired into it.
