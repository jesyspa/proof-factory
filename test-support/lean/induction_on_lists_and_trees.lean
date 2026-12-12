namespace Floors

inductive Tree (α : Type) : Type where
  | leaf : Tree α
  | node (left : Tree α) (value : α) (right : Tree α) : Tree α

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

def mirror (α : Type) (t : Tree α) : Tree α :=
  match t with
  | Tree.leaf => Tree.leaf
  | Tree.node l x r => Tree.node (mirror α r) x (mirror α l)

theorem succ_congr (a : Nat) (b : Nat) (h : a = b) : Nat.succ a = Nat.succ b :=
  congrArg (fun (x : Nat) => Nat.succ x) h

theorem zero_add (n : Nat) : 0 + n = n :=
  match n with
  | Nat.zero => Eq.refl (0 + Nat.zero)
  | Nat.succ k => succ_congr (0 + k) k (zero_add k)

theorem succ_add (m : Nat) (n : Nat) : Nat.succ m + n = Nat.succ (m + n) :=
  match n with
  | Nat.zero => Eq.refl (Nat.succ m + Nat.zero)
  | Nat.succ k => succ_congr (Nat.succ m + k) (Nat.succ (m + k)) (succ_add m k)

theorem add_comm (m : Nat) (n : Nat) : m + n = n + m :=
  match n with
  | Nat.zero => Eq.symm (zero_add m)
  | Nat.succ k => Eq.trans (succ_congr (m + k) (k + m) (add_comm m k)) (Eq.symm (succ_add k m))

theorem length_append (α : Type) (xs : List α) (ys : List α) : length α (append α xs ys) = length α ys + length α xs :=
  match xs with
  | List.nil => Eq.refl (length α (append α (List.nil (α := α)) ys))
  | List.cons _ t => congrArg (fun (n : Nat) => Nat.succ n) (length_append α t ys)

theorem append_nil (α : Type) (xs : List α) : append α xs (List.nil (α := α)) = xs :=
  match xs with
  | List.nil => Eq.refl (append α (List.nil (α := α)) (List.nil (α := α)))
  | List.cons h t => congrArg (fun (r : List α) => List.cons h r) (append_nil α t)

theorem reverse_append_singleton (α : Type) (xs : List α) (x : α) : reverse α (append α xs (List.cons x (List.nil (α := α)))) = List.cons x (reverse α xs) :=
  match xs with
  | List.nil => Eq.refl (reverse α (append α (List.nil (α := α)) (List.cons x (List.nil (α := α)))))
  | List.cons h t => congrArg (fun (r : List α) => append α r (List.cons h (List.nil (α := α)))) (reverse_append_singleton α t x)

theorem reverse_reverse (α : Type) (xs : List α) : reverse α (reverse α xs) = xs :=
  match xs with
  | List.nil => Eq.refl (reverse α (reverse α (List.nil (α := α))))
  | List.cons h t => Eq.trans (reverse_append_singleton α (reverse α t) h) (congrArg (fun (r : List α) => List.cons h r) (reverse_reverse α t))

theorem mirror_mirror (α : Type) (t : Tree α) : mirror α (mirror α t) = t :=
  match t with
  | Tree.leaf => Eq.refl (mirror α (mirror α (Tree.leaf (α := α))))
  | Tree.node l x r => Eq.trans (congrArg (fun (a : Tree α) => Tree.node a x (mirror α (mirror α r))) (mirror_mirror α l)) (congrArg (fun (b : Tree α) => Tree.node l x b) (mirror_mirror α r))

theorem length_reverse (α : Type) (xs : List α) : length α (reverse α xs) = length α xs :=
  match xs with
  | List.nil => Eq.refl (length α (reverse α (List.nil (α := α))))
  | List.cons h t => Eq.trans (length_append α (reverse α t) (List.cons h (List.nil (α := α)))) (Eq.trans (add_comm (length α (List.cons h (List.nil (α := α)))) (length α (reverse α t))) (succ_congr (length α (reverse α t)) (length α t) (length_reverse α t)))

end Floors
