namespace Floors

def both_true (a : Bool) (b : Bool) : Bool :=
  match a with
  | Bool.false => Bool.false
  | Bool.true => b

theorem two_plus_two : 2 + 2 = 4 :=
  Eq.refl 4

theorem both_false : both_true Bool.true Bool.false = Bool.false :=
  Eq.refl Bool.false

theorem both_same (b : Bool) : both_true b b = b :=
  match b with
  | Bool.false => Eq.refl (both_true Bool.false Bool.false)
  | Bool.true => Eq.refl (both_true Bool.true Bool.true)

theorem either_order (a : Bool) (b : Bool) : both_true a b = both_true b a :=
  match a with
  | Bool.false => match b with
    | Bool.false => Eq.refl (both_true Bool.false Bool.false)
    | Bool.true => Eq.refl (both_true Bool.false Bool.true)
  | Bool.true => match b with
    | Bool.false => Eq.refl (both_true Bool.true Bool.false)
    | Bool.true => Eq.refl (both_true Bool.true Bool.true)

theorem use_the_result (a : Bool) (b : Bool) (h : both_true a b = Bool.true) : a = Bool.true :=
  match a with
  | Bool.false => h
  | Bool.true => Eq.refl Bool.true

end Floors
