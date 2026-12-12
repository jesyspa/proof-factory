namespace Floors

inductive Shape : Type where
  | triangle : Shape
  | square : Shape
  | arrow : Shape
  | turn (s : Shape) : Shape

def shape_reply (reply : Unit ⊕ Shape) : Option Shape :=
  match reply with
  | Sum.inl _ => Option.none
  | Sum.inr s => Option.some s

def with_default (d : Nat) (o : Option Nat) : Nat :=
  match o with
  | Option.none => d
  | Option.some reading => reading

def split_sides (x : Nat ⊕ Bool) : Option Nat × Option Bool :=
  match x with
  | Sum.inl n => Prod.mk (Option.some n) Option.none
  | Sum.inr b => Prod.mk Option.none (Option.some b)

def MaybePair : Type :=
  Option (Nat × Bool)

def MaybeTwo : Type → Type :=
  fun (α : Type) => Option (α × α)

def ReportTypes : Type :=
  MaybeTwo Nat × MaybeTwo Bool

def TwoDeep (F : Type → Type) : Type → Type :=
  fun (α : Type) => F (F α)

end Floors
