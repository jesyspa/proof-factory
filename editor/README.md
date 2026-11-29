# Floor editor

A browser editor for drawing definitions as floors. Each floor is converted to a `core/` term, checked, and printed as Lean. The Lean export opens `namespace Floors`, so a floor may share a name with a constant of Lean's library such as `id`. It is plain ES modules, so serve the repository root (`python3 -m http.server 8000`) and open <http://localhost:8000/editor/>. Press "Load example" for `add` and `addZero`.

## Layers

| file | role |
| --- | --- |
| `model.mjs` | Workspace data and every edit to it (place, wire, dock, blueprint, build, arms, scopes). No checking, no drawing. |
| `analyze.mjs` | Converts a workspace to core definitions. Labels each socket with its expected type, fills in forced inputs, places every value on a level, and puts errors on the wire or socket at fault. |
| `scene.mjs` | Lays a floor out as a list of drawable items from the model, the analysis, the view (focused level, all levels, zoom, opened blocks) and the theme's metrics. Holds no colours or shapes. A zone or Match is drawn at least as large as the player made it and grows to the right and down to hold its contents, so an opened block stays inside its arm. |
| `route.mjs` | Routes a floor's wires in corridors, for `scene.mjs`. Wires run on lanes `metrics.lane` apart, and two outlets' wires never share a lane; they cross at right angles at a cost, so they detour around crossings and gather into corridors. Each outlet's wires form one tree that splits late, near its sockets. Blocks are obstacles, and a wire enters a zone only through a side wall, through a gate. Every net is routed again with the others in place until a round changes nothing. Ports sit on the lane grid. A block placed too close to its zone's header or to a neighbour is drawn pushed down or right, so channels stay free for wires. While a block is dragged, only the wires whose ends moved are routed again (`options.previous`), and on drop the block keeps its drawn place and moves aside out of a channel of other wires (`scene.mjs::freeSpot`). A theme's wire drawer gets the corner points and draws the corners: Workshop rounds them, Copper cuts them at 45°, Pixel draws steps. |
| `themes/` | The visual layer. Each theme is a module and a stylesheet: metrics for the layout, and one SVG drawer per item type. `svg.mjs` describes the theme interface and the `data-*` attributes and classes that the interface and the end-to-end script rely on; `index.mjs` lists the themes. `workshop` (the default) follows `concept-art/floor-mockups/induction-zoom.html`; `copper` follows `concept-art/designs/design-b.html`, a circuit board with right-angled traces. `pixel` follows concept B (Catwalks) in `concept-art/designs/pixel/`: pixel art on a two-unit grid, drawn without anti-aliasing, with that concept's 5×7 bitmap font (`pixelfont.mjs`) drawn as SVG paths, so its `textW` is exact. Every theme draws the same visual language (design-notes.md § Showing the information): text on a floor is only Lean (names, types, errors); λ, blueprint and Π zones are told apart by their walls, Build by the slot on its left side that the function plugs into, Self as a miniature of the floor; a Match's scrutinee feeds its dispatch band, which feeds its arms, whose results feed the collect band and the Match's outlet. A blueprint's outlet leaves its wall at a bottom corner, away from the inner output, which ends inside the wall (a block's at a `seal` gate). A dock's type and the output's type plug into their left side, wired internally into the type they give, and the type shows again in a slot on its own level. A port whose input or wire continues on a hidden level above shows a `link`: a stub with a chevron per level. To add a theme, add its two files and list it in `index.mjs`. |
| `import.mjs` | Turns core terms into a floor with a simple tree layout. Holes in the term stay unwired for the checker to fill in. |
| `level.mjs` | Campaign levels as workspaces: the statement fixed and locked, earlier levels as hidden floors, and the win check. |
| `index.html` | The page: top bar, palette, canvas and side panel. |
| `specimen.html`, `specimen.mjs`, `specimens.mjs` | The visual language page: small floors (`specimens.mjs`), each showing one element, drawn side by side through the real scene and the chosen theme (`?theme=<id>`). Linked as "Visual language" from the editor's top bar. |
| `editor.css` | Page layout and controls, coloured through variables that each theme's stylesheet sets. |
| `app.mjs` | The interface: toolbar, palette (in the free editor, every `core/prelude.mjs` constant), pointer and keyboard input, and the theme switch in the top bar (also `?theme=<id>`). It saves the workspace and the chosen theme to localStorage. |

- `examples/induction.json` holds `add` and `addZero`, as drawn through the interface by `e2e/draw.mjs`. `addZero` builds its statement family `fun j => add 0 j = j` once as a blueprinted λ zone, uses it as the Match motive, and builds it at `n` for the statement.
- `level.test.mjs` imports every campaign level's reference solution as a floor, checks that the win check accepts it, and runs Lean on the editor's output for it.
- `fuzz.mjs` applies random edit sequences through `model.mjs` to the example and to every campaign level, mostly keeping floors that check. After each edit it checks the model's consistency, that a level's statement is unchanged, that analysis and every theme's drawing do not crash, and that a save and load round trip analyses the same. It runs Lean on every distinct output. Run it with `node editor/fuzz.mjs [runs] [steps] [seed]`; `editor.test.mjs` runs a short one.
- `route.test.mjs` routes every campaign solution at focus levels 0 to 2 and checks that every wire gets a route, at right angles, and that none runs over a block.
- `connections.test.mjs` checks connections on the drawn geometry, in every theme, for the specimens and the example at several views: each wire ends on the drawn shape of its socket and starts on its outlet, a gate or a junction; each route ends on something drawn; each Match is one connected track from its scrutinee's socket through the dispatch band, the arms and the collect band to its outlet; and each blueprint's outlet sits at least 20 units to the side of its inner output (a λ zone's result socket, a block's seal), with no route joining the two.
- `e2e/specimen.mjs` screenshots the specimen page in dark mode in every theme. Run it with `node editor/e2e/specimen.mjs [output-dir]`.
- `editor.test.mjs` runs under `node --test`. It checks the example and runs Lean 4.33 on the printed output.
- `e2e/campaign.mjs` plays the first campaign levels through the interface: it picks them in the menu, wires their solutions, checks the outro and the progress kept over a reload. Run it with `node editor/e2e/campaign.mjs [output-dir]`.
- `e2e/browser.mjs` holds the setup both end-to-end scripts share: a static server for the repository root and headless Chromium through Playwright. Playwright must be installed in the project or globally, with the system Chromium; set `CHROMIUM` to use a different browser binary.
- `e2e/draw.mjs` drives the interface in headless Chromium. It draws both floors from an empty workspace, checks that every theme draws the same interactive parts and that the theme survives a reload, and runs Lean on the To Lean output. Run it with `node editor/e2e/draw.mjs [output-dir]`. If you give an output directory, it receives screenshots and the drawn JSON.

## Campaign

"Campaign" opens a menu of the chapters and levels in `campaign/`. A level shows its intro, then its floor with the statement fixed; the side panel keeps the intro and the statement in Lean, and To Lean says the floor does not check yet until it does. Backquoted spans in intros and outros show as code. On the floor the docks, their types and the result type are locked (`locked: true` on nodes and wires, which `model.mjs` refuses to edit or wire into, except the floor's result). The palette offers only the level's `allows`: its constants, Match and Self when allowed, Build, and a λ zone when `lambda` is allowed, so a level with only `blueprint` needs the Blueprint button. The interface calls docks inputs. A λ zone placed in a level is used in place, as in the free editor; the Blueprint button turns it into a function. The Blueprint, Build and Add input buttons show only when the level allows them, and floor and file tools are hidden. Earlier levels the floor may use are hidden floors built from their reference solutions.

A level is solved when its floor checks and its type is convertible to the type of the level's reference solution (`level.mjs::Chapter.solved`), and for a `def` also when it computes what the reference computes on a few sample inputs (numbers, lists of numbers, functions on numbers); the outro then shows with the next level. Progress (solved levels, each level's floor, and the level being played) is kept in localStorage under `proving-with-pipes-campaign`; the free editor's workspace is kept apart. A fresh browser with an empty workspace opens the menu; one with a level in progress resumes it.

## Levels

Levels follow dependency (`analyze.mjs::placeOnLevels`). The floor's result is on level 0. A socket sits on the level of its block, and one level above any socket or result whose type mentions it. A value sits on the highest level of the sockets it feeds; a block nothing reads yet stays on the level it was placed on. A dock's type socket sits one level above the dock. The analysis reports `levels[node]`, `sockets[node][port].level`, `outlets[node][port].level`, `wireLevels[wire]` (the level of the wire's source) and `maxLevel`.

The view shows one level in focus with the level below faint. "All levels" shows every level, each shifted by the theme's `metrics.levels`; "One level" contracts back. Themes leave out labels on faint levels so they cannot cover the focused level's. A wire whose level is hidden shows as a short drop above its socket. Sockets and outlets on the faint level below still take wires.

A level's statement floor stages its header by level, highest level first, so inputs a dock's type depends on enter left of it. When every level's docks fit in one row of the floor's usual width, each level has its own stage of that row; otherwise each level's header starts with a narrow raised stage per higher level with inputs (`scene.mjs::packDocks`). Themes draw a stage on a higher level raised, with a chevron per level.

## Zoom

Zoomed out, a block shows its sockets as unlabelled ports and hides inputs the checker fills in, unless a wire runs into one. From the theme's `metrics.detailScale` up, or for a block opened with a double-click or "Open block", it shows socket types, filled-in values, and for each type that depends on its inputs a slot one level above the port, with internal wiring from those inputs.

## Forced connections

An input is forced when the other wired inputs, or the socket the block's output feeds, determine its value, as Lean infers implicit arguments by unification (`core/unify.mjs`). A forced input needs no wire. Every `arg:<i>` of a constant, Self or Build block can be forced. So can a Match's indices, which its scrutinee's type determines, and an unwired motive, which is the expected result type with the indices and scrutinee abstracted out. A wire into a forced input must agree with the inferred value; otherwise the error is on that wire. The checker takes wired values of forcible inputs upstream blocks first and infers again after each (`analyze.mjs::solve`). An unwired `type:<dock>` of a floor, λ or Π zone is forced too, as Lean infers an unannotated binder's type. A Match reads its scrutinee's type with the wired values of forcible inputs already in place, so a Match on a field of another Match finds its family. An input that is neither wired nor inferred shows as a hole with an error. Blueprint does not cap forced inputs. A level's `noInfer` (stored on its floor) lists inputs the checker leaves unforced, so they need a wire; Problems names the level of unwired sockets above level 0.

The analysis reports `sockets[node][port]` as `{ label, kind, level, missing?, error?, capped?, forced?, type? }`. A forced socket's `label` is the filled-in value and its `type` is the value's type. `automation[node]` counts a block's filled inputs. `roles[node]` is `const`, `type`, `ctor`, `build` or `self`. `matches[node]` gives a Match's family and constructors with their field names. `deps[node][port]` lists the sockets a port's type mentions; `out` is the result's type.

## Workspace JSON

`{ version: 3, floors: [{ name, nextId, nodes, wires }] }`. Every floor is one definition, and later floors can use earlier ones as constants. Positions are absolute canvas coordinates set by the player. `model.mjs::upgrade` brings older versions up to date on load, and `repair` puts a damaged floor back in shape: nodes whose zone is missing or part of a cycle move onto the floor, arms without a Match and dangling wires go.

Each node has an `id` and a `kind`:

| kind | fields | notes |
| --- | --- | --- |
| `floor` | `x y w h docks resultX` | Its docks are the parameters. Sockets: `type:<dock>`, `resultType`, `result`. On levels above 0 it shows as the statement, a Π zone. |
| `lambda` | `zone level x y w h docks resultX` | Used in place. `gap:<dock>` sockets above its docks take the arguments, and `out` is the result. |
| `pi` | `zone level x y w h docks resultX` | A Π type over its docks. Sockets `type:<dock>` and `result`; `out` is the type. |
| `arm` | `match ctor x y w h docks resultX` | Its docks are the constructor's fields. |
| `match` | `zone level x y w h` | Sockets: `scrutinee`, `index:<i>`, `motive`. The scrutinee's type gives the family; the interface then adds one `arm` per constructor. An arm whose constructor is not in the family can be deleted. |
| `const` | `zone level name x y` | Sockets `arg:<i>`, one per Π binder. |
| `sort` | `zone level sort x y` | `Prop` (0) or `Type` (1). |
| `self` | `zone level x y` | The recursive call, with one `arg:<i>` per floor dock. |
| `built` | `zone level x y` | Applies the wire in `fn` to `arg:<i>`; the sockets come from the wired function's type. |

`level` is where the player placed a block; the analysis uses it only while nothing reads the block.

Any block or λ zone may carry `blueprint: { abstract: { <port>: <binder name> } }`. Blueprint is λ-abstraction over the listed inputs: each one is capped and becomes a binder, and `out` carries the function. A capped block socket takes its type from the socket. A capped λ gap gets a `type:<dock>` socket that the player wires. Uncapped gaps are still applied in place. A blueprinted λ zone's whole inner zone is its value: its outer wall seals the parameters and the result, and only the outlet leaves. The Blueprint button toggles the flag and abstracts every unwired input except a constant's implicit inputs (`implicit` on the socket record), a Match's indices and forced inputs. Clicking a socket of a blueprinted thing toggles that input.

A wire is `{ id, from: { node, port }, to: { node, port } }`. Outlets are `out` and `dock:<dock>`. A wire may enter zones nested inside its source's zone, but it may not leave its zone. A wire entering a zone carries a captured value and is drawn through a gate in that zone's side wall; parameters enter through the thick top header.
