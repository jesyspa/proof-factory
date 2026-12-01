// Turns a level's statement and reference solution into core terms. Lean
// infers what the text leaves out: implicit arguments, binder types without
// annotation, match motives and indices. Those become holes, `{ tag: 'hole' }`,
// which the editor fills in the same way as an unwired forced input.
import { implicitInfo } from '../core/lean.mjs';
import { Prop, Type, anyTerm, app, arm, constant, lam, match, pi, self, variable } from '../core/terms.mjs';
import { parseSolution, parseStatement } from './solution.mjs';

export const hole = () => ({ tag: 'hole' });
export const isHole = (t) => t.tag === 'hole';

// signature(name) gives a constant's Π binder hints and how many leading
// binders Lean makes implicit, or undefined when there is no such constant.
function preludeSignature(core) {
  return (name) => {
    let type;
    try { type = core.declaration(name).type; } catch { return undefined; }
    const hints = [];
    for (; type.tag === 'pi'; type = type.body) hints.push(type.v.hint);
    return { hints, skip: implicitInfo(core, name)?.skip ?? 0 };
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
          case '×': return app(constant('Prod'), l, r);
          case '⊕': return app(constant('Sum'), l, r);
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
// and the body of the reference solution. The docks are the statement's
// explicit binders only. A solution's leading λ is a function on the floor,
// not more docks, so an arrow, ∀ or ¬ in the result type stays as written.
function elaborateLevel(level, { signature, ctorFields, ctorFamily }) {
  const term = elaborator({ signature, ctorFields, ctorFamily, selfName: level.id });
  const statement = parseStatement(level.statement);
  const scope = new Map();
  const docks = [];
  for (const { name, type } of statement.binders) {
    const v = variable(name);
    docks.push({ v, name, type: term(type, scope) });
    scope.set(name, v);
  }
  const resultType = term(statement.type, scope);
  return { name: level.id, docks, resultType, body: term(parseSolution(level.solution), scope) };
}

// Declares a chapter's inductive types in the core, in order. Each is
// { name, signature, constructors }: `signature` is the Lean text after the
// type's name, as in `inductive Tree (α : Type) : Type`, its binders being
// the parameters. `constructors` maps each constructor's short name to the
// text after it, as in `| node (l : Tree α) (x : α) (r : Tree α) : Tree α`.
// The text must state every type: Lean would infer what a hole stands for.
//
// A structure has `fields` instead: an object from each field's name to its
// type's text, as in `structure Point where x : Nat`. Its constructor is
// `mk`, taking the fields in order, and each field is a projection.
export function declareTypes(core, types = []) {
  for (const { name, signature, constructors: given, fields } of types) {
    const parameterNames = parseStatement(signature).parameters;
    const constructors = fields ? { mk: `${Object.entries(fields).map(([f, t]) => `(${f} : ${t}) `).join('')}: ${
      [name, ...parameterNames].join(' ')}` } : given;
    const prelude = preludeSignature(core);
    const binderTypes = (parsed, scope, into) => parsed.binders.map(({ name: hint, type }) => {
      const domain = elaborateClosed(type, scope);
      const v = variable(hint);
      scope.set(hint, v);
      into.push([v, domain]);
      return v;
    });
    const family = parseStatement(signature);
    const term = elaborator({
      signature: (n) => (n === name ? { hints: family.parameters, skip: 0 } : prelude(n)),
      ctorFields: (n) => core.declaration(n).fields,
      ctorFamily: (n) => core.declaration(n).family,
    });
    const elaborateClosed = (ast, scope) => {
      const t = term(ast, scope);
      if (anyTerm(t, isHole)) throw new Error(`${name}: state every type in its declaration`);
      return t;
    };
    const close = (binders, body) => binders.reduceRight((b, [v, domain]) => pi(v, domain, b), body);
    // Each signature gets its own parameter variables.
    const withParameters = (build) => {
      const scope = new Map();
      const binders = [];
      binderTypes(family, scope, binders);
      return close(binders, build(scope, binders));
    };
    const type = withParameters((scope) => elaborateClosed(family.type, scope));
    const ctors = Object.entries(constructors).map(([short, text]) => ({
      name: `${name}.${short}`,
      type: withParameters((scope) => {
        const parsed = parseStatement(text);
        const fields = [];
        binderTypes(parsed, scope, fields);
        return close(fields, elaborateClosed(parsed.type, scope));
      }),
    }));
    const parameters = family.parameters.length;
    if (fields) core.addStructure({ name, type, parameters, constructor: ctors[0], fields: Object.keys(fields) });
    else core.addInductive({ name, type, parameters, constructors: ctors, declared: true });
  }
}

// Elaborates every level of a chapter in order; later levels see earlier
// ones as constants whose arguments are all explicit.
// The chapter's own types are declared in the core first.
export function elaborateChapter(chapter, core) {
  try { declareTypes(core, chapter.types); }
  catch (cause) { throw new Error(`${chapter.id}: ${cause.message}`, { cause }); }
  const prelude = preludeSignature(core);
  const earlier = new Map();
  const signature = (name) => earlier.get(name) ?? prelude(name);
  const ctorFields = (name) => core.declaration(name).fields;
  const ctorFamily = (name) => core.declaration(name).family;
  return chapter.levels.map((level) => {
    try {
      const floor = elaborateLevel(level, { signature, ctorFields, ctorFamily });
      earlier.set(level.id, { hints: floor.docks.map((d) => d.name), skip: 0 });
      return floor;
    } catch (cause) { throw new Error(`${chapter.id}/${level.id}: ${cause.message}`, { cause }); }
  });
}
