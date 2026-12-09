// The shared term shapes used by the core and its consumers.
export interface Sort { readonly tag: 'sort'; readonly level: number }
export interface Var { readonly tag: 'var'; readonly hint: string; readonly born: number }
export interface Const { readonly tag: 'const'; readonly name: string }
export interface Pi { readonly tag: 'pi'; readonly v: Var; readonly domain: Term; readonly body: Term }
// `shared` marks a reference solution's `let`, a λ applied to the shared value.
// `nested` marks a λ written as the whole body of another (`fun c => fun g => b`
// against `fun c g => b`): the board draws it as a zone of its own.
export interface Lam { readonly tag: 'lam'; readonly v: Var; readonly domain: Term; readonly body: Term; readonly shared?: boolean; readonly nested?: boolean }
export interface App { readonly tag: 'app'; readonly fn: Term; readonly args: readonly Term[] }
export interface Arm { readonly ctor: string; readonly fields: readonly Var[]; readonly body: Term }
export interface Match {
  readonly tag: 'match'; readonly scrutinee: Term; readonly indices: readonly Term[];
  readonly motive: Term; readonly arms: readonly Arm[];
}
export interface Self { readonly tag: 'self'; readonly args: readonly Term[] }
export interface Sorry { readonly tag: 'sorry'; readonly type: Term }
// campaign/elaborate.mjs marks what Lean would infer with a hole.
export interface Hole { readonly tag: 'hole' }
export type Term = Sort | Var | Const | Pi | Lam | App | Match | Self | Sorry | Hole;
export type Binder = Pi | Lam;

export type SelfReplacement = (args: readonly Term[]) => Term;

export const Prop: Sort = Object.freeze({ tag: 'sort', level: 0 });
export const Type: Sort = Object.freeze({ tag: 'sort', level: 1 });
export const Type1: Sort = Object.freeze({ tag: 'sort', level: 2 });

// Variables are identities, not names; hints are only for the printer.
// Variables are told apart by identity; their birth order says which holes
// were made before a binder and so cannot mention it. The order is a field
// because substitution makes variables fast enough for a side table to cost.
let clock = 0;
export const variable = (hint = 'x'): Var => Object.freeze({ tag: 'var', hint, born: ++clock });
export const bornBefore = (a: Var, b: Var) => a.born < b.born;
export const constant = (name: string): Const => ({ tag: 'const', name });
export const pi = (v: Var, domain: Term, body: Term): Pi => ({ tag: 'pi', v, domain, body });
export const lam = (v: Var, domain: Term, body: Term): Lam => ({ tag: 'lam', v, domain, body });
export const app = (fn: Term, ...args: Term[]): Term => args.length ? { tag: 'app', fn, args } : fn;
export const match = (scrutinee: Term, indices: readonly Term[], motive: Term, arms: readonly Arm[]): Match => ({ tag: 'match', scrutinee, indices, motive, arms });
export const arm = (ctor: string, fields: readonly Var[], body: Term): Arm => ({ ctor, fields, body });
export const self = (...args: Term[]): Self => ({ tag: 'self', args });

// Substitution also freshens binding sites: unfolding can insert a term from
// another invocation of the very same binder.
function rewrite(term: Term, values: ReadonlyMap<Var, Term>, owner?: SelfReplacement, keep?: ReadonlySet<Term>): Term {
  function bind(v: Var, scope: Map<Var, Term>) {
    const fresh = variable(v.hint);
    scope.set(v, fresh);
    return fresh;
  }
  switch (term.tag) {
    case 'var': return values.get(term) ?? term;
    case 'sorry': return { ...term, type: rewrite(term.type, values, owner, keep) };
    case 'pi':
    case 'lam': {
      const scope = new Map(values);
      const v = bind(term.v, scope);
      return { ...term, v, domain: rewrite(term.domain, values, owner, keep), body: rewrite(term.body, scope, owner, keep) };
    }
    case 'app': return app(rewrite(term.fn, values, owner, keep), ...term.args.map((a) => rewrite(a, values, owner, keep)));
    case 'self': {
      const args = term.args.map((a) => (keep?.has(a) ? a : rewrite(a, values, owner, keep)));
      return owner ? owner(args) : self(...args);
    }
    case 'match': return match(
      rewrite(term.scrutinee, values, owner, keep),
      term.indices.map((i) => rewrite(i, values, owner, keep)),
      rewrite(term.motive, values, owner, keep),
      term.arms.map(({ ctor, fields, body }) => {
        const scope = new Map(values);
        return arm(ctor, fields.map((v) => bind(v, scope)), rewrite(body, scope, owner, keep));
      }),
    );
    default: return term;
  }
}

export const substitute = (term: Term, values: ReadonlyMap<Var, Term>) => rewrite(term, values);
// Substitution that leaves a variable alone where it is an argument of Self,
// so that the recursion still sees the variable it decreases.
export const substituteKeepingSelf = (term: Term, values: ReadonlyMap<Var, Term>, keep: ReadonlySet<Term>) => rewrite(term, values, undefined, keep);
export const instantiate = (binder: Binder, value: Term) => substitute(binder.body, new Map([[binder.v, value]]));
export const replaceSelf = (term: Term, replacement: SelfReplacement) => rewrite(term, new Map(), replacement);
export const resolveSelf = (term: Term, owner: string) => replaceSelf(term, (args) => app(constant(owner), ...args));

// A term's immediate subterms: binder domains and bodies, functions and
// arguments, and a match's parts and arm bodies.
export function children(t: Term): readonly Term[] {
  switch (t.tag) {
    case 'sorry': return [t.type];
    case 'pi': case 'lam': return [t.domain, t.body];
    case 'app': return [t.fn, ...t.args];
    case 'self': return t.args;
    case 'match': return [t.scrutinee, t.motive, ...t.indices, ...t.arms.map((a) => a.body)];
    default: return [];
  }
}
export const anyTerm = (t: Term, test: (t: Term) => boolean): boolean => test(t) || children(t).some((c) => anyTerm(c, test));
export const occurs = (v: Var, t: Term) => anyTerm(t, (x) => x === v);

export function spine(term: Term): [Term, Term[]] {
  const chunks: (readonly Term[])[] = [];
  while (term.tag === 'app') {
    chunks.push(term.args);
    term = term.fn;
  }
  return [term, chunks.reverse().flat()];
}

// What an arm of a match replaces, as Lean's match does by generalizing: each
// index that is a variable, absent from the family's parameters and from the
// other indices, by the constructor's index. Inside the arm the constructor's
// indices replace these variables in its body, its expected type and every
// hypothesis's type. A variable scrutinee keeps its name; its type is refined.
export function refinement(indices: readonly Term[], params: readonly Term[], ctorIndices: readonly Term[]) {
  const values: Map<Var, Term> = new Map();
  for (const [j, t] of indices.entries()) {
    if (t.tag === 'var' && !params.some((p) => occurs(t, p)) &&
      !indices.some((u, k) => k !== j && occurs(t, u))) values.set(t, ctorIndices[j]);
  }
  return values;
}
