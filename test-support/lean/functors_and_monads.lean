namespace Floors

structure State (α : Type) : Type where
  run : Nat → α × Nat

def option_map (f : Nat → Nat) (o : Option Nat) : Option Nat :=
  match o with
  | Option.none => Option.none
  | Option.some a => Option.some (f a)

def and_then (α : Type) (β : Type) (box : Option α) (f : α → Option β) : Option β :=
  match box with
  | Option.none => Option.none
  | Option.some x => f x

def three_steps (step : Nat → Option Nat) (n : Nat) : Option Nat :=
  and_then Nat Nat (and_then Nat Nat (step n) step) step

def add_maybe (a : Option Nat) (b : Option Nat) : Option Nat :=
  and_then Nat Nat a (fun (x : Nat) => and_then Nat Nat b (fun (y : Nat) => Option.some (x + y)))

def for_each (α : Type) (β : Type) (xs : List α) (f : α → List β) : List β :=
  match xs with
  | List.nil => List.nil
  | List.cons h t => List.append (f h) (for_each α β t f)

def all_pairs (α : Type) (β : Type) (xs : List α) (ys : List β) : List (α × β) :=
  for_each α (α × β) xs (fun (x : α) => for_each β (α × β) ys (fun (y : β) => List.cons (Prod.mk x y) (List.nil (α := α × β))))

def tick : State Nat :=
  State.mk (fun (n : Nat) => Prod.mk n (Nat.succ n))

def two_readings (n : Nat) : Nat × Nat :=
  match tick.run n with
  | Prod.mk a m => match tick.run m with
    | Prod.mk b _ => Prod.mk a b

def pass_count (α : Type) (β : Type) (first : State α) (f : α → State β) : State β :=
  State.mk (fun (s : Nat) => match (motive := α × Nat → β × Nat) first.run s with
  | Prod.mk x next => (f x).run next)

def count_twice : State (Nat × Nat) :=
  pass_count Nat (Nat × Nat) tick (fun (before : Nat) => pass_count Nat (Nat × Nat) tick (fun (after : Nat) => State.mk (fun (n : Nat) => Prod.mk (Prod.mk before after) n)))

def all_or_nothing (α : Type) (β : Type) (step : α → Option β) (xs : List α) : Option (List β) :=
  match xs with
  | List.nil => Option.some (List.nil (α := β))
  | List.cons h t => and_then β (List β) (step h) (fun (y : β) => and_then (List β) (List β) (all_or_nothing α β step t) (fun (ys : List β) => Option.some (List.cons y ys)))

def number_all (α : Type) (xs : List α) : State (List (Nat × α)) :=
  match xs with
  | List.nil => State.mk (fun (s : Nat) => Prod.mk (List.nil (α := Nat × α)) s)
  | List.cons h t => pass_count Nat (List (Nat × α)) tick (fun (n : Nat) => pass_count (List (Nat × α)) (List (Nat × α)) (number_all α t) (fun (rest : List (Nat × α)) => State.mk (fun (s : Nat) => Prod.mk (List.cons (Prod.mk n h) rest) s)))

end Floors
