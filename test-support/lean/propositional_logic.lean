namespace Floors

theorem use_rule (Red : Prop) (Lit : Prop) (arrow : Red) (lamp : Red → Lit) : Lit :=
  lamp arrow

theorem use_true (Lit : Prop) (test : True → Lit) : Lit :=
  test True.intro

theorem both (Red : Prop) (Lit : Prop) (arrow : Red) (lamp : Lit) : Red ∧ Lit :=
  And.intro arrow lamp

theorem end_signals (Red : Prop) (Lit : Prop) (Open : Prop) (front : Red ∧ Lit) (back : Lit ∧ Open) : Red ∧ Open :=
  And.intro (And.left front) (And.right back)

theorem both_panels (Red : Prop) (Lit : Prop) (Open : Prop) (lamp : Lit) : (Red ∨ Lit) ∧ (Lit ∨ Open) :=
  And.intro (Or.inr (a := Red) lamp) (Or.inl (b := Open) lamp)

theorem cases (Red : Prop) (Lit : Prop) (Open : Prop) (signal : Red ∨ Lit) (sensor : Red → Open) (lamp : Lit → Open) : Open :=
  match signal with
  | Or.inl a => sensor a
  | Or.inr b => lamp b

theorem signal_rule (Red : Prop) (Lit : Prop) (Open : Prop) (lamp : Lit) (gate : Red → Open) : Red → Lit ∧ Open :=
  fun (arrow : Red) => And.intro lamp (gate arrow)

theorem compose (Red : Prop) (Lit : Prop) (Open : Prop) (sensor : Red → Lit) (gate : Lit → Open) : Red → Open :=
  fun (a : Red) => gate (sensor a)

theorem from_curried (Red : Prop) (Lit : Prop) (Open : Prop) (gate : Red → Lit → Open) : Red ∧ Lit → Open :=
  fun (x : Red ∧ Lit) => match x with
  | And.intro a b => gate a b

theorem not_elim (Lit : Prop) (on : Lit) (off : ¬Lit) : False :=
  off on

theorem modus_tollens (Red : Prop) (Lit : Prop) (sensor : Red → Lit) (off : ¬Lit) : ¬Red :=
  fun (a : Red) => off (sensor a)

theorem double_negation (p : Prop) (hp : p) : ¬¬p :=
  fun (hnp : ¬p) => hnp hp

theorem explosion (p : Prop) (h : False) : p :=
  nomatch h

theorem contradiction (p : Prop) (q : Prop) (hp : p) (hnp : ¬p) : q :=
  nomatch hnp hp

theorem not_or_to_and_not (p : Prop) (q : Prop) (h : ¬(p ∨ q)) : ¬p ∧ ¬q :=
  And.intro (fun (hp : p) => h (Or.inl (b := q) hp)) (fun (hq : q) => h (Or.inr (a := p) hq))

theorem or_not_to_not_and (p : Prop) (q : Prop) (h : ¬p ∨ ¬q) : ¬(p ∧ q) :=
  fun (hpq : p ∧ q) => match h with
  | Or.inl hnp => hnp (And.left hpq)
  | Or.inr hnq => hnq (And.right hpq)

theorem and_or (p : Prop) (q : Prop) (r : Prop) (h : p ∧ (q ∨ r)) : p ∧ q ∨ p ∧ r :=
  match h with
  | And.intro hp hqr => match hqr with
    | Or.inl hq => Or.inl (And.intro hp hq)
    | Or.inr hr => Or.inr (And.intro hp hr)

theorem sensor_rule (Red : Prop) (Lit : Prop) (sensor : Red → Lit) (onlyRed : Lit → Red) : Red ↔ Lit :=
  Iff.intro sensor onlyRed

theorem not_iff (Red : Prop) (Lit : Prop) (sensor : Red ↔ Lit) : ¬Red ↔ ¬Lit :=
  Iff.intro (fun (other : ¬Red) => fun (lit : Lit) => other (Iff.mpr sensor lit)) (fun (off : ¬Lit) => fun (red : Red) => off (Iff.mp sensor red))

end Floors
