# next/

The rewrite, in TypeScript: the machine graph and the elaborator that turns a machine into a core definition, the job layer, and the editor in `app/`. Outside `app/` nothing lays out or draws. It imports `core/` and `campaign/` as they are. Modules marked `// @ts-check` are type checked strictly from their own JSDoc; the rest are typed by the `.d.mts` files beside them.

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
| `metas.ts` | Metavariables with local contexts, and unification: Miller patterns with pruning, Match motives by abstracting the discriminants, and a constant approximation as a last resort. |
| `elaborate.ts` | `elaborateMachine(core, machine)`: per-socket expected types, filled inputs, errors on the wire, socket or node at fault, `mentions` (which ports' values each port's type mentions), and the definition. |
| `workspace.ts` | `elaborateWorkspace`: machines in order, each a constant to later ones, printed as one Lean program; a rejected last machine as `rejectedLean`. |
| `show.ts` | A small term printer for messages and tests. |
| `level.ts` | `Shift`: a campaign chapter's jobs on the machine model. A job's floor is a machine with its statement locked; `workspace` puts earlier jobs it uses first; `solved` checks the machine's type against the reference solution's and, for a definition, the [campaign's behavioral cases](../campaign/README.md#behavioral-cases). Map and bind zones are found here (`zones`). |
| `edit.ts` | The edits a player makes: add a block, wire, delete, blueprint a socket, add or rename an input, and `syncArms`, which gives each Match an arm per constructor of its scrutinee's family. Each returns the reason it refuses, or nothing. |
| `campaign.ts` | The campaign chapters as workspaces. |
| `fuzz.ts` | Random edits to the campaign solutions; checks that Lean accepts what the elaborator accepts and rejects what it rejects. `node fuzz.ts [runs] [edits] [seed]`; `fuzz.test.ts` runs a short one. A rejection counts only when a fault is in a block the definition uses, is not an unwired input whose value inference found, and is not in a wired motive or index, which the Lean printer leaves out. |

## The editor (`app/`)

Browsers cannot load `.ts`, so `node next/app/build.mjs` strips the types from what `app/main.ts` imports into `app/dist/` (ignored), and the repository root is the web root: <http://localhost:8000/next/app/>.

| file | what it is |
| --- | --- |
| `state.ts`, `board.ts`, `history.ts` | `Game` checks the machine and builds a scene using its presentation. Each edit copies the board (machine, boxes, slots, and docked wire IDs) as one undo step. Progress and boards are in `localStorage` under `proof-factory-next:`. |
| `decks.ts` | `assignDecks` keeps ordinary arguments with their consumer, raises work that builds a type, and puts shared producers on their lowest consumer's deck. `Elaboration.mentions` sets the heights of dependent sockets within each block. A block whose sockets sit on higher decks is tall: it rises into those decks over its footprint. |
| `ports.ts` | Port geometry, shared by layout and drawing. A front port (a block's output, a zone's input) is a top flush with its host's top, the type plate on it and the hole in its south face. A back port (a block's input, a zone's result) is a hood north of its host, lower than it, so the host's roof covers its south edge and the pipe disappears under the plate. The plate is centred on the pipe; the type socket is at the plate's left end and a type line drops into it from above. |
| `layout.ts` | The scene. Flow runs top to bottom: a block's back ports on its top edge and its front port at the bottom, a Build's function on its left, a blueprint's outlet on its right. A zone's inputs are front ports standing out of its top wall or a terrace step (higher decks top-left, deck n's inputs on the step of terrace n+1), the value going straight down; the result is a back port over the bottom wall. Deck-0 blocks stand in dependency rows; decks stack, so a higher-deck block stands over what it feeds, and the blocks that build an input's type stand above its type socket on the terrace. |
| `routing.ts` | Orthogonal wires through the gutters: the shortest path with fewest bends that keeps clear of every block holding something on the wire's deck, with parallel lanes where wires from different outlets share a gutter. |
| `camera.ts`, `render/` | Zoom around the pointer, and the SVG for the scene. The camera reveals detail without replacing the underlying machines or their hit targets: far shows each block with its name, closed adds the type of every input and the output on port plates, each bounded in width so inference does not stretch a row across the hall. Open adds the values automation fills, on studs under the input hoods. Hover over a plate for its full type. Closed starts at the scale where type tags read at 14 px; a job opens at the closed tier framed on its starting blocks (`drag.ts::fitCamera`), and Fit lands there when the floor fits at that scale, and at far otherwise. The deepest tier shows on a plate the type actually wired into the input when it differs from the expected one. Plate type text is 24 world units, as the old tags had. Jobs open on the deck with the most editable blocks, preferring the lower deck on ties: decks below the focus are opaque grey, decks above translucent, and a block or run above the floor it crosses casts a shadow on it. Art kit A2: grey walls and machines with front ports and hoods (`ports.ts`), an empty front port showing its open hole and an empty hood a painted landing mark, pipes for proofs, belts for data, dashed lines for types, faint chevrons for direction; a run above the floor it crosses stands on posts and casts a shadow. Colour only for Build (amber plot), blueprints (blue hatched enclosure) and errors (red). Text fills its box up to 26 px on screen and is never under 14 px: below that it is cut, or a greyed line. |
| `docking.ts` | A docked joint draws a wire as a short tunnel without changing the proof. Bring an outlet and inlet close while dragging a block to snap them together. Dragging a block takes the blocks docked downstream with it; the joint above becomes an ordinary wire. Double click a wire, or select it and press `d`, to toggle its joint. |
| `interact/`, `lean-panel.ts`, `main.ts` | Palette gated by the job, pointer and keyboard input, the check and the Lean export. |

Placement is the player's. `Presentation` stores every node's box (position relative to its zone, and size) and every zone's input slots and result slot; layout never moves or resizes anything because of an edit or a re-elaboration, and text that no longer fits is cut. A board with no stored boxes (a new job, an old save) gets today's automatic layout once, which `layout.ts::adopt` freezes. Exceptions that follow from the edit itself: a new input takes the first free slot on its zone's wall, and a new Match arm the first free place in its Match; each widens or enlarges that one zone or Match when there is no room. A palette drop lands on the 16-unit grid where it was dropped, or on the nearest free grid spot when that would cover a block (nothing existing moves), dragging snaps to the grid, and the selected node has resize handles (right, bottom, corner) that stop at `NodeView.min`, the size its sockets need. Wires are still routed around the fixed boxes. The `+` on a λ zone's header adds an input. Keys: `1` `2` `3` `4` zoom far, closed, open, inside; `0` fit the whole floor; `[` `]` deck focus (`[` from deck 0 shows every deck alike); `b` blueprint tool; `t` light or dark; Delete removes the selection; Ctrl+Z and Ctrl+Y undo and redo.

## Elaboration

Every unknown is a metavariable of one store, and every equation a constraint that waits until it can be decided. Work that needs a type first is a task that waits the same way: a Build waits for its function's type, a Match for its scrutinee's family, an arm of an indexed family for the scrutinee's indices (its refinement, `core/terms.mjs::refinement`). A Build's or Match's value is a metavariable the task defines when it runs.

A metavariable's context lists the local variables its solution may mention. `Metas.lam` and `Metas.pi` keep the invariant that no binder encloses a metavariable whose context holds the binder's variable (Lean's elimMVarDeps), so substitution needs no delayed holes. A parameter's type sees only the parameters before it (`Metas.prune`).

An inferable socket (a constant's, Self's or Build's argument unless the job's `noInfer` lists it, a Match index, an unwired parameter type or motive) stands for a metavariable. A wire into it does not feed inference: once inference is stuck, wired values are checked against their metavariables one at a time, upstream first, and a disagreement is an error on that wire. A metavariable inference leaves open takes the wired value. The definition uses the wired values.

The solver loop (`elaborate.ts::solve`): inference constraints and tasks to a fixpoint; then one wire check; then a constant approximation of a stuck `?n a… =?= t`; repeat until nothing moves. It runs first on the constraints of the values the definition uses, then on all of them, so a conflict between a used block and an unused one is blamed on the unused one.

An arm sees each index variable its constructor fixes replaced (`core/terms.mjs::refinement`). It also sees a scrutinee that is a local variable replaced by the constructor term, as Lean does, when the Lean printer does the same (`core/lean.mjs`, `refine`): every discriminant a distinct local variable, and neither the motive nor a local's type mentions one.

## Known gaps

- No `sorry` drafts for machines with missing inputs, and no floors; the editor says the machine is not finished instead of exporting.
- A Match case input's type cannot be edited.
- The open tier shows forced values, not how each port's type is built from them.
- A map or bind zone's container family is fixed when it is placed (the palette has one per family, and a starting zone takes the family of the job's reference solution); it does not follow what is wired into it.
