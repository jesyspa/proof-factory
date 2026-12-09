// @ts-check
// Turns a level's statement and reference solution into core terms. Lean
// infers what the text leaves out: implicit arguments, binder types without
// annotation, match motives and indices. Those become holes, `{ tag: 'hole' }`,
// which the editor fills in the same way as an unwired forced input.
import { implicitInfo } from '../core/lean.ts';
import { Prop, Type, anyTerm, app, arm, constant, lam, match, pi, self, variable } from '../core/terms.ts';
import { parseSolution, parseStatement } from './solution.mjs';

/** @typedef {import('../core/terms.ts').Term} Term */
/** @typedef {import('../core/terms.ts').Var} Var */
/** @typedef {import('../core/terms.ts').Hole} Hole */
/** @typedef {import('../core/checker.ts').Core} Core */
/** @typedef {import('../core/checker.ts').InductiveEntry} InductiveEntry */
/** @typedef {import('./schema.mjs').Chapter} Chapter */
/** @typedef {import('./schema.mjs').DeclaredType} DeclaredType */
/** @typedef {import('./schema.mjs').Level} Level */
/** @typedef {import('./solution.mjs').Ast} Ast */
/** @typedef {import('./solution.mjs').Argument} Argument */
/** @typedef {import('./solution.mjs').Statement} Statement */
/** @typedef {{ v: Var, name: string, type: Term }} Dock */
/** @typedef {{ name: string, docks: Dock[], resultType: Term, body: Term, start?: {body: Term, detached: boolean} }} LevelTerms */
/** Binder hints, and how many leading binders are implicit. @typedef {{ hints: string[], skip: number }} NameSignature */
/**
 * @typedef {{
 *   signature: (name: string) => NameSignature | undefined,
 *   ctorFields: (name: string) => number | undefined,
 *   ctorFamily: (name: string) => InductiveEntry | undefined,
 * }} Lookups
 */

/** @returns {Hole} */
export const hole = () => ({ tag: 'hole' });
/** @param {Term} t @returns {t is Hole} */
export const isHole = (t) => t.tag === 'hole';

// A constructor's field count and family, or undefined for other names.
/** @param {Core} core @returns {Pick<Lookups, 'ctorFields' | 'ctorFamily'>} */
function constructorLookups(core) {
  const ctor = (/** @type {string} */ name) => {
    const entry = core.declaration(name);
    return entry.kind === 'constructor' ? entry : undefined;
  };
  return { ctorFields: (name) => ctor(name)?.fields, ctorFamily: (name) => ctor(name)?.family };
}

// signature(name) gives a constant's Π binder hints and how many leading
// binders Lean makes implicit, or undefined when there is no such constant.
/** @param {Core} core @returns {(name: string) => NameSignature | undefined} */
function preludeSignature(core) {
  return (name) => {
    /** @type {Term} */
    let type;
    try { type = core.declaration(name).type; } catch { return undefined; }
    const hints = [];
    for (; type.tag === 'pi'; type = type.body) hints.push(type.v.hint);
    return { hints, skip: implicitInfo(core, name)?.skip ?? 0 };
  };
}

// scope: Map from names to variables. selfName names the level's own
// recursive calls. ctorFields(name) is a constructor's field count.
/** @param {Lookups & { selfName?: string }} lookups */
function elaborator({ signature, ctorFields, ctorFamily, selfName }) {
  /** @param {Ast} ast @param {Map<string, Var>} scope @returns {Term} */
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
        const body = term(ast.body, inner);
        return binders.reduceRight((b, { v, domain }) => lam(v, domain, b), ast.body.tag === 'fun' && body.tag === 'lam' ? { ...body, nested: true } : body);
      }
      case 'match': {
        const scrutinee = term(ast.scrutinee, scope);
        const family = ast.arms.length ? ctorFamily(ast.arms[0].ctor) : undefined;
        const indices = family ? Array.from({ length: family.arity - family.parameters }, hole) : [];
        return match(scrutinee, indices, hole(), ast.arms.map((a) => {
          // A pattern may name the constructor's parameters too (`Eq.refl _`).
          const count = ctorFields(a.ctor);
          if (count === undefined) throw new Error(`${a.ctor} is not a constructor`);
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
      case 'let': {
        const value = term(ast.value, scope);
        const v = variable(ast.name);
        return app({ ...lam(v, hole(), term(ast.body, new Map(scope).set(ast.name, v))), shared: true }, value);
      }
      case 'nomatch': return match(term(ast.scrutinee, scope), [], hole(), []);
      default: throw new Error(`Cannot elaborate ${/** @type {{ tag: string }} */ (ast).tag}`);
    }
  };

  /**
   * @param {Extract<Ast, { tag: 'forall' | 'exists' }>} ast @param {typeof ast.binders} binders
   * @param {Map<string, Var>} scope @returns {Term}
   */
  function quantify(ast, binders, scope) {
    if (!binders.length) return term(ast.body, scope);
    const [{ name, type }, ...rest] = binders;
    const domain = type ? term(type, scope) : hole();
    const v = variable(name);
    const body = quantify(ast, rest, new Map(scope).set(name, v));
    return ast.tag === 'forall' ? pi(v, domain, body) : app(constant('Exists'), hole(), lam(v, domain, body));
  }

  /** @param {string | Ast} fn @param {Argument[]} args @param {Map<string, Var>} scope @returns {Term} */
  function head(fn, args, scope) {
    const positional = args.filter((a) => !a.named).map((a) => term(a.value, scope));
    if (typeof fn !== 'string') {
      if (fn.tag !== 'ident') return app(term(fn, scope), ...positional);
      fn = fn.name;
    }
    const local = scope.get(fn);
    if (local) return app(local, ...positional);
    if (fn === 'Prop') return Prop;
    if (fn === 'Type') return Type;
    if (fn === selfName) return self(...positional);
    const sig = signature(fn);
    if (!sig) throw new Error(`Unknown name ${fn}`);
    /** @type {Term[]} */
    const implicit = Array.from({ length: sig.skip }, hole);
    for (const { named, value } of args) {
      if (!named) continue;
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
/** @param {Pick<Level, 'id' | 'statement' | 'solution' | 'start'>} level @param {Lookups} lookups @returns {LevelTerms} */
function elaborateLevel(level, lookups, nameFields = false) {
  const term = elaborator({ ...lookups, selfName: level.id });
  /** @template T @param {string} field @param {() => T} read @returns {T} */
  const within = (field, read) => {
    try { return read(); }
    catch (cause) { throw nameFields ? new Error(`${field}: ${message(cause)}`, { cause }) : cause; }
  };
  const statement = within('statement', () => parseStatement(level.statement));
  /** @type {Map<string, Var>} */
  const scope = new Map();
  /** @type {Dock[]} */
  const docks = [];
  const resultType = within('statement', () => {
    for (const { name, type } of statement.binders) {
      const v = variable(name);
      docks.push({ v, name, type: term(type, scope) });
      scope.set(name, v);
    }
    return term(statement.type, scope);
  });
  const body = within('solution', () => term(parseSolution(level.solution), scope));
  if (level.start === undefined) return { name: level.id, docks, resultType, body };
  const detached = typeof level.start !== 'string';
  const source = typeof level.start === 'string' ? level.start : level.start.detached;
  let start;
  try { start = term(parseSolution(source), scope); }
  catch (cause) { throw new Error(`start${detached ? '.detached' : ''}: ${message(cause)}`, { cause }); }
  return { name: level.id, docks, resultType, body, start: { body: start, detached } };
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
/** @param {Core} core @param {DeclaredType[]} [types] */
export function declareTypes(core, types = []) {
  for (const declared of types) {
    const { name, signature, fields } = declared;
    const parameterNames = parseStatement(signature).parameters;
    const constructors = declared.fields ? { mk: `${Object.entries(declared.fields).map(([f, t]) => `(${f} : ${t}) `).join('')}: ${
      [name, ...parameterNames].join(' ')}` } : declared.constructors;
    const prelude = preludeSignature(core);
    /** @param {Statement} parsed @param {Map<string, Var>} scope @param {[Var, Term][]} into */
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
      ...constructorLookups(core),
    });
    /** @param {Ast} ast @param {Map<string, Var>} scope */
    const elaborateClosed = (ast, scope) => {
      const t = term(ast, scope);
      if (anyTerm(t, isHole)) throw new Error(`${name}: state every type in its declaration`);
      return t;
    };
    /** @param {[Var, Term][]} binders @param {Term} body */
    const close = (binders, body) => binders.reduceRight((b, [v, domain]) => pi(v, domain, b), body);
    // Each signature gets its own parameter variables.
    /** @param {(scope: Map<string, Var>) => Term} build */
    const withParameters = (build) => {
      /** @type {Map<string, Var>} */
      const scope = new Map();
      /** @type {[Var, Term][]} */
      const binders = [];
      binderTypes(family, scope, binders);
      return close(binders, build(scope));
    };
    const type = withParameters((scope) => elaborateClosed(family.type, scope));
    const ctors = Object.entries(constructors).map(([short, text]) => ({
      name: `${name}.${short}`,
      type: withParameters((scope) => {
        const parsed = parseStatement(text);
        /** @type {[Var, Term][]} */
        const ctorFields = [];
        binderTypes(parsed, scope, ctorFields);
        return close(ctorFields, elaborateClosed(parsed.type, scope));
      }),
    }));
    const parameters = family.parameters.length;
    if (fields) core.addStructure({ name, type, parameters, constructor: ctors[0], fields: Object.keys(fields) });
    else core.addInductive({ name, type, parameters, constructors: ctors, declared: true });
  }
}

/** @param {unknown} cause */
const message = (cause) => (cause instanceof Error ? cause.message : String(cause));

// A chapter's levels, each elaborated when first asked for. A level sees the
// levels before it as constants whose arguments are all explicit; it needs
// only their statements' binder names, so it elaborates no other level.
// The chapter's own types are declared in the core first, and its library
// entries are levels before the first.
/**
 * @param {Pick<Chapter, 'id' | 'types' | 'library'> & { levels: Pick<Level, 'id' | 'statement' | 'solution' | 'start'>[] }} chapter
 * @param {Core} core
 */
export function chapterElaborator(chapter, core) {
  try { declareTypes(core, chapter.types); }
  catch (cause) { throw new Error(`${chapter.id}: ${message(cause)}`, { cause }); }
  const prelude = preludeSignature(core);
  const constructors = constructorLookups(core);
  // Library entries come before the jobs, at negative positions.
  const library = chapter.library ?? [];
  /** @param {number} j */
  const entry = (j) => j < 0 ? library[library.length + j] : chapter.levels[j];
  const index = new Map([...library, ...chapter.levels].map((l, i) => [l.id, i - library.length]));
  /** @type {Map<number, NameSignature>} */
  const signatures = new Map();
  /** @param {number} j */
  const signatureOf = (j) => {
    let s = signatures.get(j);
    if (!s) {
      const { id, statement } = entry(j);
      try { s = { hints: parseStatement(statement).binders.map((b) => b.name), skip: 0 }; }
      catch (cause) { throw new Error(`${chapter.id}/${id}: ${message(cause)}`, { cause }); }
      signatures.set(j, s);
    }
    return s;
  };
  // The names visible to job i: the prelude and the jobs before it.
  /** @param {number} i @returns {Lookups} */
  const lookups = (i) => ({
    signature: (name) => {
      const j = index.get(name);
      return j !== undefined && j < i ? signatureOf(j) : prelude(name);
    },
    ...constructors,
  });
  return {
    /** @param {number} i */
    level: (i) => {
      const level = entry(i);
      try { return elaborateLevel(level, lookups(i), true); }
      catch (cause) { throw new Error(`${chapter.id}/${level.id}: ${message(cause)}`, { cause }); }
    },
    // A scene board shown before job i. It is no job, so `Self` names its recursive calls.
    /** @param {number} i @param {string} statement @param {string} term */
    board: (i, statement, term) => elaborateLevel({ id: 'Self', statement, solution: term }, lookups(i)),
  };
}

// Elaborates the library entries and then every level of a chapter, in order.
/** @param {Parameters<typeof chapterElaborator>[0]} chapter @param {Core} core @returns {LevelTerms[]} */
export function elaborateChapter(chapter, core) {
  const { level } = chapterElaborator(chapter, core);
  const before = chapter.library?.length ?? 0;
  return Array.from({ length: before + chapter.levels.length }, (_, i) => level(i - before));
}
