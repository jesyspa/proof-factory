# Board presentation

## Notation

Prefer concise conventional notation, such as `0` rather than `Nat.zero` in a term. Keep constant-specific notation in [`core/notation.mjs`](../core/notation.mjs), not in the view. These are the current cases:

| Where | Rule |
| --- | --- |
| Block names (`blockLabel`) | `Nat.add` → `+`, `Nat.mul` → `*`, `Nat.le` → `≤`, `Nat.lt` → `<`. Other names are unchanged. |
| Term names (`termName`) | Only `Nat.zero` becomes `0`. |
| Applied constants (`logicNotation`) | `Eq`, `And`, `Or`, `Iff`, `Not`, `Prod` and `Sum` use `=`, `∧`, `∨`, `↔`, `¬`, `×` and `⊕`. The four arithmetic constants above use their operators. The table and renderer in `core/notation.mjs` govern arity and precedence. |

## Statements

Show a statement as written. Make floor inputs only from its explicit binders. An arrow or quantifier in the result stays there, and `¬p` stays `¬p` rather than becoming an implication.

## Socket labels

Label a socket with its type after substituting the values already wired. If the type depends on an unwired input, show a hole for that dependency. Show inferred values separately from the type label.

A raised input that is itself a proposition or a type shows its name and sort, as in `p : Prop`, so it cannot be mistaken for a proof of `p`.

## Board

Arrange dependencies so work flows from inputs to outputs; use higher decks for work that builds types. Route wires orthogonally around obstacles, with parallel lanes for distinct wires that run together. Docking changes the wire's appearance, not the proof.

Use zoom to reveal more detail about the same objects and hit targets. Keep the compact view legible with names first, then reveal port types, inferred values and internals without letting long types stretch a row. In the legacy editor, themes share a visual language: machine text is Lean, and shape and wiring distinguish the kinds of zones and blocks. Walls distinguish λ, blueprint and Π zones; Build takes its function on the left, and Self is a miniature of the machine. Match splits flow at the dispatch band and joins the arms' results at the collect band.
