// Turns a level's statement and reference solution into core terms. Lean
// infers what the text leaves out: implicit arguments, binder types without
// annotation, match motives and indices. Those become holes, `{ tag: 'hole' }`,
// which the editor fills in the same way as an unwired forced input.
import { implicitArguments } from '../core/lean.mjs';
import { Prop, Type, app, arm, constant, lam, match, pi, self, variable } from '../core/terms.mjs';
import { parseSolution, parseStatement } from './solution.mjs';

export const hole = () => ({ tag: 'hole' });
export const isHole = (t) => t.tag === 'hole';

// signature(name) gives a constant's Π binder hints and how many leading
// binders Lean makes implicit, or undefined when there is no such constant.
export function preludeSignature(core) {
  return (name) => {
    let type;
    try { type = core.declaration(name).type; } catch { return undefined; }
    const hints = [];
    for (; type.tag === 'pi'; type = type.body) hints.push(type.v.hint);
    return { hints, skip: implicitArguments.get(name)?.skip ?? 0 };
  };
}

// scope: Map from names to variables. selfName names the level's own
// recursive calls. ctorFields(name) is a constructor's field count.
function elaborator({ signature, ctorFields, ctorFamily, selfName }) {
  const term = (ast, scope) => {
    switch (ast.tag) {
      case 'hole': return hole();
      case 'ident': return head(ast.name, [], scope);
      case 'app': return head(ast.fn, ast.args, scope);
      case 'binop': {
        const [l, r] = [term(ast.left, scope), term(ast.right, scope)];
        switch (ast.op) {
          case '∧': return app(constant('And'), l, r);
          case '∨': return app(constant('Or'), l, r);
          case '↔': return app(constant('Iff'), l, r);
          case '=': return app(constant('Eq'), hole(), l, r);
          case '→': return pi(variable('unused'), l, term(ast.right, scope));
          default: throw new Error(`Unknown operator ${ast.op}`);
        }
      }
      case 'not': return app(constant('Not'), term(ast.arg, scope));
      case 'forall': case 'exists': return quantify(ast, ast.binders, scope);
      case 'fun': {
        const inner = new Map(scope);
        const binders = ast.binders.map((name, i) => {
          const domain = ast.types[i] ? term(ast.types[i], inner) : hole();
          const v = variable(name);
          inner.set(name, v);
          return { v, domain };
        });
        return binders.reduceRight((body, { v, domain }) => lam(v, domain, body), term(ast.body, inner));
      }
      case 'match': {
        const scrutinee = term(ast.scrutinee, scope);
        const family = ast.arms.length ? ctorFamily(ast.arms[0].ctor) : undefined;
        const indices = family ? Array.from({ length: family.arity - family.parameters }, hole) : [];
        return match(scrutinee, indices, hole(), ast.arms.map((a) => {
          // A pattern may name the constructor's parameters too (`Eq.refl _`).
          const count = ctorFields(a.ctor);
          const names = a.fields.slice(a.fields.length - count);
          if (names.length !== count) throw new Error(`${a.ctor} needs ${count} fields`);
          const inner = new Map(scope);
          const fields = names.map((name) => {
            const v = variable(name);
            inner.set(name, v);
            return v;
          });
          return arm(a.ctor, fields, term(a.body, inner));
        }));
      }
      case 'nomatch': return match(term(ast.scrutinee, scope), [], hole(), []);
      default: throw new Error(`Cannot elaborate ${ast.tag}`);
    }
  };

  function quantify(ast, binders, scope) {
    if (!binders.length) return term(ast.body, scope);
    const [{ name, type }, ...rest] = binders;
    const domain = type ? term(type, scope) : hole();
    const v = variable(name);
    const body = quantify(ast, rest, new Map(scope).set(name, v));
    return ast.tag === 'forall' ? pi(v, domain, body) : app(constant('Exists'), hole(), lam(v, domain, body));
  }

  function head(fn, args, scope) {
    const positional = args.filter((a) => !a.named).map((a) => term(a.value, scope));
    if (typeof fn !== 'string') {
      if (fn.tag !== 'ident') return app(term(fn, scope), ...positional);
      fn = fn.name;
    }
    if (scope.has(fn)) return app(scope.get(fn), ...positional);
    if (fn === 'Prop') return Prop;
    if (fn === 'Type') return Type;
    if (fn === selfName) return self(...positional);
    const sig = signature(fn);
    if (!sig) throw new Error(`Unknown name ${fn}`);
    const implicit = Array.from({ length: sig.skip }, hole);
    for (const { named, value } of args.filter((a) => a.named)) {
      const i = sig.hints.indexOf(named);
      if (i < 0 || i >= sig.skip) throw new Error(`${fn} has no implicit argument ${named}`);
      implicit[i] = term(value, scope);
    }
    return app(constant(fn), ...implicit, ...positional);
  }

  return term;
}

// The floor of a level: its docks, each { v, name, type }, the result type,
// and the body of the reference solution. The statement's parameters are
// docks, and so are the binders of the solution's leading λ, which peel
// arrows and ∀s (and a ¬, which is an arrow to False) off the statement.
export function elaborateLevel(level, { signature, ctorFields, ctorFamily }) {
  const term = elaborator({ signature, ctorFields, ctorFamily, selfName: level.id });
  const statement = parseStatement(level.statement);
  const scope = new Map();
  const docks = [];
  const used = new Set();
  const dockName = (name) => {
    let n = name && name !== '_' && name !== 'unused' ? name : 'h';
    for (let i = 1; used.has(n); i++) n = `${name && name !== '_' && name !== 'unused' ? name : 'h'}${i}`;
    used.add(n);
    return n;
  };
  for (const { name, type } of statement.binders) {
    const v = variable(name);
    docks.push({ v, name: dockName(name), type: term(type, scope) });
    scope.set(name, v);
  }
  let resultType = term(statement.type, scope);
  let body = parseSolution(level.solution);
  while (body.tag === 'fun') {
    body.binders.forEach((name) => {
      if (resultType.tag === 'app' && resultType.fn.tag === 'const' && resultType.fn.name === 'Not') {
        resultType = pi(variable('unused'), resultType.args[0], constant('False'));
      }
      if (resultType.tag !== 'pi') throw new Error(`${level.id}: the solution's λ has more binders than the statement has arrows`);
      const v = resultType.v.hint === 'unused' ? variable(name) : resultType.v;
      docks.push({ v, name: dockName(resultType.v.hint === 'unused' ? name : resultType.v.hint), type: resultType.domain });
      scope.set(name, v);
      // An arrow's binder does not occur in its body, so a fresh one is safe.
      resultType = resultType.body;
    });
    body = body.body;
  }
  return { name: level.id, docks, resultType, body: term(body, scope) };
}

// Elaborates every level of a chapter in order; later levels see earlier
// ones as constants whose arguments are all explicit.
export function elaborateChapter(chapter, core) {
  const prelude = preludeSignature(core);
  const earlier = new Map();
  const signature = (name) => earlier.get(name) ?? prelude(name);
  const ctorFields = (name) => core.declaration(name).fields;
  const ctorFamily = (name) => core.declaration(name).family;
  return chapter.levels.map((level) => {
    const floor = elaborateLevel(level, { signature, ctorFields, ctorFamily });
    earlier.set(level.id, { hints: floor.docks.map((d) => d.name), skip: 0 });
    return floor;
  });
}
