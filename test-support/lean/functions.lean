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

def pick_shape (c : Color) (s : Shape) : Shape :=
  s

def turn_shape (s : Shape) : Shape :=
  Shape.turn s

def turn_twice (s : Shape) : Shape :=
  Shape.turn (Shape.turn s)

def first_floor (c : Color) (s : Shape) : Image :=
  Image.paint c (Shape.turn s)

def blue_arrow : Image :=
  Image.paint Color.blue Shape.arrow

def shape_and_turn (c : Color) (s : Shape) : Image :=
  Image.stack (Image.paint c s) (Image.paint c (Shape.turn s))

def badge_zone (s : Shape) : Image :=
  Image.stack (Image.paint Color.yellow s) (Image.paint Color.yellow (Shape.turn s))

def two_badges : Shape → Image :=
  fun (x : Shape) => Image.stack (Image.paint Color.yellow x) (Image.paint Color.yellow (Shape.turn x))

def paint_with (top : Color) (bottom : Color) : Shape → Image :=
  fun (s : Shape) => Image.stack (Image.paint top s) (Image.paint bottom (Shape.turn s))

def apply (f : Shape → Image) (s : Shape) : Image :=
  f s

def twice (f : Shape → Shape) (s : Shape) : Shape :=
  f (f s)

def pick_color (f : Color → Shape → Image) (c : Color) : Shape → Image :=
  f c

def paint_any : Color → Shape → Image :=
  fun (c : Color) => fun (s : Shape) => Image.stack (Image.paint c s) (Image.paint Color.yellow s)

def paint_blueprint : Color → Shape → Image :=
  fun (c : Color) => fun (s : Shape) => Image.paint c s

def plus_five (n : Nat) : Nat :=
  n + 5

end Floors
