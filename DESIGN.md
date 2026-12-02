# Proof Factory design

Use this map when changing how Proof Factory checks or presents a machine. [design/](design/) records settled decisions, not implementation status or working notes.

- [Lean is the authority](design/lean.md#verdicts). Proof Factory's type-checking verdict agrees with Lean 4's verdict on the same definition.
- [Self uses structural recursion](design/lean.md#self-recursion). A recursive call must decrease by Lean's ordinary structural rules, without a user-supplied termination argument.
- [Dependent Match is automatic](design/lean.md#dependent-match). Refine and generalize the arm's context as Lean does, without extra blocks.
- [Names stay distinct](design/lean.md#name-identity). Internal names are unique even when player and prelude names look the same.
- [Universes are fixed for now](design/lean.md#universes). Universe polymorphism is future work.
- [Inference is best effort](design/lean.md#incomplete-boards). On an incomplete board, infer what the wiring determines and leave a hole rather than infer something wrong.
- [Campaigns show before they ask](design/teaching.md). Show an operation, give a half-built example, then have the player construct one.
- [Notation is conventional and centralized](design/display.md#notation). Prefer concise Lean notation to spelled-out names, and keep the notation rules in `core/notation.mjs`.
- [Statements keep their written shape](design/display.md#statements). Only explicit binders become floor inputs.
- [Socket labels show types](design/display.md#socket-labels). Use the wired values in the type and show holes for unwired dependencies.
- [The board shows flow and reveals detail with zoom](design/display.md#board). Keep dependencies visible without making players relearn the board at each scale.
