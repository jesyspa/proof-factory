# Floor editor

A browser editor for drawing definitions as floors. Each floor is converted to a `core/` term, checked, and printed as Lean. Serve the repository root (`python3 -m http.server 8000`) and open <http://localhost:8000/editor/>. Press "Load example" for `add` and `addZero`.

- `analyze.mjs` converts a workspace to core definitions. It labels each socket with its expected type and puts errors on the wire or socket at fault.
- `app.mjs` is the interface. It saves to localStorage on every edit.
- `examples/induction.json` holds `add` and `addZero`, drawn through the interface by the end-to-end script.
- `editor.test.mjs` runs under `node --test`. It checks the example and runs Lean 4.33 on the printed output.
- `e2e/draw.mjs` drives the interface in headless Chromium. It draws both floors from an empty workspace and runs Lean on the To Lean output. Run it with `node editor/e2e/draw.mjs [output-dir]`. The script needs Playwright, installed in the project or globally, and the system Chromium. Set `CHROMIUM` to use a different browser binary. If you give an output directory, it receives screenshots and the drawn JSON.

## Workspace JSON

`{ version: 1, floors: [{ name, nextId, nodes, wires }] }`. Every floor is one definition, and later floors can use earlier ones as constants. Positions are absolute canvas coordinates set by the player.

Each node has an `id` and a `kind`:

| kind | fields | notes |
| --- | --- | --- |
| `floor` | `x y w h docks resultX` | Its docks are the parameters. Sockets: `type:<dock>`, `resultType`, `result`. |
| `blueprint` | `zone level x y w h docks resultX` | λ over its docks; its `out` outlet carries the function. A dock with `cap: {node, port}` seals that socket and takes its type from it. Other docks have a `type:<dock>` socket. |
| `lambda` | same as blueprint | Used in place. `gap:<dock>` sockets in the wall take the arguments, and `out` is the result. |
| `arm` | `match ctor x y w h docks resultX` | Its docks are the constructor's fields. |
| `match` | `zone level family x y w h` | Sockets: `scrutinee`, `index:<i>`, `motive`. Arms are separate `arm` nodes. |
| `const` | `zone level name x y` | Sockets `arg:<i>`, one per Π binder. |
| `sort` | `zone level sort x y` | `Prop` (0) or `Type` (1). |
| `self` | `zone level x y` | The recursive call, with one `arg:<i>` per floor dock. |
| `built` | `zone level x y` | Applies the wire in `fn` to `arg:<i>`. |

A wire is `{ id, from: { node, port }, to: { node, port } }`. Outlets are `out` and `dock:<dock>`. A wire may enter zones nested inside its source's zone, but it may not leave its zone.

`level` is the level a block is drawn on: 0 for the floor and 1 for scaffolding. A socket shows at the higher of its block's level and the rank of what it expects, which is 0 for data and proofs and 1 for types and type families.
