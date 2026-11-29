# Logic core

Use `core/` to check a term or export a checked definition to Lean. Run `node --test` from the repository root with Lean `leanprover/lean4:v4.33.0` installed via elan.

- `terms.mjs` provides term constructors. Reuse the variable object, not its display name, to refer to a binder. Give each binding site a fresh variable within its scope.
- `prelude.mjs::leanCore` builds a `Core` with the Lean signatures used by the editor. The signatures specialize universe-polymorphic Lean constants to fixed sorts; the core does not infer universe levels or arguments.
- `checker.mjs::Core` checks closed terms with `infer(term)` and `check(term, type)`. Register definitions in dependency order with `addDefinition({ name, type, body })`. `convertible` handles beta reduction, definition unfolding, and constructor-match reduction. Inductive declarations describe existing Lean types and constructors; they are trusted signatures, not new Lean declarations.
- `unify.mjs::Unifier` solves holes in terms by unification, for the editor's forced inputs. It solves first-order and pattern problems, abstracts a match's discriminants out of its expected type to get a motive, and postpones what it cannot solve yet. Use its `substitute` and `instantiate` on terms with holes: they delay substitution into holes that are not solved yet.
- `lean.mjs::implicitArguments` lists the prelude constants whose leading arguments Lean makes implicit.
- `lean.mjs::printDefinition(core, name)` prints a registered definition. It omits arguments Lean infers: the implicit arguments of prelude constants, and a match motive that abstracting the discriminants out of the expected type gives. Inside a match arm, it prints a matched variable as the arm's constructor term, as Lean's structural recursion and refined context expect. It does so when Lean infers the motive, or when nothing in scope or in the motive depends on the matched variables. Include any dependencies not already in the Lean environment before it.

`match(scrutinee, indices, motive, arms)` takes the indices in the family's declared order. The motive takes those indices and then the scrutinee. An arm binds the constructor's fields, excluding inductive parameters. For `Eq A a b`, `A` and `a` are parameters, `b` is the sole index, and the `Eq.refl` arm binds no fields.

A `self(...args)` call must supply the definition's leading lambda parameters. All calls must decrease the same parameter by passing a direct recursive field bound by an enclosing match on that parameter or on one of its smaller fields.
