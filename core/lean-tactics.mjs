import { printChecked } from './lean.mjs';
import { anyTerm, app, constant, instantiate, occurs, replaceSelf, spine, substitute, variable } from './terms.mjs';

export function printTacticDefinition(core, name, options) {
  const d = core.declaration(name);
  if (d.kind !== 'definition') throw new Error(`Not a definition: ${name}`);
  return printChecked(core, d, options, proof);
}

export function printTacticDraft(core, draft, options) {
  return printChecked(core, core.checkDraft(draft), options, proof);
}

function proof({ core, state, binders, scope, body, type, decreasing }) {
  const { render, fresh, extend, typeOf, ident } = state;
  const parameters = binders.map(({ v }) => v);
  const hasSelf = (t) => anyTerm(t, (x) => x.tag === 'self');
  let recursive = false;

  function tactic(body, goal, scope, indent) {
    if (body.tag === 'lam' && !hasSelf(body)) {
      const name = fresh(body.v.hint, scope);
      typeOf.set(body.v, body.domain);
      return `intro ${name}\n${' '.repeat(indent)}${tactic(body.body, instantiate(core.whnf(goal), body.v), extend(scope, body.v, name), indent)}`;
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

  function splitMatch(term, goal, scope, indent) {
    const { indices, scrutinee, arms, motive } = term;
    const induction = hasSelf(term);
    if (induction && scrutinee !== parameters[decreasing]) return;
    const ds = [...indices, scrutinee];
    if (!ds.every((v) => scope.has(v) && typeOf.has(v)) || new Set(ds).size !== ds.length) return;
    const [family, args] = spine(core.whnf(typeOf.get(scrutinee)));
    const params = args.slice(0, args.length - indices.length);
    // `cases` and `induction` abstract the discriminants from the goal.
    // Keep an explicit match when that changes the machine's motive or
    // when other hypotheses would also have to be reverted and reintroduced.
    const vs = ds.map(() => variable());
    const sigma = new Map(ds.map((v, i) => [v, vs[i]]));
    if (!core.convertible(substitute(goal, sigma), app(motive, ...vs)) ||
        [...scope.keys()].some((v) => !ds.includes(v) && typeOf.has(v) && ds.some((d) => occurs(d, typeOf.get(v)))) ||
        params.some((p) => ds.some((d) => occurs(d, p)))) return;
    if (!arms.length) return `cases ${render(scrutinee, scope, indent)}`;

    const branches = [];
    const generalize = new Set();
    for (const { ctor, fields, body } of arms) {
      const entry = core.declaration(ctor);
      let signature = params.reduce((t, p) => instantiate(core.whnf(t), p), entry.type);
      let inner = scope;
      const ihs = new Map();
      for (const f of fields) {
        const binder = core.whnf(signature);
        typeOf.set(f, binder.domain);
        inner = extend(inner, f, fresh(f.hint, inner));
        signature = instantiate(binder, f);
        if (!induction) continue;
        const [head, args] = spine(core.whnf(binder.domain));
        if (head.name === family.name) ihs.set(f, { ih: variable('ih'), indices: args.slice(params.length) });
        else if (anyTerm(binder.domain, (t) => t.tag === 'const' && t.name === family.name)) return;
      }
      for (const { ih } of ihs.values()) inner = extend(inner, ih, fresh('ih', inner));
      const values = [...spine(core.whnf(signature))[1].slice(params.length), app(constant(ctor), ...params, ...fields)];
      if (induction) {
        // Each Self must call on an immediate recursive field. A changed
        // accumulator becomes an argument to a generalized IH; an index
        // already changes with the field and must not be generalized again.
        const unsuitable = anyTerm(body, (t) => {
          if (t.tag !== 'self') return false;
          const info = ihs.get(t.args[decreasing]);
          if (!info || t.args.length < parameters.length) return true;
          for (const [i, v] of parameters.entries()) {
            if (i === decreasing) continue;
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
        [...scope.keys()].some((w) => typeOf.has(w) && occurs(v, typeOf.get(w))))) return;
    const major = render(scrutinee, scope, indent);
    const clause = generalized.length ? ` generalizing ${generalized.map((v) => render(v, scope, indent)).join(' ')}` : '';
    const pad = ' '.repeat(indent);
    const lines = branches.map(({ ctor, fields, body, values, inner, ihs }) => {
      if (!generalized.length) for (const [field, { ih, indices }] of ihs) {
        typeOf.set(ih, app(motive, ...indices, field));
      }
      if (induction) body = replaceSelf(body, (args) => app(ihs.get(args[decreasing]).ih,
        ...generalized.map((v) => args[parameters.indexOf(v)]), ...args.slice(parameters.length)));
      const replacements = new Map(ds.map((d, i) => [d, values[i]]));
      const branch = tactic(substitute(body, replacements), substitute(goal, replacements), inner, indent + 2);
      const names = [ident(ctor.split('.').at(-1)), ...fields.map((f) => inner.get(f)), ...[...ihs.values()].map(({ ih }) => inner.get(ih))];
      return `${pad}| ${names.join(' ')} =>\n${pad}  ${branch}`;
    });
    return `${induction ? 'induction' : 'cases'} ${major}${clause} with\n${lines.join('\n')}`;
  }
  const text = tactic(body, type, scope, 2);
  return { text, recursive };
}
