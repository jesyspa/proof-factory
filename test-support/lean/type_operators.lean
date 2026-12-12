namespace Floors

def with_default (d : Nat) (o : Option Nat) : Nat :=
  match o with
  | Option.none => d
  | Option.some a => a

def first_of (a : Option Nat) (b : Option Nat) (d : Nat) : Nat :=
  match a with
  | Option.none => match b with
    | Option.none => d
    | Option.some y => y
  | Option.some x => x

def split_sides (x : Nat ⊕ Bool) : Option Nat × Option Bool :=
  match x with
  | Sum.inl n => Prod.mk (Option.some n) Option.none
  | Sum.inr b => Prod.mk Option.none (Option.some b)

def MaybePair : Type :=
  Option (Nat × Bool)

def MaybeTwo : Type → Type :=
  fun (α : Type) => Option (α × α)

def TwoDeep (F : Type → Type) : Type → Type :=
  fun (α : Type) => F (F α)

end Floors
