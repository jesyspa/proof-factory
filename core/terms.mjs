// @ts-check
/** @typedef {import('./term-types.mjs').Sort} Sort */
/** @typedef {import('./term-types.mjs').Var} Var */
/** @typedef {import('./term-types.mjs').Const} Const */
/** @typedef {import('./term-types.mjs').Pi} Pi */
/** @typedef {import('./term-types.mjs').Lam} Lam */
/** @typedef {import('./term-types.mjs').App} App */
/** @typedef {import('./term-types.mjs').Arm} Arm */
/** @typedef {import('./term-types.mjs').Match} Match */
/** @typedef {import('./term-types.mjs').Self} Self */
/** @typedef {import('./term-types.mjs').Sorry} Sorry */
/** @typedef {import('./term-types.mjs').Hole} Hole */
/** @typedef {import('./term-types.mjs').Term} Term */
/** @typedef {import('./term-types.mjs').Binder} Binder */
/** @typedef {(args: readonly Term[]) => Term} SelfReplacement */

/** @type {Sort} */
export const Prop = Object.freeze({ tag: 'sort', level: 0 });
/** @type {Sort} */
export const Type = Object.freeze({ tag: 'sort', level: 1 });
/** @type {Sort} */
export const Type1 = Object.freeze({ tag: 'sort', level: 2 });

// Variables are identities, not names; hints are only for the printer.
/** @returns {Var} */
// Variables are told apart by identity; their birth order says which holes
// were made before a binder and so cannot mention it.
const births = new WeakMap();
let clock = 0;
export const variable = (hint = 'x') => {
  const v = Object.freeze({ tag: 'var', hint });
  births.set(v, ++clock);
  return v;
};
/** @param {Var} a @param {Var} b */
export const bornBefore = (a, b) => /** @type {number} */ (births.get(a)) < /** @type {number} */ (births.get(b));
/** @param {string} name @returns {Const} */
export const constant = (name) => ({ tag: 'const', name });
/** @param {Var} v @param {Term} domain @param {Term} body @returns {Pi} */
export const pi = (v, domain, body) => ({ tag: 'pi', v, domain, body });
/** @param {Var} v @param {Term} domain @param {Term} body @returns {Lam} */
export const lam = (v, domain, body) => ({ tag: 'lam', v, domain, body });
/** @param {Term} fn @param {Term[]} args @returns {Term} */
export const app = (fn, ...args) => args.length ? { tag: 'app', fn, args } : fn;
/** @param {Term} scrutinee @param {readonly Term[]} indices @param {Term} motive @param {readonly Arm[]} arms @returns {Match} */
export const match = (scrutinee, indices, motive, arms) => ({ tag: 'match', scrutinee, indices, motive, arms });
/** @param {string} ctor @param {readonly Var[]} fields @param {Term} body @returns {Arm} */
export const arm = (ctor, fields, body) => ({ ctor, fields, body });
/** @param {Term[]} args @returns {Self} */
export const self = (...args) => ({ tag: 'self', args });

// Substitution also freshens binding sites: unfolding can insert a term from
// another invocation of the very same binder.
/** @param {Term} term @param {ReadonlyMap<Var, Term>} values @param {SelfReplacement} [owner] @param {ReadonlySet<Term>} [keep] @returns {Term} */
function rewrite(term, values, owner, keep) {
  /** @param {Var} v @param {Map<Var, Term>} scope */
  function bind(v, scope) {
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

/** @param {Term} term @param {ReadonlyMap<Var, Term>} values */
export const substitute = (term, values) => rewrite(term, values);
// Substitution that leaves a variable alone where it is an argument of Self,
// so that the recursion still sees the variable it decreases.
/** @param {Term} term @param {ReadonlyMap<Var, Term>} values @param {ReadonlySet<Term>} keep */
export const substituteKeepingSelf = (term, values, keep) => rewrite(term, values, undefined, keep);
/** @param {Binder} binder @param {Term} value */
export const instantiate = (binder, value) => substitute(binder.body, new Map([[binder.v, value]]));
/** @param {Term} term @param {SelfReplacement} replacement */
export const replaceSelf = (term, replacement) => rewrite(term, new Map(), replacement);
/** @param {Term} term @param {string} owner */
export const resolveSelf = (term, owner) => replaceSelf(term, (args) => app(constant(owner), ...args));

// A term's immediate subterms: binder domains and bodies, functions and
// arguments, and a match's parts and arm bodies.
/** @param {Term} t @returns {readonly Term[]} */
export function children(t) {
  switch (t.tag) {
    case 'sorry': return [t.type];
    case 'pi': case 'lam': return [t.domain, t.body];
    case 'app': return [t.fn, ...t.args];
    case 'self': return t.args;
    case 'match': return [t.scrutinee, t.motive, ...t.indices, ...t.arms.map((a) => a.body)];
    default: return [];
  }
}
/** @param {Term} t @param {(t: Term) => boolean} test @returns {boolean} */
export const anyTerm = (t, test) => test(t) || children(t).some((c) => anyTerm(c, test));
/** @param {Var} v @param {Term} t */
export const occurs = (v, t) => anyTerm(t, (x) => x === v);

/** @param {Term} term @returns {[Term, Term[]]} */
export function spine(term) {
  /** @type {(readonly Term[])[]} */
  const chunks = [];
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
/** @param {readonly Term[]} indices @param {readonly Term[]} params @param {readonly Term[]} ctorIndices */
export function refinement(indices, params, ctorIndices) {
  /** @type {Map<Var, Term>} */
  const values = new Map();
  for (const [j, t] of indices.entries()) {
    if (t.tag === 'var' && !params.some((p) => occurs(t, p)) &&
      !indices.some((u, k) => k !== j && occurs(t, u))) values.set(t, ctorIndices[j]);
  }
  return values;
}
