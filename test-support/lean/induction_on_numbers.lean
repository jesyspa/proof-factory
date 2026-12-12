namespace Floors

def double (n : Nat) : Nat :=
  match n with
  | Nat.zero => Nat.zero
  | Nat.succ k => Nat.succ (Nat.succ (double k))

theorem add_succ (m : Nat) (n : Nat) : m + Nat.succ n = Nat.succ (m + n) :=
  Eq.refl (m + Nat.succ n)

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

theorem add_assoc (a : Nat) (b : Nat) (c : Nat) : a + b + c = a + (b + c) :=
  match c with
  | Nat.zero => Eq.refl (a + b + Nat.zero)
  | Nat.succ k => succ_congr (a + b + k) (a + (b + k)) (add_assoc a b k)

theorem mul_one (n : Nat) : n * 1 = n :=
  zero_add n

theorem add_comm (m : Nat) (n : Nat) : m + n = n + m :=
  match n with
  | Nat.zero => Eq.symm (zero_add m)
  | Nat.succ k => Eq.trans (succ_congr (m + k) (k + m) (add_comm m k)) (Eq.symm (succ_add k m))

theorem add_right_comm (a : Nat) (b : Nat) (c : Nat) : a + b + c = a + c + b :=
  Eq.trans (add_assoc a b c) (Eq.trans (congrArg (fun (x : Nat) => a + x) (add_comm b c)) (Eq.symm (add_assoc a c b)))

theorem double_is_sum (n : Nat) : double n = n + n :=
  match n with
  | Nat.zero => Eq.refl (double Nat.zero)
  | Nat.succ k => succ_congr (Nat.succ (double k)) (Nat.succ k + k) (Eq.trans (succ_congr (double k) (k + k) (double_is_sum k)) (Eq.symm (succ_add k k)))

end Floors
