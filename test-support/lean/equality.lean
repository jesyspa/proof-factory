namespace Floors

theorem reflexive (α : Type) (a : α) : a = a :=
  Eq.refl a

theorem symmetric (α : Type) (a : α) (b : α) (h : a = b) : b = a :=
  match h with
  | Eq.refl _ => Eq.refl a

theorem substitute (α : Type) (P : α → Prop) (a : α) (b : α) (h : a = b) (ha : P a) : P b :=
  match h with
  | Eq.refl _ => ha

theorem flip_rule (α : Type) (f : α → α) (h : ∀ x : α, f x = x) (a : α) : a = f a :=
  Eq.symm (h a)

theorem chain_two (α : Type) (a : α) (b : α) (c : α) (hab : a = b) (hbc : b = c) : a = c :=
  Eq.trans hab hbc

theorem equation_chain (α : Type) (a : α) (b : α) (c : α) (hab : a = b) (hcb : c = b) : a = c :=
  Eq.trans hab (Eq.symm hcb)

theorem congruence (α : Type) (β : Type) (f : α → β) (a : α) (b : α) (h : a = b) : f a = f b :=
  congrArg f h

theorem congr_chain (α : Type) (g : α → α) (a : α) (b : α) (c : α) (h : a = b) (k : g b = c) : g a = c :=
  Eq.trans (congrArg g h) k

theorem both_arguments (α : Type) (β : Type) (f : α → α → β) (a : α) (b : α) (c : α) (d : α) (hab : a = b) (hcd : c = d) : f a c = f b d :=
  Eq.trans (congrArg (fun (x : α) => f x c) hab) (congrArg (f b) hcd)

theorem through_witness (α : Type) (β : Type) (f : α → β) (a : α) (b : β) (h : ∃ x : α, x = a ∧ f x = b) : f a = b :=
  match h with
  | Exists.intro _ k => Eq.trans (congrArg f (Eq.symm (And.left k))) (And.right k)

end Floors
