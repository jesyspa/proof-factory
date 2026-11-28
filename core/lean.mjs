import { instantiate, spine } from './terms.mjs';

const qualified = (name) => `_root_.${name}`;

export function printDefinition(core, name) {
  const d = core.declaration(name);
  if (d.kind !== 'definition') throw new Error(`Not a definition: ${name}`);
  const ownName = name.split('.').at(-1);
  let next = 0;
  const fresh = (hint) => {
    const stem = `_${hint.replace(/[^a-zA-Z0-9_]/g, '') || 'x'}`;
    const candidate = `${stem}${++next}`;
    return candidate === ownName ? `${stem}${++next}` : candidate;
  };
  const extend = (scope, v, printed) => new Map(scope).set(v, printed);
  const global = (n) => `@${qualified(n)}`;

  function application(term, extra, scope, indent) {
    const [head, args] = spine(term);
    const all = [...args.map((arg) => render(arg, scope, indent)), ...extra];
    if (head.tag === 'const') return `(${[global(head.name), ...all].join(' ')})`;
    if (head.tag === 'var') return `(@${scope.get(head)} ${all.join(' ')})`;
    if (head.tag === 'self') {
      const ownArgs = head.args.map((arg) => render(arg, scope, indent));
      return `(${[`@${ownName}`, ...ownArgs, ...all].join(' ')})`;
    }
    // Lean's @ syntax requires an identifier in function position.
    const f = fresh('fn');
    return `(let ${f} := ${render(head, scope, indent)}; @${f} ${all.join(' ')})`;
  }

  function motive(term, arity, scope, indent) {
    const binders = [];
    while (arity && term.tag === 'lam') {
      const v = fresh(term.v.hint);
      binders.push(`(${v} : ${render(term.domain, scope, indent)})`);
      scope = extend(scope, term.v, v);
      term = term.body;
      arity--;
    }
    // A motive can also be passed as a value. Eta-expand it into the telescope
    // that Lean's match parser expects; its application determines the domains.
    const extra = Array.from({ length: arity }, () => fresh('index'));
    binders.push(...extra.map((v) => `(${v} : _)`));
    const result = arity ? application(term, extra, scope, indent) : render(term, scope, indent);
    return [...binders, result].join(' → ');
  }

  function render(term, scope, indent) {
    switch (term.tag) {
      case 'sort': return ['Prop', 'Type', 'Type 1'][term.level];
      case 'var': return scope.get(term);
      case 'const': return `(${global(term.name)})`;
      case 'pi':
      case 'lam': {
        const v = fresh(term.v.hint);
        const domain = render(term.domain, scope, indent);
        const body = render(term.body, extend(scope, term.v, v), indent);
        return term.tag === 'pi' ? `((${v} : ${domain}) → ${body})` : `(fun (${v} : ${domain}) => ${body})`;
      }
      case 'app':
      case 'self': return application(term, [], scope, indent);
      case 'match': {
        const discriminants = [...term.indices, term.scrutinee].map((t) => render(t, scope, indent));
        const result = motive(term.motive, discriminants.length, scope, indent);
        const pad = ' '.repeat(indent);
        const arms = term.arms.map(({ ctor, fields, body }) => {
          const params = core.declaration(ctor).family.parameters;
          const constructor = [global(ctor), ...Array(params).fill('_')];
          let branch = scope;
          for (const field of fields) {
            const v = fresh(field.hint);
            constructor.push(v);
            branch = extend(branch, field, v);
          }
          const patterns = [...term.indices.map(() => '_'), constructor.join(' ')];
          return `${pad}| ${patterns.join(', ')} => ${render(body, branch, indent + 2)}`;
        });
        if (!arms.length) {
          // Lean's match syntax requires at least one arm, even for False.
          const v = fresh('impossible');
          arms.push(`${pad}| ${[...term.indices.map(() => '_'), v].join(', ')} => nomatch ${v}`);
        }
        const expression = `(match (motive := ${result}) ${discriminants.join(', ')} with\n${arms.join('\n')})`;
        // Keep Lean's surrounding expected type from constraining the match
        // before the explicitly supplied motive has been elaborated.
        const type = application(term.motive, discriminants, scope, indent);
        return `(show ${type} from ${expression})`;
      }
      default: throw new Error(`Cannot print ${term.tag}`);
    }
  }

  const keyword = d.theorem ? 'theorem' : 'def';
  let body = d.body;
  let type = d.type;
  let scope = new Map();
  const parameters = [];
  const names = [];
  if (d.decreasing !== undefined) {
    // Named declaration parameters let termination_by select the very same
    // structural argument that the core checked.
    while (body.tag === 'lam') {
      type = core.whnf(type);
      const v = fresh(body.v.hint);
      parameters.push(` (${v} : ${render(type.domain, scope, 2)})`);
      names.push(v);
      scope = extend(scope, body.v, v);
      type = instantiate(type, body.v);
      body = body.body;
    }
  }
  const signature = `${keyword} ${name}${parameters.join('')} : ${render(type, scope, 2)}`;
  const termination = d.decreasing === undefined ? '' : `\ntermination_by structural ${names[d.decreasing]}`;
  return `${signature} :=\n  ${render(body, scope, 2)}${termination}\n`;
}
