namespace Floors

inductive Vec (α : Type) : Nat → Type where
  | nil : Vec α 0
  | cons (n : Nat) (x : α) (xs : Vec α n) : Vec α (n + 1)

def no_items (α : Type) : Vec α 0 :=
  Vec.nil

def one_item (α : Type) (x : α) : Vec α 1 :=
  Vec.cons Nat.zero x (Vec.nil (α := α))

def first_item (α : Type) (n : Nat) (v : Vec α (n + 1)) : α :=
  match (motive := Vec α (n + 1) → α) v with
  | Vec.cons _ x _ => x

def copies (α : Type) (x : α) (n : Nat) : Vec α n :=
  match n with
  | Nat.zero => Vec.nil
  | Nat.succ k => Vec.cons k x (copies α x k)

def count (α : Type) (n : Nat) (v : Vec α n) : Nat :=
  match n, v with
  | _, Vec.nil => Nat.zero
  | _, Vec.cons k _ xs => Nat.succ (count α k xs)

theorem count_is_index (α : Type) (n : Nat) (v : Vec α n) : count α n v = n :=
  match n, v with
  | _, Vec.nil => Eq.refl (count α 0 (Vec.nil (α := α)))
  | _, Vec.cons k _ xs => congrArg (fun (r : Nat) => Nat.succ r) (count_is_index α k xs)

def join (α : Type) (m : Nat) (n : Nat) (xs : Vec α m) (ys : Vec α n) : Vec α (n + m) :=
  match m, xs with
  | _, Vec.nil => ys
  | _, Vec.cons k x t => Vec.cons (n + k) x (join α k n t ys)

def pair_up (α : Type) (β : Type) (n : Nat) (xs : Vec α n) (ys : Vec β n) : Vec (α × β) n :=
  match n, xs with
  | _, Vec.nil => Vec.nil
  | _, Vec.cons k x t => match (motive := Vec β (k + 1) → Vec (α × β) (k + 1)) ys with
    | Vec.cons _ y u => Vec.cons k (Prod.mk x y) (pair_up α β k t u)

def unpair (α : Type) (β : Type) (n : Nat) (v : Vec (α × β) n) : Vec α n × Vec β n :=
  match n, v with
  | _, Vec.nil => Prod.mk (Vec.nil (α := α)) (Vec.nil (α := β))
  | _, Vec.cons k p t => match p with
    | Prod.mk a b => match unpair α β k t with
      | Prod.mk xs ys => Prod.mk (Vec.cons k a xs) (Vec.cons k b ys)

def flatten (α : Type) (m : Nat) (n : Nat) (v : Vec (Vec α m) n) : Vec α (m * n) :=
  match n, v with
  | _, Vec.nil => Vec.nil
  | _, Vec.cons k row rest => join α m (m * k) row (flatten α m k rest)

end Floors
