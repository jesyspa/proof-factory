namespace Floors

inductive Tree (α : Type) : Type where
  | leaf : Tree α
  | node (left : Tree α) (value : α) (right : Tree α) : Tree α

def two_list (m : Nat) (n : Nat) : List Nat :=
  List.cons m (List.cons n (List.nil (α := Nat)))

def first_or (d : Nat) (xs : List Nat) : Nat :=
  match xs with
  | List.nil => d
  | List.cons h _ => h

def length (α : Type) (xs : List α) : Nat :=
  match xs with
  | List.nil => Nat.zero
  | List.cons _ t => Nat.succ (length α t)

def append (α : Type) (xs : List α) (ys : List α) : List α :=
  match xs with
  | List.nil => ys
  | List.cons h t => List.cons h (append α t ys)

def map (α : Type) (β : Type) (f : α → β) (xs : List α) : List β :=
  match xs with
  | List.nil => List.nil
  | List.cons h t => List.cons (f h) (map α β f t)

def reverse (α : Type) (xs : List α) : List α :=
  match xs with
  | List.nil => List.nil
  | List.cons h t => append α (reverse α t) (List.cons h (List.nil (α := α)))

def single (α : Type) (x : α) : Tree α :=
  Tree.node (Tree.leaf (α := α)) x (Tree.leaf (α := α))

def top_or (d : Nat) (t : Tree Nat) : Nat :=
  match t with
  | Tree.leaf => d
  | Tree.node _ x _ => x

def mirror (α : Type) (t : Tree α) : Tree α :=
  match t with
  | Tree.leaf => Tree.leaf
  | Tree.node l x r => Tree.node (mirror α r) x (mirror α l)

def total (t : Tree Nat) : Nat :=
  match t with
  | Tree.leaf => Nat.zero
  | Tree.node l x r => total l + x + total r

def flatten (α : Type) (t : Tree α) : List α :=
  match t with
  | Tree.leaf => List.nil
  | Tree.node l x r => append α (flatten α l) (List.cons x (flatten α r))

def zip (α : Type) (β : Type) (xs : List α) (ys : List β) : List (α × β) :=
  match xs with
  | List.nil => List.nil
  | List.cons h t => match ys with
    | List.nil => List.nil
    | List.cons h' t' => List.cons (Prod.mk h h') (zip α β t t')

end Floors
