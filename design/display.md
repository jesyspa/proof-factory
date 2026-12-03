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

Arrange dependencies so work flows from inputs to outputs, at the [heights](#heights) below. Route wires orthogonally around obstacles, with parallel lanes for distinct wires that run together. Docking changes the wire's appearance, not the proof.

Use zoom to reveal more detail about the same objects and hit targets. Keep the compact view legible with names first, then reveal port types, inferred values and internals without letting long types stretch a row. In the legacy editor, themes share a visual language: machine text is Lean, and shape and wiring distinguish the kinds of zones and blocks. Walls distinguish λ, blueprint and Π zones; Build takes its function on the left, and Self is a miniature of the machine. Match splits flow at the dispatch band and joins the arms' results at the collect band.

## Heights

Use these rules for any board that has more than one deck. Decks are heights in one room.

Which deck:

- Each connection is on one deck. What is at deck n+1 determines the types of what is at deck n; it need not be a type itself. For example, `congrArg` takes its function on deck 1, because the function determines the type of the result.
- The player puts each thing at the deck where it has to connect, even where the floor starts lower. Wiring never moves a thing to another deck.
- A level sets the deck its floor starts at, point by point. Nothing goes below the floor. Players cannot change it.
- A wire runs on one deck. The exception is an input used on several decks, which runs on the highest of them and goes down to the others.

What the player sees:

- Show every height in one picture. Never add a control that switches between decks or kinds of view.
- Draw the room tilted, so that the front of anything tall shows and text stays upright.
- A thing above its floor stands on posts. Only wires may pass under it.
- A machine with sockets on several decks is stepped: each part is as tall as its sockets need.
- Inputs enter at their own deck. The highest inputs enter through the top wall or the step above them; lower inputs enter through the front of the step above so the raised floor does not hide them. Leave room for whatever on deck 1 the types on deck 0 depend on.
- Draw the machines that build the statement, at their heights. An early level that has not introduced them may open with them out of view, where moving the view reveals them.

Placing a block:

- Choosing what feeds a socket puts the new block on that socket's deck.
- A block can be raised and lowered while it is carried.
