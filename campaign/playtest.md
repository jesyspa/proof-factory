# Campaign playtest, 2026-11-29

Played in headless Chromium through the editor's interface (Playwright, as `editor/e2e/` does), as a player who knows no Lean. Each level was played with only its palette, and its intro and outro were read. Most levels were played at 1440×900. Once the floors no longer fit, the later ones were played at 1900×1100.

Levels played:

- Propositional: all 20.
- Predicate: 1–11 and 14.
- Naturals: 1–6, 9, 10 and 17.
- Lists: 1–6.

Every level played can be solved. The fixes already on main are listed at the end. Everything else is below, most harmful first.

## Open problems

### 1. Wiring a Match's scrutinee first makes the docks vanish (fixed)

In Match (propositional 14) and Contradiction (18), wiring `h` into a new Match before its output is wired moves `h`, and the arms' docks, up to level 1. Until then the Match's motive is unknown and everything depends on it. The player wired a dock into the Match and saw the dock disappear. Each arm's result gap then reads `? (Or.inl (p ∧ q) (p ∧ r) k)`. Wiring the output to the result brings it all back.

*Screenshot:* the Match fills the floor. Its two arms, "Or.inl" and "Or.inr", have no docks, and their result gaps show long red `?` types. The `h` dock at the top of the floor is gone.

**Fixed.** While a Match's motive is unsolved, the analysis no longer counts the scrutinee, the indices or the arms' fields as things the result type depends on, so they stay on their level (`analyze.mjs`, before `placeOnLevels`). The Match intro still suggests wiring the output first, which shows the arms' expected types sooner.

### 2. The value level is hard to find, and crowded

Values sit on level 1, above the proofs. The player reaches it only with ▲, and no intro said so before this playtest. In Induction (naturals 10), wiring the Match's output to the result moves `n` up a level. The scrutinee must then be wired from level 1, and so must the arm's `k` into Self. The intro now says so.

Level 1 is also hard to read. It shows the locked statement's own machinery: Π zones, Build blocks, `Prop`, `Type`, `add`, `Eq` and `Nat.zero`. These look the same as the player's blocks. "All levels" draws every level over the others, and the result is unreadable.

*Screenshot:* in For all (predicate 1), "All levels" shows faint dashed wires crossing the floor. Two Π zones, `Type` and `Prop` blocks, and the player's Build half-covered by the statement's `h1` dock.

Suggestions:

- Dim the locked statement's internals more, or hide them.
- When a socket that still needs a wire is on another level, say so in Problems ("1 socket on level 1 not wired yet").

### 3. Floors are wider than the board on a laptop screen

At 1440×900 the board is 840 px wide. The floors are 960–1460 px wide. Docks are laid out left to right in binder order, 130 px apart: α, P, Q, a and so on, then the proofs. The value and type docks do not show on floor 0, but they still take space there. That pushes the proof docks and the result gap off to the right.

- In Fitting witness and Somewhere (predicate 8 and 9), `hq` is off-screen.
- In Pipeline (predicate 5), `hp` and the result are off-screen.

Headless Chromium draws no scrollbar, so nothing showed there was more to see.

Long dock types also overlap. In Pipeline, `hqr : (x2 : α) → Q x2 → R x2` covers most of `hpq : (x1 : α) → P x1 → Q x1`.

Spacing docks by the width of their labels makes the overlap go away. It also makes the floors even wider: Pipeline's grows from 1040 to about 1460 px. That change was tried and reverted. Docks need laying out per level, so that each level's docks share the horizontal space. A narrower side panel (420 px now) or a fit-to-width zoom at level start would also help.

### 4. Lessons that the checker solves for the player

The checker infers forced inputs. As a result, several levels pass without the player ever doing the thing their intro teaches.

- **Predicate 2–6** (Two inputs, Any value, Merge, Pipeline, Value zones): no value wire is ever needed. The checker infers `a` and `x` from the proofs. Predicate 2–11 all passed without a single wire on level 1. For all (predicate 1) was solved with one, and its value is probably inferred in the same way.
- **Naturals 9, Blueprint a machine:** congrArg's function is inferred from the goal, so the level solves without a blueprint. The same happens in Induction and every later congrArg proof.
- **Lists 6, Nothing last:** "blueprint a List.cons block whose head is already wired" is never needed, for the same reason.

As far as I can tell, no level needs the Blueprint toolbar button. Predicate 10, Blueprint, needs a λ zone (see 5).

This is a design decision. The options:

- Accept it, and reword these intros as "the factory can work this out; here is what it builds".
- Or have the checker not infer function-valued and value inputs in the levels that teach them.

### 5. Blueprint on a block abstracts its implicit inputs (fixed)

Blueprinting Exists.intro before its output is wired abstracts its type and predicate too. Wired into Exists.elim it then reports `Expected (w : α) → P w ∧ Q w → …, got (y : Type) → (z : y → Prop) → y → Exists y z`. Blueprinted blocks also hide their sockets at 100% zoom, so the player cannot click one to un-abstract it.

The old Blueprint intro described a function made from a whole wiring tree. The Blueprint button only abstracts one block's own sockets, so that function cannot be built that way. The intro now asks for a λ zone with two docks.

The underlying problem is in `model.mjs::toggleBlueprint`. It skips forced inputs only once they are forced. It should skip every input that can be forced (an implicit argument).

**Fixed.** The analysis marks a constant's implicit inputs (`implicit: true`, from `core/lean.mjs::implicitArguments`), and `toggleBlueprint` skips them and a Match's indices as well as forced inputs. Blueprinting Exists.intro now abstracts only `w` and `h`. A capped socket now shows its type at 100% zoom (see 6), so it can be clicked.

### 6. Socket types are hidden at the default zoom (fixed)

At 100% a closed block shows its unwired sockets as `?` and its wired ones as bare nubs. In Assembly the two And.intro sockets both read `?` and cannot be told apart. Or.elim and congrArg have the same problem.

**Fixed.** Zoomed out, an unwired or blueprint-capped socket shows its expected type, cut at 24 characters (the tooltip has all of it); wired and filled-in sockets stay bare nubs (`scene.mjs::labelFor`). The Assembly intro says so.

### 7. Notation differs between the floor, the intros and the Lean pane

Intros and outros use `∀ x, P x`, `¬p`, `∃ x, P x`, `p ∧ q` and `h t`. The floor and the To Lean pane show different forms:

| Where | Shows | Instead of |
| --- | --- | --- |
| docks | `(x : α) → P x` | `∀ x, P x` |
| docks | `Not p` | `¬p` |
| docks, result gap | `Exists α (fun x => P x ∧ Q x)` | `∃ x, P x ∧ Q x` |
| To Lean | `And p q`, `Or p q`, `Iff p q` | `p ∧ q`, `p ∨ q`, `p ↔ q` |
| To Lean | `Or.inr (a := q) x`, `Exists.intro (p := fun x1 => Q x1) x …` | `Or.inr x`, `Exists.intro x …` |
| To Lean | `(_hq : q)` | `(hq : q)` |
| To Lean | `match b, h with \| _, Eq.refl _ =>` | `match h with \| Eq.refl _ =>` |
| To Lean | `(y : And (P x) ((fun x1 => Q x1) x))` | `(y : P x ∧ Q x)` |

The outros quote the clean forms, so a newcomer comparing the outro with the To Lean pane sees two different programs.

### 8. Smaller problems

- **Arrows become docks** (propositional 10) looked the same as Delivery: the arrows had already become docks, and the goal `p → q → p` was shown nowhere. The level panel now shows the statement.
- The λ zone is titled "Blueprint λ" in chapter 1, before blueprints are introduced.
- Arm docks get default names (`k`, `j`, `i`, `x`, `w`), while the outros use `hp`, `hqr`, `h`, `t`. For List.cons, `h` and `t` would match the text.
- The title of a Match arm ("And.intro") overlaps the arm's first dock.
- A wire dragged out past the board selects text in the side panel.
- The Name field shows in level mode with no hint that it names the next dock.
- Zoom carries over from one level to the next.
- Two inputs (predicate 2) says "a Build has one socket per input, value and proof alike", but the value socket is filled in automatically.

## Fixed on main during the playtest

- **Hidden statement zones captured placed blocks.** A block placed under one of the statement's Π zones, on the level above, was put inside that zone. Its wires then failed with "A wire must stay in its zone", with no zone in sight. This broke the second λ zone in λ zone (propositional 11). Fixed in `model.mjs::zoneAt`.
- **Wrong definitions solved `def` levels.** Any body of the right type passed: `two := Nat.zero`, `plusTwo n := n`. A def now has to agree with the reference solution on sample inputs. Intros for plusTwo, pred, double and A list now say what to compute.
- **The second dock of a new λ zone covered the first.** The zone now widens for it.
- **Greek binders printed as `x`.** The To Lean pane printed `(x : Type)` for the statement's `(α : Type)`.
- **Backquotes showed literally.** Intros and outros now show backquoted spans as code.
- **The goal was not shown.** The level panel now shows the statement in Lean.
- **A misleading problem message.** "N inputs could not be inferred" for unwired proof sockets now reads "N sockets need a wire: the factory cannot fill them in".
- **Intro text:**
  - The other side asked for the q in `q ∧ r` when the goal needs r.
  - Delivery, Free sample, Build, λ zone and Match now say how to drag, place, Build, Add dock, and wire a Match's output first.
  - Iff now says which of Iff.mp and Iff.mpr goes which way.
  - Blueprint now describes the λ-zone solution.
  - Induction now points at the level above.
