namespace Floors

inductive Shape : Type where
  | triangle : Shape
  | square : Shape
  | arrow : Shape
  | turn (s : Shape) : Shape

inductive Color : Type where
  | red : Color
  | blue : Color
  | yellow : Color

inductive Batch : Nat → Type where
  | copies (n : Nat) (s : Shape) : Batch n

structure Box : Type where
  count : Nat
  batch : Batch count

def pair_types (n : Nat) (b : Bool) : Nat × Bool :=
  Prod.mk n b

def pair_values (s : Shape) (c : Color) : Color × Shape :=
  Prod.mk c s

def switch (α : Type) (b : Bool) (yes : α) (no : α) : α :=
  match b with
  | Bool.false => no
  | Bool.true => yes

def independent (useRed : Bool) (useArrow : Bool) : Color × Shape :=
  Prod.mk (switch Color useRed Color.red Color.blue) (switch Shape useArrow Shape.arrow Shape.square)

def whole_pair (first : Color × Shape) (second : Color × Shape) (b : Bool) : Color × Shape :=
  switch (Color × Shape) b first second

def route (α : Type) (b : Bool) (x : α) (y : α) : α × α :=
  Prod.mk (switch α b x y) (switch α b y x)

def batch (n : Nat) (s : Shape) : Batch n :=
  Batch.copies n s

def batch_switch (b : Bool) : Box :=
  Box.mk (switch Nat b 3 5) (Batch.copies (switch Nat b 3 5) (switch Shape b Shape.arrow Shape.square))

end Floors
