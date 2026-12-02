# Lean semantics

## Verdicts

Lean 4 is the authority on whether a complete definition type-checks. Proof Factory must agree with Lean in both directions. Job completion can separately require the stated type or specific behavior; those requirements are not type-checking verdicts.

## Self recursion

Self follows Lean's ordinary structural recursion. All calls must decrease the same parameter, using a recursive constructor field exposed by an enclosing Match on that parameter or on one of its smaller fields. Matching a variable again after an enclosing Match split it does not expose a smaller field: the variable already stands for a constructor term. Reject recursion that would need a `termination_by` proof or measure; a structural decrease must already be evident from the matches.

## Dependent Match

Match refines constructor indices in each arm and generalizes dependent hypotheses automatically, as Lean's elaborator does. The refinement applies to wired values, their types and the arm's expected result. The player supplies no extra blocks to transport a value or generalize a hypothesis. For example, with `h : a = b` and `hb : P b`, matching on `h` makes `hb` usable as a proof of `P a` in the `Eq.refl` arm.

## Name identity

Give each declaration a unique internal name. Player names and prelude names must never collide internally, even when the displayed names coincide. Keep internal identifiers out of board labels.

## Universes

Universe polymorphism is future work. Use fixed sorts, including for the prelude signatures of universe-polymorphic Lean constants.

## Incomplete boards

Inference on an incomplete board is best effort. Fill in what the available constraints determine; leave unresolved inputs as holes. Never present an incorrect guess as an inferred value. A provisional inference is not a verdict on a complete definition.
