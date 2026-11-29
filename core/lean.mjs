import { app, constant, instantiate, spine, substitute, variable } from './terms.mjs';

// The core makes all arguments explicit, including these Lean prelude binders.
// Drop a prefix only on a full application. Some arguments need to be named
// because the remaining arguments don't determine them (e.g. Or.inl's RHS).
export const implicitArguments = new Map([
  ['Eq', { arity: 3, skip: 1 }],
  ['Eq.refl', { arity: 2, skip: 1 }],
  ['congrArg', { arity: 6, skip: 4 }],
  ['And.intro', { arity: 4, skip: 2 }],
  ['And.left', { arity: 3, skip: 2 }],
  ['And.right', { arity: 3, skip: 2 }],
  ['Or.inl', { arity: 3, skip: 2, named: [[1, 'b']], result: 'Or' }],
  ['Or.inr', { arity: 3, skip: 2, named: [[0, 'a']], result: 'Or' }],
  ['Exists', { arity: 2, skip: 1 }],
  ['Exists.intro', { arity: 4, skip: 2, named: [[1, 'p']], result: 'Exists' }],
  ['Exists.elim', { arity: 5, skip: 3 }],
  ['List.nil', { arity: 1, skip: 1 }],
  ['List.cons', { arity: 3, skip: 1 }],
  ['Or.elim', { arity: 6, skip: 3 }],
  ['Iff.intro', { arity: 4, skip: 2 }],
  ['Iff.mp', { arity: 3, skip: 2 }],
  ['Iff.mpr', { arity: 3, skip: 2 }],
  ['Eq.symm', { arity: 4, skip: 3 }],
  ['Eq.trans', { arity: 6, skip: 4 }],
]);
const implicit = implicitArguments;

const explicit = new Set(['Nat', 'Nat.zero', 'Nat.succ', 'List', 'And', 'Or', 'Iff', 'True', 'True.intro', 'False']);
const keywords = new Set(('_ abbrev axiom by class coe decreasing_by def deriving do else end example ' +
  'for forall from fun have if import in include inductive instance let macro match mutual namespace nomatch ' +
  'opaque open partial prelude private protected public return section show Sort structure syntax termination_by ' +
  'then theorem Type universe variable where with Prop').split(' '));
// Lean's identifier letters: ASCII letters, _, and Greek except λ, Π and Σ.
const LETTER = "A-Za-z_\\u0391-\\u039f\\u03a1\\u03a2\\u03a4-\\u03ba\\u03bc-\\u03dd";
const IDENT = new RegExp(`^[${LETTER}][${LETTER}0-9']*$`);
const NON_IDENT = new RegExp(`[^${LETTER}0-9']`, 'g');
const ident = (s) => IDENT.test(s) && !keywords.has(s) ? s : `«${s}»`;
const global = (name) => name.split('.').map(ident).join('.');

function some(term, test) {
  if (test(term)) return true;
  switch (term.tag) {
    case 'pi': case 'lam': return some(term.domain, test) || some(term.body, test);
    case 'app': return some(term.fn, test) || term.args.some((t) => some(t, test));
    case 'self': return term.args.some((t) => some(t, test));
    case 'match': return some(term.scrutinee, test) || term.indices.some((t) => some(t, test)) ||
      some(term.motive, test) || term.arms.some((a) => some(a.body, test));
    default: return false;
  }
}

// Expose literal motive binders without unfolding declarations in the output.
function applyMotive(term, args) {
  let i = 0;
  while (term.tag === 'lam' && i < args.length) term = instantiate(term, args[i++]);
  return app(term, ...args.slice(i));
}

export function printDefinition(core, name) {
  const d = core.declaration(name);
  if (d.kind !== 'definition') throw new Error(`Not a definition: ${name}`);
  const ownName = name.split('.').at(-1);
  const reserved = new Set([ownName]);
  const reserve = (n) => reserved.add(n.split('.')[0]);
  for (const term of [d.type, d.body]) some(term, (t) => {
    if (t.tag === 'const') reserve(t.name);
    if (t.tag === 'match') for (const { ctor } of t.arms) reserve(ctor);
    return false;
  });
  function fresh(hint, scope, used = true) {
    let stem = hint.replace(NON_IDENT, '_');
    if (!stem || stem === '_') stem = 'x';
    if (!used && !stem.startsWith('_')) stem = `_${stem}`;
    const usedNames = new Set(scope.values());
    let candidate = stem;
    for (let i = 1; reserved.has(candidate) || usedNames.has(ident(candidate)); i++) candidate = `${stem}${i}`;
    return ident(candidate);
  }
  const extend = (scope, v, printed) => new Map(scope).set(v, printed);
  // Binder variables are unique objects, so one map holds every binder's type.
  const typeOf = new Map();
  const occurs = (v, term) => some(term, (t) => t === v);

  const atom = 1024, call = 1023, equality = 50, arrow = 25;
  function application(term, scope, indent, min, expected) {
    const [head, args] = spine(term);
    const arg = (t) => render(t, scope, indent, atom);
    let fn, prefix = [], explicitArgs = args;
    if (head.tag === 'const') {
      fn = global(head.name);
      const info = implicit.get(head.name);
      if (info && args.length >= info.arity) {
        if (head.name === 'Eq' && args.length === 3) {
          const side = (t) => render(t, scope, indent, equality + 1);
          const text = `${side(args[1])} = ${side(args[2])}`;
          return min > equality ? `(${text})` : text;
        }
        explicitArgs = args.slice(info.skip);
        if (info.named && !(expected && spine(core.whnf(expected))[0].name === info.result)) {
          prefix = info.named.map(([i, n]) => `(${n} := ${render(args[i], scope, indent)})`);
        }
      } else if (info || (!explicit.has(head.name) && core.declaration(head.name).kind !== 'definition' &&
        core.whnf(core.declaration(head.name).type).tag === 'pi')) {
        fn = `@${fn}`;
      }
    } else if (head.tag === 'self') {
      fn = ident(ownName);
      explicitArgs = [...head.args, ...args];
    } else {
      fn = render(head, scope, indent, call);
    }
    const text = [fn, ...prefix, ...explicitArgs.map(arg)].join(' ');
    return min > call && (prefix.length || explicitArgs.length) ? `(${text})` : text;
  }

  function motive(term, arity, scope, indent) {
    const binders = [];
    while (arity && term.tag === 'lam') {
      const v = fresh(term.v.hint, scope);
      binders.push(occurs(term.v, term.body) ? `(${v} : ${render(term.domain, scope, indent)})` :
        render(term.domain, scope, indent, arrow + 1));
      scope = extend(scope, term.v, v);
      term = term.body;
      arity--;
    }
    // A motive supplied as a value must be eta-expanded into match's telescope.
    const extra = [];
    while (arity--) {
      const v = variable('index');
      const printed = fresh(v.hint, scope);
      scope = extend(scope, v, printed);
      binders.push(`(${printed} : _)`);
      extra.push(v);
    }
    return [...binders, render(app(term, ...extra), scope, indent, arrow)].join(' → ');
  }

  function render(term, scope, indent, min = 0, expected) {
    const at = (text, precedence) => min > precedence ? `(${text})` : text;
    switch (term.tag) {
      case 'sort': return at(['Prop', 'Type', 'Type 1'][term.level], term.level === 2 ? call : atom);
      case 'var': return scope.get(term);
      case 'const': case 'app': case 'self': return application(term, scope, indent, min, expected);
      case 'pi': case 'lam': {
        const used = occurs(term.v, term.body);
        const v = fresh(term.v.hint, scope, used);
        const inner = extend(scope, term.v, v);
        typeOf.set(term.v, term.domain);
        if (term.tag === 'pi') {
          const domain = used ? `(${v} : ${render(term.domain, scope, indent)})` : render(term.domain, scope, indent, arrow + 1);
          return at(`${domain} → ${render(term.body, inner, indent, arrow)}`, arrow);
        }
        const type = expected && core.whnf(expected);
        const bodyType = type?.tag === 'pi' ? instantiate(type, term.v) : undefined;
        return at(`fun (${v} : ${render(term.domain, scope, indent)}) => ${render(term.body, inner, indent, 0, bodyType)}`, 0);
      }
      case 'match': {
        const { indices, scrutinee, arms } = term;
        const discriminants = [...indices, scrutinee];
        const rendered = discriminants.map((t) => render(t, scope, indent, arrow));
        const type = applyMotive(term.motive, discriminants);
        const ascribe = (text) => `show ${render(type, scope, indent)} from ${text}`;
        if (!arms.length && !indices.length) {
          const text = `nomatch ${rendered[0]}`;
          return at(expected ? text : ascribe(text), 0);
        }
        // The expected type gives Lean a motive for a match on distinct local
        // variables only if abstracting them gives the motive the core checked.
        const vs = discriminants.map(() => variable());
        const inferMotive = expected && discriminants.every((t) => t.tag === 'var') &&
          new Set(discriminants).size === discriminants.length &&
          core.convertible(substitute(expected, new Map(discriminants.map((t, i) => [t, vs[i]]))), applyMotive(term.motive, vs));
        const annotation = inferMotive ? '' : `(motive := ${motive(term.motive, discriminants.length, scope, indent)}) `;
        // Inside an arm Lean's structural recursion sees a variable discriminant
        // only as the constructor pattern, so print the variables as the arm's
        // constructor term and indices. That keeps the arm well typed if Lean
        // refines the context: it does when it infers the motive, and nothing
        // in the context or the motive depends on the discriminants otherwise.
        const scrutineeType = scrutinee.tag === 'var' && typeOf.get(scrutinee);
        const familyArgs = scrutineeType && spine(core.whnf(scrutineeType))[1];
        const dependsOn = (t) => discriminants.some((d) => occurs(d, t));
        const refine = familyArgs && discriminants.every((t) => t.tag === 'var') &&
          new Set(discriminants).size === discriminants.length && (inferMotive ||
            (!dependsOn(term.motive) && ![...scope.keys()].some((v) => typeOf.has(v) && dependsOn(typeOf.get(v)))));
        const pad = ' '.repeat(indent);
        const lines = arms.map(({ ctor, fields, body }) => {
          const entry = core.declaration(ctor);
          const params = entry.family.parameters;
          let armType;
          if (familyArgs) {
            const paramArgs = familyArgs.slice(0, params);
            let t = paramArgs.reduce((type, p) => instantiate(core.whnf(type), p), entry.type);
            for (const field of fields) {
              const binder = core.whnf(t);
              typeOf.set(field, binder.domain);
              t = instantiate(binder, field);
            }
            const ctorTerm = app(constant(ctor), ...paramArgs, ...fields);
            const values = [...spine(core.whnf(t))[1].slice(params), ctorTerm];
            armType = applyMotive(term.motive, values);
            if (refine) body = substitute(body, new Map(discriminants.map((d, i) => [d, values[i]])));
          }
          const pattern = implicit.has(ctor) ? [global(ctor), ...(ctor === 'Eq.refl' ? ['_'] : [])] :
            [params ? `@${global(ctor)}` : global(ctor), ...Array(params).fill('_')];
          let branch = scope;
          for (const field of fields) {
            const used = occurs(field, body);
            const n = used ? fresh(field.hint, branch) : '_';
            pattern.push(n);
            branch = extend(branch, field, n);
          }
          return `${pad}| ${[...indices.map(() => '_'), pattern.join(' ')].join(', ')} => ${render(body, branch, indent + 2, 0, armType)}`;
        });
        if (!arms.length) {
          const n = fresh('impossible', scope);
          lines.push(`${pad}| ${[...indices.map(() => '_'), n].join(', ')} => nomatch ${n}`);
        }
        return at(`match ${annotation}${rendered.join(', ')} with\n${lines.join('\n')}`, 0);
      }
      default: throw new Error(`Cannot print ${term.tag}`);
    }
  }

  const keyword = d.theorem ? 'theorem' : 'def';
  let { body, type } = d;
  let scope = new Map();
  const parameters = [];
  const binders = [];
  while (body.tag === 'lam') {
    type = core.whnf(type);
    const v = fresh(body.v.hint, scope, occurs(body.v, body.body) || occurs(type.v, type.body));
    parameters.push(` (${v} : ${render(type.domain, scope, 2)})`);
    binders.push({ v: body.v, domain: type.domain });
    typeOf.set(body.v, type.domain);
    scope = extend(scope, body.v, v);
    type = instantiate(type, body.v);
    body = body.body;
  }
  // Lean tries structural recursion first, but caps its candidate search at
  // ten per inductive group. Pin the checked argument if that search may be cut off.
  let termination = '';
  if (binders.length > 10 && d.decreasing !== undefined) {
    const { v, domain } = binders[d.decreasing];
    const isNat = core.whnf(domain).name === 'Nat';
    const candidates = binders.filter((binder, i) => (!isNat || core.whnf(binder.domain).name === 'Nat') &&
      some(body, (t) => t.tag === 'self' && t.args[i] !== binder.v));
    if (candidates.length > 10) termination = `\ntermination_by structural ${scope.get(v)}`;
  }
  return `${keyword} ${global(name)}${parameters.join('')} : ${render(type, scope, 2)} :=\n  ${render(body, scope, 2, 0, type)}${termination}\n`;
}
