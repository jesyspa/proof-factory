# next/

The rewrite's non-visual base, in TypeScript: the machine graph and the elaborator that turns a machine into a core definition. Nothing here lays out or draws. It imports `core/` and `campaign/` as they are, typed by the `.d.mts` files beside them.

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
| `campaign.ts` | The campaign chapters as workspaces. |
| `fuzz.ts` | Random edits to the campaign solutions; checks that Lean accepts what the elaborator accepts and rejects what it rejects. `node fuzz.ts [runs] [edits] [seed]`; `fuzz.test.ts` runs a short one. A rejection counts only when a fault is in a block the definition uses, is not an unwired input whose value inference found, and is not in a wired motive or index, which the Lean printer leaves out. |

## Elaboration

Every unknown is a metavariable of one store, and every equation a constraint that waits until it can be decided. Work that needs a type first is a task that waits the same way: a Build waits for its function's type, a Match for its scrutinee's family, an arm of an indexed family for the scrutinee's indices (its refinement, `core/terms.mjs::refinement`). A Build's or Match's value is a metavariable the task defines when it runs.

A metavariable's context lists the local variables its solution may mention. `Metas.lam` and `Metas.pi` keep the invariant that no binder encloses a metavariable whose context holds the binder's variable (Lean's elimMVarDeps), so substitution needs no delayed holes. A parameter's type sees only the parameters before it (`Metas.prune`).

An inferable socket (a constant's, Self's or Build's argument unless the job's `noInfer` lists it, a Match index, an unwired parameter type or motive) stands for a metavariable. A wire into it does not feed inference: once inference is stuck, wired values are checked against their metavariables one at a time, upstream first, and a disagreement is an error on that wire. A metavariable inference leaves open takes the wired value. The definition uses the wired values.

The solver loop (`elaborate.ts::solve`): inference constraints and tasks to a fixpoint; then one wire check; then a constant approximation of a stuck `?n a… =?= t`; repeat until nothing moves. It runs first on the constraints of the values the definition uses, then on all of them, so a conflict between a used block and an unused one is blamed on the unused one.

An arm sees each index variable its constructor fixes replaced (`core/terms.mjs::refinement`). It also sees a scrutinee that is a local variable replaced by the constructor term, as Lean does, when the Lean printer does the same (`core/lean.mjs`, `refine`): every discriminant a distinct local variable, and neither the motive nor a local's type mentions one.

## Known gaps

- No `sorry` drafts for machines with missing inputs, and no floors.
