namespace Floors

def two : Nat :=
  Nat.succ (Nat.succ Nat.zero)

def is_zero (n : Nat) : Bool :=
  match n with
  | Nat.zero => Bool.true
  | Nat.succ _ => Bool.false

def pred (n : Nat) : Nat :=
  match n with
  | Nat.zero => Nat.zero
  | Nat.succ k => k

def try_pred (n : Nat) : Unit ⊕ Nat :=
  match n with
  | Nat.zero => Sum.inl Unit.unit
  | Nat.succ k => Sum.inr k

def try_pred_twice (n : Nat) : Unit ⊕ Nat :=
  match try_pred n with
  | Sum.inl u => Sum.inl u
  | Sum.inr k => try_pred k

def double (n : Nat) : Nat :=
  match n with
  | Nat.zero => Nat.zero
  | Nat.succ k => Nat.succ (Nat.succ (double k))

def add (m : Nat) (n : Nat) : Nat :=
  match n with
  | Nat.zero => m
  | Nat.succ k => Nat.succ (add m k)

def mul (m : Nat) (n : Nat) : Nat :=
  match n with
  | Nat.zero => Nat.zero
  | Nat.succ k => mul m k + m

def iterate (f : Nat → Nat) (n : Nat) (x : Nat) : Nat :=
  match n with
  | Nat.zero => x
  | Nat.succ k => f (iterate f k x)

def half (n : Nat) : Nat :=
  match n with
  | Nat.zero => Nat.zero
  | Nat.succ k => match k with
    | Nat.zero => Nat.zero
    | Nat.succ j => Nat.succ (half j)

def try_sub (m : Nat) (n : Nat) : Unit ⊕ Nat :=
  match n with
  | Nat.zero => Sum.inr m
  | Nat.succ k => match try_sub m k with
    | Sum.inl u => Sum.inl u
    | Sum.inr d => try_pred d

end Floors
