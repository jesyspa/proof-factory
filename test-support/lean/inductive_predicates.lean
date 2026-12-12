namespace Floors

inductive Even : Nat → Prop where
  | zero : Even 0
  | step (n : Nat) (h : Even n) : Even (n + 2)

theorem even_four : Even 4 :=
  Even.step (0 + 2) (Even.step 0 Even.zero)

theorem even_double (n : Nat) : Even (2 * n) :=
  match n with
  | Nat.zero => Even.zero
  | Nat.succ k => Even.step (2 * k) (even_double k)

theorem even_add (m : Nat) (n : Nat) (hm : Even m) (hn : Even n) : Even (m + n) :=
  match n, hn with
  | _, Even.zero => hm
  | _, Even.step k h' => Even.step (m + k) (even_add m k hm h')

theorem even_half (n : Nat) (h : Even n) : ∃ k : Nat, 2 * k = n :=
  match n, h with
  | _, Even.zero => Exists.intro 0 (Eq.refl (2 * 0))
  | _, Even.step m h' => match even_half m h' with
    | Exists.intro k hk => Exists.intro (Nat.succ k) (congrArg (fun (x : Nat) => x + 2) hk)

theorem even_or_next (n : Nat) : Even n ∨ Even (n + 1) :=
  match n with
  | Nat.zero => Or.inl Even.zero
  | Nat.succ k => match even_or_next k with
    | Or.inl a => Or.inr (Even.step k a)
    | Or.inr b => Or.inl b

theorem even_iff_double (n : Nat) : Even n ↔ (∃ k : Nat, 2 * k = n) :=
  Iff.intro (fun (h : Even n) => even_half n h) (fun (e : ∃ k : Nat, 2 * k = n) => match (motive := (∃ k : Nat, 2 * k = n) → Even n) e with
  | Exists.intro k hk => match hk with
    | Eq.refl _ => even_double k)

end Floors
