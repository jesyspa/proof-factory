# Board presentation

## Notation

Prefer concise conventional notation, such as `0` rather than `Nat.zero` in a term. Keep constant-specific notation in [`core/notation.ts`](../core/notation.ts), not in the view. These are the current cases:

| Where | Rule |
| --- | --- |
| Block names (`blockLabel`) | `Nat.add` → `+`, `Nat.mul` → `*`, `Nat.le` → `≤`, `Nat.lt` → `<`. Other names are unchanged. |
| Term names (`termName`) | Only `Nat.zero` becomes `0`. |
| Applied constants (`logicNotation`) | `Eq`, `And`, `Or`, `Iff`, `Not`, `Prod` and `Sum` use `=`, `∧`, `∨`, `↔`, `¬`, `×` and `⊕`. The four arithmetic constants above use their operators. The table and renderer in `core/notation.ts` govern arity and precedence. |

## Statements

Show a statement as written. Make floor inputs only from its explicit binders. An arrow or quantifier in the result stays there, and `¬p` stays `¬p` rather than becoming an implication.

## Socket labels

Label a socket with its type after substituting the values already wired. If the type depends on an unwired input, show a hole for that dependency. Name each block socket on an inset tag; show the expected type below the name when known. The Match socket for the type its arms must return is labelled `result type`. Keep the full name, type, and any inferred value available on the socket tooltip.

A raised input that is itself a proposition or a type shows its name and sort, as in `p : Prop`, so it cannot be mistaken for a proof of `p`.

## Board

Lay out a fresh board in dependency rows, with sources above what they feed. Draw orthogonal wires and give overlapping approaches to top sockets separate horizontal lanes. Type wires are dashed, proof wires heavier, and data wires solid. Build takes its function on the left; other sockets take their wires from above. An outlet's symmetric type tag sits flush against the bottom of its block, or the right edge of a blueprint, λ or Π. A Match's constructor arms fill the space below its header as columns. A gutter leaves space for wires between arms; moving its divider trades width between the two adjacent arms.

Zone inputs are slanted tags at the tops of their layers. A tag names the input and its type, with the outlet below the text and a compartment on the left for a type socket when present. An arm's inputs align with the start of their region beneath its header. The result tag sits flush against the bottom wall of the floor. It has the opposite slant, a value socket above the text and a compartment when the result type is wired separately.

Keep sizes stable under zoom. Larger views reveal details of the same parts: port information, and for constants, the layers that build their signature. Full text remains available when labels are shortened.

## Heights

A layer is a height relative to its containing zone. Work on layer n+1 determines types on layer n, and need not itself be a type. For example, `congrArg` takes its function on layer 1 relative to its block because that function determines the result type. Each connection is on one layer, except a zone input used on several layers: the input sits on the highest layer it is used on and can feed lower ones. The statement's parts stand on the layers they feed.

Show the layers from directly above as flat regions. Layer 0 is the floor, with the result at its bottom. Layer 1 is the band around and above it. Layers 2 and up are rectangular islands that start at the room's top wall beside its title. Higher islands nest at the top of lower ones. Each island's exposed region has its own layer label and any input tags. Blocks stand on the region where they are placed, and a zone can grow to hold its contents.

Choosing a palette block to feed a selected socket places it on that socket's layer. Players can also raise or lower selected blocks where the job permits it. The rules for connections live in [`layers.ts`](../next/app/layers.ts).
