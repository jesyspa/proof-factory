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

def add_on_top (c : Color) (s : Shape) (i : Image) : Image :=
  Image.stack (Image.paint c s) i

def swap_stack (i : Image) : Image :=
  match i with
  | Image.paint c s => Image.paint c s
  | Image.stack top bottom => Image.stack bottom top

end Floors
