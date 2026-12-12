namespace Floors

theorem pick_claim (Q : Nat → Prop) (h : ∀ n, Q n) : Q 3 :=
  h 3

theorem generalize (Q : Nat → Prop) (B : Nat → Prop) (h : ∀ n, Q n) : ∀ n, Q n ∨ B n :=
  fun (n : Nat) => Or.inl (h n)

theorem forall_trans (α : Type) (P : α → Prop) (Q : α → Prop) (h : ∀ x, P x → Q x) (hp : ∀ x, P x) : ∀ x, Q x :=
  fun (x : α) => h x (hp x)

theorem some_number (Q : Nat → Prop) (h : ∀ n, Q n) : ∃ n, Q n :=
  Exists.intro 7 (h 7)

theorem witness (α : Type) (P : α → Prop) (Q : α → Prop) (a : α) (b : α) (ha : P a) (hb : P b) (dry : Q b) : ∃ x, P x ∧ Q x :=
  Exists.intro b (And.intro hb dry)

theorem match_exists_build (P : Nat → Prop) (Q : Prop) (he : ∃ n, P n) (h : ∀ n, P n → Q) : Q :=
  match he with
  | Exists.intro w k => h w k

theorem match_exists (α : Type) (P : α → Prop) (Q : α → Prop) (h : ∃ x, P x ∧ Q x) : ∃ x, P x :=
  match h with
  | Exists.intro w k => Exists.intro w (And.left k)

theorem not_exists (α : Type) (P : α → Prop) (h : ∀ x, ¬P x) : ¬∃ x, P x :=
  fun (he : ∃ x, P x) => match he with
  | Exists.intro w hw => h w hw

theorem forall_not (α : Type) (P : α → Prop) (h : ¬∃ x, P x) : ∀ x, ¬P x :=
  fun (x : α) => fun (hp : P x) => h (Exists.intro (p := P) x hp)

theorem moved_witness (α : Type) (P : α → Prop) (Q : α → Prop) (f : α → α) (h : ∀ x, P x → Q (f x)) (he : ∃ x, P x) : ∃ y, Q y :=
  match he with
  | Exists.intro w k => Exists.intro (f w) (h w k)

end Floors
