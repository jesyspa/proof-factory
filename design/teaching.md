# Teaching

Use this when choosing campaign jobs, their order and their starting boards.

## Show, half-build, construct

Introduce each mechanic in three steps:

1. Show: the board opens with the operation built, except for one gap with an obvious filling.
2. Half-build: part of the construction is given, and the player supplies the rest.
3. Construct: the player builds the operation for a new goal.

For example, addition opens mostly built, and a later job asks for multiplication.

A step may be skipped when the mechanic is a single block or appears in only one job. A later job can be the construction step for several mechanics at once, as long as each has been shown and half-built before it.

## One new idea at a time

A job introduces one mechanic. When a job would combine several new ones, give each its own earlier job, or supply all but one on the starting board.

## Starting boards

The first uses of Self and Match together do not start from an empty board. Match is wired to the value it inspects, and Self is in place and partly connected. For `add`:

```lean
match n with
| Nat.zero => _
| Nat.succ k => Nat.succ (add _ k)
```

Each `_` is the player's to fill. A gap that Lean can infer needs a `noInfer` entry on the job, or the checker fills it and nothing is left to do.
