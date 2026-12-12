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

inductive Design : Type where
  | plain (shape : Shape) : Design
  | solid (ink : Color) (shape : Shape) : Design
  | duo (upper : Color) (lower : Color) (shape : Shape) : Design

def add_on_top (c : Color) (s : Shape) (i : Image) : Image :=
  Image.stack (Image.paint c s) i

def swap_stack (i : Image) : Image :=
  match i with
  | Image.paint c s => Image.paint c s
  | Image.stack top bottom => Image.stack bottom top

def two_inks (upper : Color) (lower : Color) (s : Shape) : Design :=
  Design.duo upper lower s

def print_design (d : Design) (fallback : Color) : Image :=
  match d with
  | Design.plain shape => Image.paint fallback shape
  | Design.solid ink shape => Image.paint ink shape
  | Design.duo upper lower shape => Image.stack (Image.paint upper shape) (Image.paint lower shape)

def packing_trays (i : Image) : Nat :=
  match i with
  | Image.paint _ _ => 1
  | Image.stack top bottom => Nat.add (match (motive := Image → Nat) top with
    | Image.paint _ _ => 1
    | Image.stack _ _ => 2) (match (motive := Image → Nat) bottom with
    | Image.paint _ _ => 1
    | Image.stack _ _ => 2)

end Floors
