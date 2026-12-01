export const Prop = Object.freeze({ tag: 'sort', level: 0 });
export const Type = Object.freeze({ tag: 'sort', level: 1 });
export const Type1 = Object.freeze({ tag: 'sort', level: 2 });

// Variables are identities, not names; hints are only for the printer.
export const variable = (hint = 'x') => Object.freeze({ tag: 'var', hint });
export const constant = (name) => ({ tag: 'const', name });
export const pi = (v, domain, body) => ({ tag: 'pi', v, domain, body });
export const lam = (v, domain, body) => ({ tag: 'lam', v, domain, body });
export const app = (fn, ...args) => args.length ? { tag: 'app', fn, args } : fn;
export const match = (scrutinee, indices, motive, arms) => ({ tag: 'match', scrutinee, indices, motive, arms });
export const arm = (ctor, fields, body) => ({ ctor, fields, body });
export const self = (...args) => ({ tag: 'self', args });

// Substitution also freshens binding sites: unfolding can insert a term from
// another invocation of the very same binder.
function rewrite(term, values, owner) {
  function bind(v, scope) {
    const fresh = variable(v.hint);
    scope.set(v, fresh);
    return fresh;
  }
  switch (term.tag) {
    case 'var': return values.get(term) ?? term;
    case 'sorry': return { ...term, type: rewrite(term.type, values, owner) };
    case 'pi':
    case 'lam': {
      const scope = new Map(values);
      const v = bind(term.v, scope);
      return { ...term, v, domain: rewrite(term.domain, values, owner), body: rewrite(term.body, scope, owner) };
    }
    case 'app': return app(rewrite(term.fn, values, owner), ...term.args.map((a) => rewrite(a, values, owner)));
    case 'self': {
      const args = term.args.map((a) => rewrite(a, values, owner));
      return owner ? owner(args) : self(...args);
    }
    case 'match': return match(
      rewrite(term.scrutinee, values, owner),
      term.indices.map((i) => rewrite(i, values, owner)),
      rewrite(term.motive, values, owner),
      term.arms.map(({ ctor, fields, body }) => {
        const scope = new Map(values);
        return arm(ctor, fields.map((v) => bind(v, scope)), rewrite(body, scope, owner));
      }),
    );
    default: return term;
  }
}

export const substitute = (term, values) => rewrite(term, values);
export const instantiate = (binder, value) => substitute(binder.body, new Map([[binder.v, value]]));
export const replaceSelf = (term, replacement) => rewrite(term, new Map(), replacement);
export const resolveSelf = (term, owner) => replaceSelf(term, (args) => app(constant(owner), ...args));

// A term's immediate subterms: binder domains and bodies, functions and
// arguments, and a match's parts and arm bodies.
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
export const anyTerm = (t, test) => test(t) || children(t).some((c) => anyTerm(c, test));
export const occurs = (v, t) => anyTerm(t, (x) => x === v);

export function spine(term) {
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
export function refinement(indices, params, ctorIndices) {
  const values = new Map();
  for (const [j, t] of indices.entries()) {
    if (t.tag === 'var' && !params.some((p) => occurs(t, p)) &&
      !indices.some((u, k) => k !== j && occurs(t, u))) values.set(t, ctorIndices[j]);
  }
  return values;
}
