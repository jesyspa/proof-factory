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

inductive Image : Type where
  | paint (c : Color) (s : Shape) : Image
  | stack (top : Image) (bottom : Image) : Image

def wrap (c : Color) : Shape ⊕ Color :=
  Sum.inr c

def fill_part (x : Shape ⊕ Color) (d : Color) (t : Shape) : Image :=
  match x with
  | Sum.inl s => Image.paint d s
  | Sum.inr c => Image.paint c t

def mirror (x : Shape ⊕ Color) : Color ⊕ Shape :=
  match x with
  | Sum.inl s => Sum.inr s
  | Sum.inr c => Sum.inl c

def turn_if (b : Bool) (s : Shape) : Shape :=
  match b with
  | Bool.false => s
  | Bool.true => Shape.turn s

def both_true (a : Bool) (b : Bool) : Bool :=
  match a with
  | Bool.false => Bool.false
  | Bool.true => b

def swap_red_blue (c : Color) : Color :=
  match c with
  | Color.red => Color.blue
  | Color.blue => Color.red
  | Color.yellow => Color.yellow

def nothing (b : Bool) (s : Shape) : Unit ⊕ Shape :=
  match b with
  | Bool.false => Sum.inl Unit.unit
  | Bool.true => Sum.inr s

def regroup (x : Shape ⊕ Color ⊕ Nat) : (Shape ⊕ Color) ⊕ Nat :=
  match x with
  | Sum.inl s => Sum.inl (Sum.inl (β := Color) s)
  | Sum.inr y => match y with
    | Sum.inl c => Sum.inl (Sum.inr (α := Shape) c)
    | Sum.inr n => Sum.inr n

def same_side (x : Shape ⊕ Color) (y : Shape ⊕ Color) : Bool :=
  match x with
  | Sum.inl _ => match y with
    | Sum.inl _ => Bool.true
    | Sum.inr _ => Bool.false
  | Sum.inr _ => match y with
    | Sum.inl _ => Bool.false
    | Sum.inr _ => Bool.true

end Floors
