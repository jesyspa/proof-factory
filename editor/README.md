# editor/

The game, in TypeScript: the board graph and the elaborator that turns a board into a core definition, the level layer, and the editor in `app/`. Outside `app/` nothing lays out or draws. The type check covers `editor/` and all of `core/`; shared term shapes live in `core/terms.ts`. Imported `campaign/` modules marked `// @ts-check` are checked from their JSDoc. `campaign/solution.mjs` uses JSDoc to type its parsed syntax without checking its body.

Node 26 runs the `.ts` files directly. [The root README](../README.md#tests) covers type checking and tests.

Write erasable TypeScript only (no enums, namespaces or parameter properties): Node strips the types and runs the rest.

| file | what it is |
| --- | --- |
| `graph.ts` | The graph model: nodes, zone nesting, pipes, blueprint flags. Ports are structured values (`{ kind: 'arg', index: 0 }`); `portKey` gives a string for maps. The editor keeps geometry separately in `app/board.ts` as a `Presentation` keyed by node id. |
| `import.ts` | Core terms to a board, without layout; `importChapter` makes a campaign chapter one workspace of its reference solutions. |
| `metas.ts` | Metavariables with local contexts, and unification: Miller patterns with pruning, Match motives by abstracting the discriminants, and a constant approximation as a last resort. `Metas.show` writes a term for labels and messages through `core/show.ts`, with unsolved metavariables as `?`. |
| `elaborate.ts` | `elaborateMachine(core, machine)`: per-port expected types, filled inputs, errors on the pipe, port or node at fault, `mentions` (which ports' values each port's type mentions), and the definition. |
| `workspace.ts` | `elaborateWorkspace`: boards in order, each a constant to later ones, printed as one Lean program; a rejected last board as `rejectedLean`. |
| `level.ts` | `Shift`: a campaign chapter's levels on the board model, each built when first opened; `prepare` builds one ahead and `validate` (for tests) builds all and checks that no start already solves its level. A level has a board with its statement locked; `workspace` puts earlier levels it uses first; `solved` checks the board's type against the reference solution's and, for a definition, the [campaign's behavioral cases](../campaign/README.md#behavioral-cases). Map and bind zones are found here (`zones`). |
| `edit.ts` | The edits a player makes: add a block, pipe, delete, blueprint a port, add or rename an input, and `syncArms`, which gives each Match an arm per constructor of its scrutinee's family. Each returns the reason it refuses, or nothing. |
| `campaign.ts` | The campaign chapters as workspaces. The authoring format and its parsers are `campaign/schema.mjs`, and the Node reader is `campaign/read.mjs`. |
| `wired-start.ts` | Starting blocks with their piping: reading them onto a board and writing a board as them. |
| `start-term.ts` | A board as a level authors it (`start`, `startingBlocks`), and the names board comments give elements. |
| `fuzz.ts` | Random edits to the campaign solutions; checks that Lean accepts what the elaborator accepts and rejects what it rejects. `node fuzz.ts [runs] [edits] [seed]`; `fuzz.cases.ts` runs a short one in the nightly tier. A rejection counts only when a fault is in a block the definition uses, is not an unpiped input whose value inference found, and is not in a piped motive or index, which the Lean printer leaves out. |

## The editor (`app/`)

Follow [Running the editor](../README.md#running-the-editor) to build and serve the app.

| file | what it is |
| --- | --- |
| `state.ts`, `board.ts`, `history.ts` | `Game` checks the board, derives every block's and port's layer (`Game.layers`) and asks the canvas for a scene. The mechanics never read the scene. Each edit copies the board, including the presentation (boxes, floors, islands, chosen layers), as one undo step. Progress and boards are in `localStorage` under `proving-with-pipes-next:`; boards from before the fixed-geometry canvas keep their board and layers and are arranged afresh. |
| `layers.ts` | The layer rules. The presentation stores each block's layer. `assignLayers` takes those, derives the rest (the statement's blocks stand on the layer of what they feed), sets port layers relative to their block from `Elaboration.mentions`, and puts an input on the highest layer it is used on. `wireFault` says why a pipe cannot join two layers: an edit that adds one is refused (in `layerRefusal`'s words for a pipe from a block), and one that a later edit causes is a Problem and keeps the level unsolved. |
| `canvas/` | The board. `parts.ts` reads each node's name, plugs, types and state from the board. `geometry.ts` holds the layer regions, the arrangement of a fresh board, and `settle`, the least change after an edit. `scene.ts` places plugs and routes pipes; `render.ts` draws the SVG, using `theme.ts` for colors and `signature.ts` for constant signature insets. |
| `camera.ts` | Zoom around the pointer, pan, and keep a grown board in view. Opening a level, Fit (`canvas/framing.ts`) and growth zoom out as far as showing the whole board takes. |
| `problem-list.ts` | The Problems panel's content: a status line, the ports still to pipe named by block, layer and type (only the first step: ports inference cannot fill, then those other ports' types depend on, then plumbing), the level inputs on a higher layer that can feed them, and the checker's other errors, each with the block, port or pipe it sits on and that one's layer. |
| `interact/`, `lean-panel.ts`, `main.ts` | Campaign dialogs, the level palette, board input, Problems navigation and the Lean export. Level prose uses `campaign/text.mjs` for Lean examples and layer names. |
| `job-hint.ts`, `app/interact/hint.ts` | Find the next edit on the current board. The first Hint press points to the edit; the second applies it as one undoable change. Off the reference solution, Hint edits nothing: it rings an open port something fits, or names the block or pipe that solution lacks. |

Every visit opens on the main menu before anything of the campaign loads. For a new player, Campaign fetches the manifest and opens the first level, behind its opening scene. For a returning player, the menu offers Continue, which fetches the manifest and the saved level's topic and builds only that level. `app/campaign-files.ts` holds one topic at a time and loads another when a level in it opens; the Levels menu reads the manifest's outline and the saved progress. Menu names the current topic and level, opens Levels, restarts the current level, and chooses a Light, Dark or System theme. System follows the system's theme as it changes. Help groups the controls available by this level: those used here, earlier in the topic, or anywhere in a topic it needs, directly or indirectly. New marks a control first met on this level; Show all reveals the rest. The campaign outline derives the introductions from the level files, not saved progress. Problems entries select the affected block, port or pipe and bring it into view. The error on a port or pipe also shows beside the failing port.

Drag a part by its body to move it or by its lower-right grip, which shows on hover or selection, to resize it. Match arms cannot move independently; drag the divider to resize neighboring arms. The containing zone can grow to keep its contents inside their layers. A part that a pipe makes grow into the one above moves down. A fresh board lays everything out.

Drag between an output and an input, or click the two ends in turn; a pipe into a block blueprint's capped input opens it. Click a block, zone or pipe, or rest the pointer on it, to see its actions beside it, with their keys; the keys act on what you hover. The Selected box lists the selection's name, type and actions. Double-click an editable input to change its name. In a λ blueprint, Edit input also sets whether the blueprint binds that parameter or takes a value from outside. Save commits the name and binding together. Select an open port and choose a palette block to place that block on the port's layer, piped to it. Hold Shift while placing to keep the palette block chosen. Drag a palette entry onto the board to place it where you let go. A Match, blueprint or zone is drawn corner to corner: a click, a press or a drop from the palette or bar pins one corner, and a drag or a second click sets the other. A second click on the pinned corner places the part at its own size, and a size too small is raised to the least. The board says how to finish the first time only. Drag an entry onto a slot of the bottom bar to give it that slot's key; drag a slot onto another to swap them, or off the bar to empty it. The bar is kept across levels; a slot never set holds the function with that digit. Right click on the board cancels like Escape.

| Keys | Action |
| --- | --- |
| `P` | Focus the palette |
| `1`–`9`, `0` | Choose the block in that slot of the bottom bar. Unset, `1` is Build, `2` λ, `3` Match, `4` Self, `5` Number, `6` Π, `7` Map, `8` Bind |
| Tab, Enter or Space | Focus a block, port or grip, then select, pipe or grow it; focus on a port shows the full formula |
| Arrow keys on a resize grip | Grow or shrink the part on one axis |
| Left or Right on a Match divider | Resize the two neighboring arms |
| `−`, `=`, `F`, wheel | Zoom out, zoom in, or fit the board |
| PageUp, PageDown | Raise or lower the selected block a layer. The buttons appear when the level has editable work above the floor. |
| `B`, `I`, `F2`, Delete | Make blueprint, Add input, rename an input, or delete the selection, where allowed |
| Escape, right click | Cancel a placement, pipe, resize or selection |
| Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y | Undo or redo |
| `T` | Switch light and dark |

See the [repository test instructions](../README.md#tests) to run the unit tests and the shared browser smoke test.

## Principles for the look and interface

Follow these when changing how the board looks or responds to the player.

### The screen

- A window narrower than 600 px or shorter than 450 px, such as a phone, shows a notice that the screen is too small instead of the game, because the board and its panels do not fit.
- Keep the screen spacious and calm: decoration stays muted, what the player works on stands out, and each control sits beside what it affects. The example picker stands above the board's inputs.
- A button is drawn at the size of the others. To make one easier to hit, enlarge only its unseen press area.
- Everything on screen follows one style: text and pictures are smooth, readable and consistent in size, and inactive parts are drawn in that style too.
- Use color sparingly: red marks errors, and build and blueprint each pair a color with a second cue.
- The screen shows where the player is: the topic, the level, and how far through the topic.
- Improve the current style step by step, and get a mechanic working before polishing its look.

### The board

- Never put the output of a block blueprint, a λ blueprint or a Π zone on the bottom or give it a type label. Draw one bare, sloped plug on the right edge of the sheet or Π zone. It delivers the whole function or function type.
- Keep the typed socket at the bottom inside the zone. It receives the result of the body. On a block blueprint, keep the zoomed-in diagram of the block’s types off the outside plug for the same reason.
- Mirror the right plug on the left of a Build for its function input, also without a type label. Function-typed level inputs keep their typed tags.
- Ordinary blocks take inputs on top and give their output below. A pipe enters its block through a port and runs around other blocks and pipes.
- On a fresh level or restart, leave room for the whole reference solution on each layer, including inside supplied zones and Match arms. Use the usual gaps between rows and columns as spare space around work still to place, so the player need not move supplied blocks or resize their containers. Keep saved boards in the player's layout.
- A clean, regular arrangement is worth a few extra pipe crossings.
- A blueprint that feeds Builds stands to their left, in a column of its own; several each stand before their own Builds, pair after pair. A fresh board puts the first Build level with its blueprint's output, and each input over the leftmost Build socket it feeds, so that those pipes run straight.
- Draw ports as industrial openings in a wall seen from a clear angle. Keep the two rims of a function pipe the same width along the run, including where branches share a trunk.
- Show a Build’s set number of argument ports before its function is piped, at least one, so the player can pipe arguments first.
- The player sees several layers at once, within a range they choose. Layers above the range fade, layers below darken, and the board stays in place when the range changes.
- Zooming out removes detail smoothly: at a middle zoom an ordinary block shows its input and output types, and further out only its output.
- A level opens on a view scaled to the level: a small board fills the screen at a readable size, and a large one may start zoomed out, because players zoom and pan around large boards. When a scene ends on the same size floor as the level, leave room for the incoming controls in the scene and keep the floor in place at the cut. Fit a different floor as if the level opened directly.
- Keep type information whole: inference fills in only what was unknown.
- The board uses few text sizes. Blocks on layer 1 and above are drawn smaller on purpose, and their text shrinks with them.

### Interaction

- Feedback appears where the player is looking: test results, example values and the expected output sit on the board, by the pipes and ports they belong to.
- A blueprint describes a function: keep example values and evaluation animation off the whole blueprint, even when a solved job feeds the function it delivers. Keep a value on a floor pipe inside the floor edge, including the frame of a tall stack.
- A scene keeps its caption area the height of its longest caption on every beat, so that the board keeps its scale and place.
- A scene board that is not run shows its example values from the start, on the pipes outside any blueprint, so the results it makes can be compared; only a run brings values in one by one.
- A part being dragged or placed stays under the pointer and shows any conflict while it moves; a placed one that will land elsewhere has that spot outlined as well. The wash over where it is taken is made of plain rectangles. When a dialog blocks the board, the screen shows that it does.
- The player draws a Match, blueprint or zone at the size they want while placing it.
- Pause teaching notes on the board while placement is armed, so neither the preview nor the landing outline is covered. Restore any note that still applies when placement ends.
- The interface keeps little standing guidance: it explains a control once, while the control is new, and keeps no instructions on screen after that. A note on the board leaves at the player's first edit.
- A level's opening card has the screen to itself: board notes and menus wait until it is gone.
- A click on a block, zone or pipe opens its actions at once. Only hovering waits for the pointer to rest.
- Put Build’s input count controls at its argument ports: × on the last when it can be removed, and + after the row when there is a count to adjust. Keep × off an input with a pipe.
- An action's name says what it does to the thing in hand: a blueprint made from a block turns back into a block, one made from a zone into a zone.

### Code

- Keep geometry (`canvas/geometry.ts`, `canvas/scene.ts`) apart from the art style (`canvas/render.ts`, `canvas/theme.ts`), so that a restyle leaves positions and routes alone.

## Elaboration

Every unknown is a metavariable of one store, and every equation a constraint that waits until it can be decided. Work that needs a type first is a task that waits the same way: a Build waits for its function's type, a Match for its scrutinee's family, an arm of an indexed family for the scrutinee's indices (its refinement, `core/terms.ts::refinement`). A Build's or Match's value is a metavariable the task defines when it runs.

A metavariable's context lists the local variables its solution may mention. `Metas.lam` and `Metas.pi` keep the invariant that no binder encloses a metavariable whose context holds the binder's variable (Lean's elimMVarDeps), so substitution needs no delayed holes. A parameter's type sees only the parameters before it (`Metas.prune`).

For inference on incomplete boards, an inferable port (a constant's, Self's or Build's argument unless the level's `noInfer` lists it, a Match index, an unpiped parameter type or motive) stands for a metavariable. The workspace carries each level's `noInfer` rules by board name, so a board or a saved board never holds them. A pipe into it does not feed inference: once inference is stuck, piped values are checked against their metavariables one at a time, upstream first, and a disagreement is an error on that pipe. A metavariable inference leaves open takes the piped value. The definition uses the piped values.

The solver loop (`elaborate.ts::solve`): inference constraints and tasks to a fixpoint; then one pipe check; then a constant approximation of a stuck `?n a… =?= t`; repeat until nothing moves. It runs first on the constraints of the values the definition uses, then on all of them, so a conflict between a used block and an unused one is blamed on the unused one.

For dependent Match, see `core/terms.ts::refinement`. Scrutinee substitution follows `core/lean.ts::refine` when every discriminant is a distinct local variable and neither the motive nor a local's type mentions one.

## Known gaps

- Campaign only: no Sandbox, file access or multi-board tabs. Playtest logging and feedback are off by default; see the [playtest setup](../README.md#hosting-a-playtest).
- The Lean panel shows diagnostics or a rejected program when the board does not check. It does not generate a `sorry` draft for missing inputs.
- A Match case input's type cannot be edited.
- The open tier shows forced values, not how each port's type is built from them.
- A map or bind zone's container family is fixed when it is placed (the palette has one per family, and a starting zone takes the family of the level's reference solution); it does not follow what is piped into it.
