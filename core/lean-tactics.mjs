// @ts-check
import { expectPi, printChecked } from './lean.mjs';
import { anyTerm, app, constant, instantiate, occurs, replaceSelf, spine, substitute, variable } from './terms.mjs';
/** @typedef {import('./term-types.mjs').Term} Term */
/** @typedef {import('./term-types.mjs').Var} Var */
/** @typedef {import('./term-types.mjs').Match} Match */
/** @typedef {import('./checker.mjs').Core} Core */
/** @typedef {import('./checker.mjs').Definition} Definition */
/** @typedef {import('./lean.mjs').PrintOptions} PrintOptions */
/** @typedef {import('./lean.mjs').ProofContext} ProofContext */
/** @typedef {import('./lean.mjs').Names} Names */

/** @param {Core} core @param {string} name @param {PrintOptions} [options] */
export function printTacticDefinition(core, name, options) {
  const d = core.declaration(name);
  if (d.kind !== 'definition') throw new Error(`Not a definition: ${name}`);
  return printChecked(core, d, options, proof);
}

/** @param {Core} core @param {Definition} draft @param {PrintOptions} [options] */
export function printTacticDraft(core, draft, options) {
  return printChecked(core, core.checkDraft(draft), options, proof);
}

/** @param {ProofContext} context */
function proof({ core, state, binders, scope, body, type, decreasing }) {
  const { render, fresh, extend, typeOf, ident } = state;
  const parameters = binders.map(({ v }) => v);
  // -1 when the definition does not recurse: no parameter or argument has it.
  const recursiveIndex = decreasing ?? -1;
  /** @param {Term} t */
  const hasSelf = (t) => anyTerm(t, (x) => x.tag === 'self');
  let recursive = false;

  /** @param {Term} body @param {Term} goal @param {Names} scope @param {number} indent @returns {string} */
  function tactic(body, goal, scope, indent) {
    if (body.tag === 'lam' && !hasSelf(body)) {
      const name = fresh(body.v.hint, scope);
      typeOf.set(body.v, body.domain);
      return `intro ${name}\n${' '.repeat(indent)}${tactic(body.body, instantiate(expectPi(core.whnf(goal)), body.v), extend(scope, body.v, name), indent)}`;
    }
    if (body.tag === 'match') {
      const split = splitMatch(body, goal, scope, indent);
      if (split) return split;
    }
    const [head, args] = spine(body);
    if (head.tag === 'const' && head.name === 'Eq.refl' && args.length === 2 &&
        !anyTerm(body, (x) => x.tag === 'sorry')) return 'rfl';
    recursive ||= hasSelf(body);
    return `exact ${render(body, scope, indent, 0, goal)}`;
  }

  /** @param {Match} term @param {Term} goal @param {Names} scope @param {number} indent @returns {string | undefined} */
  function splitMatch(term, goal, scope, indent) {
    const { indices, scrutinee, arms, motive } = term;
    const induction = hasSelf(term);
    if (induction && scrutinee !== parameters[recursiveIndex]) return;
    const ds = [...indices, scrutinee];
    if (!ds.every((v) => v.tag === 'var')) return;
    const scrutineeType = scrutinee.tag === 'var' ? typeOf.get(scrutinee) : undefined;
    if (!scrutineeType || !ds.every((v) => scope.has(v) && typeOf.has(v)) || new Set(ds).size !== ds.length) return;
    const [family, args] = spine(core.whnf(scrutineeType));
    const familyName = family.tag === 'const' ? family.name : undefined;
    const params = args.slice(0, args.length - indices.length);
    // `cases` and `induction` abstract the discriminants from the goal.
    // Keep an explicit match when that changes the machine's motive or
    // when other hypotheses would also have to be reverted and reintroduced.
    const vs = ds.map(() => variable());
    const sigma = new Map(ds.map((v, i) => [v, vs[i]]));
    if (!core.convertible(substitute(goal, sigma), app(motive, ...vs)) ||
        [...scope.keys()].some((v) => {
          const t = typeOf.get(v);
          return !ds.includes(v) && t && ds.some((d) => occurs(d, t));
        }) ||
        params.some((p) => ds.some((d) => occurs(d, p)))) return;
    if (!arms.length) return `cases ${render(scrutinee, scope, indent)}`;

    // The induction hypothesis for each recursive field.
    /** @typedef {Map<Term, { ih: Var, indices: Term[] }>} Hypotheses */
    /** @type {{ ctor: string, fields: readonly Var[], body: Term, values: Term[], inner: Names, ihs: Hypotheses }[]} */
    const branches = [];
    /** @type {Set<Var>} */
    const generalize = new Set();
    for (const { ctor, fields, body } of arms) {
      const entry = core.declaration(ctor);
      let signature = params.reduce((t, p) => instantiate(expectPi(core.whnf(t)), p), entry.type);
      let inner = scope;
      /** @type {Hypotheses} */
      const ihs = new Map();
      for (const f of fields) {
        const binder = expectPi(core.whnf(signature));
        typeOf.set(f, binder.domain);
        inner = extend(inner, f, fresh(f.hint, inner));
        signature = instantiate(binder, f);
        if (!induction) continue;
        const [head, args] = spine(core.whnf(binder.domain));
        if (head.tag === 'const' && head.name === familyName) ihs.set(f, { ih: variable('ih'), indices: args.slice(params.length) });
        else if (anyTerm(binder.domain, (t) => t.tag === 'const' && t.name === familyName)) return;
      }
      for (const { ih } of ihs.values()) inner = extend(inner, ih, fresh('ih', inner));
      const values = [...spine(core.whnf(signature))[1].slice(params.length), app(constant(ctor), ...params, ...fields)];
      if (induction) {
        // Each Self must call on an immediate recursive field. A changed
        // accumulator becomes an argument to a generalized IH; an index
        // already changes with the field and must not be generalized again.
        const unsuitable = anyTerm(body, (t) => {
          if (t.tag !== 'self') return false;
          const info = ihs.get(t.args[recursiveIndex]);
          if (!info || t.args.length < parameters.length) return true;
          for (const [i, v] of parameters.entries()) {
            if (i === recursiveIndex) continue;
            const j = indices.indexOf(v);
            if (j >= 0) {
              if (!core.convertible(t.args[i], info.indices[j])) return true;
            } else if (v !== t.args[i]) generalize.add(v);
          }
          return false;
        });
        if (unsuitable) return;
      }
      branches.push({ ctor, fields, body, values, inner, ihs });
    }
    const generalized = parameters.filter((v) => generalize.has(v));
    if (generalized.some((v) => params.some((p) => occurs(v, p)) ||
        [...scope.keys()].some((w) => {
          const t = typeOf.get(w);
          return t && occurs(v, t);
        }))) return;
    const major = render(scrutinee, scope, indent);
    const clause = generalized.length ? ` generalizing ${generalized.map((v) => render(v, scope, indent)).join(' ')}` : '';
    const pad = ' '.repeat(indent);
    const lines = branches.map(({ ctor, fields, body, values, inner, ihs }) => {
      if (!generalized.length) for (const [field, { ih, indices }] of ihs) {
        typeOf.set(ih, app(motive, ...indices, field));
      }
      if (induction) body = replaceSelf(body, (args) => {
        const info = ihs.get(args[recursiveIndex]);
        if (!info) throw new Error('A recursive call off the recursive fields');
        return app(info.ih, ...generalized.map((v) => args[parameters.indexOf(v)]), ...args.slice(parameters.length));
      });
      const replacements = new Map(ds.map((d, i) => [d, values[i]]));
      const branch = tactic(substitute(body, replacements), substitute(goal, replacements), inner, indent + 2);
      const names = [ident(ctor.replace(/^.*\./, '')), ...fields.map((f) => inner.get(f)), ...[...ihs.values()].map(({ ih }) => inner.get(ih))];
      return `${pad}| ${names.join(' ')} =>\n${pad}  ${branch}`;
    });
    return `${induction ? 'induction' : 'cases'} ${major}${clause} with\n${lines.join('\n')}`;
  }
  const text = tactic(body, type, scope, 2);
  return { text, recursive };
}
