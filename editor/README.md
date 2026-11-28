# Floor editor

A browser editor for drawing definitions as floors. Each floor is converted to a `core/` term, checked, and printed as Lean. Serve the repository root (`python3 -m http.server 8000`) and open <http://localhost:8000/editor/>. Press "Load example" for `add` and `addZero`.

- `analyze.mjs` converts a workspace to core definitions. It labels each socket with its expected type, fills in forced inputs, and puts errors on the wire or socket at fault.
- `app.mjs` is the interface. It saves to localStorage on every edit.
- `examples/induction.json` holds `add` and `addZero`, drawn through the interface by the end-to-end script. Their scaffolding level holds only the statements; everything else on it is filled in.
- `editor.test.mjs` runs under `node --test`. It checks the example and runs Lean 4.33 on the printed output.
- `e2e/draw.mjs` drives the interface in headless Chromium. It draws both floors from an empty workspace and runs Lean on the To Lean output. Run it with `node editor/e2e/draw.mjs [output-dir]`. The script needs Playwright, installed in the project or globally, and the system Chromium. Set `CHROMIUM` to use a different browser binary. If you give an output directory, it receives screenshots and the drawn JSON.

## Forced connections

An input is forced when the other wired inputs, or the socket the block's output feeds, determine its value, as Lean infers implicit arguments by unification (`core/unify.mjs`). A forced input needs no wire. Its socket shows the filled-in value with the amber ✱ marker, and each block shows ✱ with the count of its filled inputs. Every `arg:<i>` of a constant, Self or Build block can be forced. So can a Match's indices, which its scrutinee's type determines, and an unwired motive, which is the expected result type with the indices and scrutinee abstracted out. A wire into a forced input must agree with the inferred value; otherwise the error is on that wire. An input that is neither wired nor inferred shows as a hole with an error. Blueprint does not cap forced inputs.

The analysis reports `sockets[node][port]` as `{ label, level, missing?, error?, capped?, forced?, type? }`. A forced socket's `label` is the filled-in value and its `type` is the value's type. `automation[node]` counts a block's filled inputs.

## Workspace JSON

`{ version: 2, floors: [{ name, nextId, nodes, wires }] }`. Every floor is one definition, and later floors can use earlier ones as constants. Positions are absolute canvas coordinates set by the player.

Each node has an `id` and a `kind`:

| kind | fields | notes |
| --- | --- | --- |
| `floor` | `x y w h docks resultX` | Its docks are the parameters. Sockets: `type:<dock>`, `resultType`, `result`. |
| `lambda` | `zone level x y w h docks resultX` | Used in place. `gap:<dock>` sockets in the wall take the arguments, and `out` is the result. |
| `arm` | `match ctor x y w h docks resultX` | Its docks are the constructor's fields. |
| `match` | `zone level family x y w h` | Sockets: `scrutinee`, `index:<i>`, `motive`. Arms are separate `arm` nodes. |
| `const` | `zone level name x y` | Sockets `arg:<i>`, one per Π binder. |
| `sort` | `zone level sort x y` | `Prop` (0) or `Type` (1). |
| `self` | `zone level x y` | The recursive call, with one `arg:<i>` per floor dock. |
| `built` | `zone level x y` | Applies the wire in `fn` to `arg:<i>`. |

Any block or λ zone may carry `blueprint: { abstract: { <port>: <binder name> } }`. Blueprint is λ-abstraction over the listed inputs: each one is capped and becomes a binder, and `out` carries the function. A capped block socket takes its type from the socket. A capped λ gap gets a `type:<dock>` socket that the player wires. Uncapped gaps are still applied in place. The Blueprint button toggles the flag and abstracts every unwired input. Clicking a socket of a blueprinted thing toggles that input. Version 1 workspaces with `blueprint` zones are upgraded on load.

A wire is `{ id, from: { node, port }, to: { node, port } }`. Outlets are `out` and `dock:<dock>`. A wire may enter zones nested inside its source's zone, but it may not leave its zone.

`level` is the level a block is drawn on: 0 for the floor and 1 for scaffolding. A socket shows at the higher of its block's level and the rank of what it expects, which is 0 for data and proofs and 1 for types and type families. A dock shows at the level of its value, so a level-1 dock is faint on level 2. Outlets on the faint level below can still start a wire. When a socket's type mentions earlier inputs, internal wiring runs from those inputs to it, one level above the socket.
