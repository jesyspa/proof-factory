namespace Floors

theorem excluded_middle (Red : Prop) (Pass : Prop) (onRed : Red → Pass) (onOther : ¬Red → Pass) : Pass :=
  match Classical.em Red with
  | Or.inl a => onRed a
  | Or.inr b => onOther b

theorem by_contrapositive (Red : Prop) (Lit : Prop) (h : ¬Red → ¬Lit) (on : Lit) : Red :=
  match Classical.em Red with
  | Or.inl a => a
  | Or.inr b => nomatch h b on

theorem de_morgan (p : Prop) (q : Prop) (h : ¬(p ∧ q)) : ¬p ∨ ¬q :=
  match Classical.em p with
  | Or.inl hp => Or.inr (fun (hq : q) => h (And.intro hp hq))
  | Or.inr hnp => Or.inl hnp

theorem not_not_elim (p : Prop) (q : Prop) (h : ¬¬p) (hpq : p → q) : q :=
  match Classical.em p with
  | Or.inl hp => hpq hp
  | Or.inr hnp => nomatch h hnp

theorem forall_em (Faulty : Nat → Prop) : (∀ n, ¬Faulty n) ∨ (¬∀ n, ¬Faulty n) :=
  Classical.em (∀ n, ¬Faulty n)

theorem no_counterexample (α : Type) (P : α → Prop) (h : ¬∃ x, ¬P x) : ∀ x, P x :=
  fun (x : α) => match Classical.em (P x) with
  | Or.inl hp => hp
  | Or.inr hnp => nomatch h (Exists.intro (p := fun (x1 : α) => ¬P x1) x hnp)

theorem exists_counterexample (α : Type) (P : α → Prop) (h : ¬∀ x, P x) : ∃ x, ¬P x :=
  match Classical.em (∃ x, ¬P x) with
  | Or.inl he => he
  | Or.inr hne => nomatch h (no_counterexample α (fun (x : α) => P x) hne)

end Floors
