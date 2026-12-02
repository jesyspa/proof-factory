// @ts-check
import { numeral, shownName } from './notation.mjs';
import { anyTerm, app, arm, constant, instantiate, lam, match, occurs, pi, resolveSelf, spine, substitute, substituteKeepingSelf, variable } from './terms.mjs';
/** @typedef {import('./term-types.mjs').Term} Term */
/** @typedef {import('./term-types.mjs').Var} Var */
/** @typedef {import('./term-types.mjs').Pi} Pi */
/** @typedef {import('./term-types.mjs').Match} Match */

/** The type of each free variable. @typedef {ReadonlyMap<Var, Term>} Scope */
/** @typedef {{ name: string, type: Term }} Signature */
/** @typedef {{ name: string, type: Term, body: Term }} Definition */
/**
 * @typedef {{ kind: 'inductive', name: string, type: Term, parameters: number, arity: number,
 *   elimination: 'prop' | 'any', constructors: Map<string, ConstructorEntry>, declared: boolean,
 *   projections?: string[] }} InductiveEntry
 * @typedef {{ kind: 'constructor', name: string, family: InductiveEntry, type: Term, fields: number }} ConstructorEntry
 * @typedef {{ kind: 'definition', name: string, type: Term, body: Term, value: Term, theorem: boolean,
 *   decreasing?: number, numeral?: boolean, projection?: { family: InductiveEntry, index: number } }} DefinitionEntry
 * @typedef {{ kind: 'axiom', name: string, type: Term }} AxiomEntry
 * @typedef {InductiveEntry | ConstructorEntry | DefinitionEntry | AxiomEntry} Entry
 */
/**
 * What a definition body's Self calls are checked against: the definition's
 * type, its parameters' positions, the positions every Self call so far
 * decreases, and whether the body is a draft.
 * @typedef {{ type: Term, parameters: Map<Var, number>, candidates: number[] | undefined, draft: boolean }} Recursion
 */
/**
 * The constructor fields a match made available for structural recursion:
 * the parameter position they descend from (`root`) and how many arguments a
 * field that is a function takes. `consumed` marks a discriminant already matched.
 * @typedef {Map<Term, { root?: number, arity?: number, consumed?: boolean }>} Smaller
 */

export class CheckError extends Error {
  name = 'CheckError';
}

/** @param {unknown} ok @param {string} message @returns {asserts ok} */
function requireTerm(ok, message) {
  if (!ok) throw new CheckError(message);
}

/** @param {Scope} scope @param {Var} v @param {Term} type */
function bind(scope, v, type) {
  requireTerm(v.tag === 'var' && !scope.has(v), 'Expected a fresh binder variable');
  return new Map(scope).set(v, type);
}

export class Core {
  /** @type {Map<string, Entry>} */
  #declarations = new Map();

  // Copy checked declarations together to preserve binder and family identities
  // within the copy. The new core starts with an empty numeral cache.
  fork() {
    const core = new Core();
    core.#declarations = structuredClone(this.#declarations);
    return core;
  }

  /** @param {string} name @returns {Entry} */
  declaration(name) {
    const entry = this.#declarations.get(name) ?? this.#numeral(name);
    requireTerm(entry, `Unknown constant: ${shownName(name)}`);
    return entry;
  }

  // A numeral `n` is a constant of type Nat that unfolds to `Nat.succ` of
  // the numeral before it, as Lean's kernel identifies `n + 1` with `Nat.succ n`.
  /** @type {Map<string, DefinitionEntry>} */
  #numerals = new Map();
  /** @param {string} name */
  #numeral(name) {
    if (!numeral(name) || !this.#declarations.has('Nat.succ')) return undefined;
    let entry = this.#numerals.get(name);
    if (!entry) {
      const n = BigInt(name);
      const value = n === 0n ? constant('Nat.zero') : app(constant('Nat.succ'), constant(String(n - 1n)));
      entry = { kind: 'definition', name, type: constant('Nat'), body: value, value, theorem: false, numeral: true };
      this.#numerals.set(name, entry);
    }
    return entry;
  }

  // Every constant's name, in the order it was added.
  names() {
    return [...this.#declarations.keys()];
  }

  /** @param {Entry} entry */
  #insert(entry) {
    requireTerm(!this.#declarations.has(entry.name), `Duplicate constant: ${shownName(entry.name)}`);
    this.#declarations.set(entry.name, entry);
  }

  // Without `declared`, these signatures describe existing Lean inductives
  // and are trusted. A declared inductive is a new Lean declaration: its
  // constructors must return the family at its own parameters, mention it
  // only strictly positively, and take fields that fit its sort. Its
  // elimination then follows Lean's rule unless given.
  /**
   * @param {{ name: string, type: Term, parameters: number, elimination?: 'prop' | 'any',
   *   constructors: readonly Signature[], declared?: boolean }} spec
   */
  addInductive({ name, type, parameters, elimination, constructors, declared = false }) {
    this.#sort(this.infer(type));
    const arity = this.#arity(type);
    requireTerm(Number.isInteger(parameters) && parameters >= 0 && parameters <= arity, `Invalid parameters of ${name}`);
    requireTerm(elimination === undefined || elimination === 'prop' || elimination === 'any', `Invalid elimination of ${name}`);
    /** @type {InductiveEntry} */
    const family = { kind: 'inductive', name, type, parameters, arity, elimination: elimination ?? 'any', constructors: new Map(), declared };
    this.#insert(family);
    try {
      for (const { name: ctor, type: signature } of constructors) {
        requireTerm(!declared || ctor !== `${name}.rec`, `${ctor} conflicts with Lean's generated recursor`);
        this.#sort(this.infer(signature));
        const fields = this.#arity(signature) - parameters;
        requireTerm(fields >= 0, `Missing parameters of ${ctor}`);
        /** @type {ConstructorEntry} */
        const entry = { kind: 'constructor', name: ctor, family, type: signature, fields };
        this.#insert(entry);
        family.constructors.set(ctor, entry);
      }
      if (declared) {
        const subsingleton = [...family.constructors.values()].map((entry) => this.#checkConstructor(family, entry));
        const large = this.#resultSort(type) > 0 || (subsingleton.length <= 1 && subsingleton.every(Boolean));
        family.elimination = elimination ?? (large ? 'any' : 'prop');
      }
    } catch (error) {
      for (const ctor of family.constructors.keys()) this.#declarations.delete(ctor);
      this.#declarations.delete(name);
      throw error;
    }
  }

  // A structure is a declared inductive with one constructor, no indices and
  // fields that do not mention it. Each field gets a projection `<name>.<field>`
  // that takes the parameters and the structure, and later field types see
  // earlier fields as projections of it. `fields` names the constructor's fields.
  /** @param {{ name: string, type: Term, parameters: number, constructor: Signature, fields: readonly string[] }} spec */
  addStructure({ name, type, parameters, constructor, fields }) {
    this.addInductive({ name, type, parameters, constructors: [constructor], declared: true });
    const family = /** @type {InductiveEntry} */ (this.declaration(name));
    const ctor = /** @type {ConstructorEntry} */ (family.constructors.get(constructor.name));
    const projections = fields.map((field) => `${name}.${field}`);
    try {
      requireTerm(family.arity === parameters, `${name}: a structure has no indices`);
      requireTerm(fields.length === ctor.fields && new Set(fields).size === fields.length, `${name}: name each field once`);
      for (let t = ctor.type; t.tag === 'pi'; t = t.body) {
        requireTerm(!anyTerm(t.domain, (x) => x.tag === 'const' && x.name === name), `${name}: a structure's fields must not mention it`);
      }
      // Fresh parameters for one projection, and field i's type with the
      // earlier fields as projections of `value`.
      const parametersOf = () => {
        /** @type {[Var, Term][]} */
        const binders = [];
        let t = ctor.type;
        for (let i = 0; i < parameters; i++) {
          const binder = this.#whnfPi(t, `${name}: parameter ${i + 1}`);
          const v = variable(binder.v.hint);
          binders.push([v, binder.domain]);
          t = instantiate(binder, v);
        }
        const params = binders.map(([v]) => v);
        /** @param {number} i @param {Term} value */
        const fieldType = (i, value) => {
          let s = t;
          for (let j = 0; j < i; j++) s = instantiate(this.#whnfPi(s, `${name}: field ${j + 1}`), app(constant(projections[j]), ...params, value));
          return this.#whnfPi(s, `${name}: field ${i + 1}`).domain;
        };
        return { binders, struct: app(constant(name), ...params), fieldType };
      };
      projections.forEach((projection, i) => {
        /** @param {[Var, Term][]} binders @param {(v: Var, domain: Term, body: Term) => Term} make @param {Term} body */
        const close = (binders, make, body) => binders.reduceRight((inner, [v, domain]) => make(v, domain, inner), body);
        const value = variable('self');
        const typed = parametersOf();
        const type = close(typed.binders, pi, pi(value, typed.struct, typed.fieldType(i, value)));
        const { binders, struct, fieldType } = parametersOf();
        const vars = fields.map((f) => variable(f));
        const [arg, motive] = [variable('self'), variable('self')];
        const body = close(binders, lam, lam(arg, struct,
          match(arg, [], lam(motive, struct, fieldType(i, motive)), [arm(constructor.name, vars, vars[i])])));
        const definition = this.#checkDefinition({ name: projection, type, body }, false);
        this.#insert({ ...definition, projection: { family, index: i } });
      });
      family.projections = projections;
    } catch (error) {
      for (const n of [...projections, ...family.constructors.keys(), name]) this.#declarations.delete(n);
      throw error;
    }
  }

  // Checks a declared constructor's signature. Returns whether it would let
  // a Prop family eliminate into any sort: every field is a proof or appears
  // among the result's indices.
  /** @param {InductiveEntry} family @param {Signature} constructor */
  #checkConstructor(family, { name, type }) {
    /** @param {Term} t */
    const mentions = (t) => anyTerm(t, (x) => x.tag === 'const' && x.name === family.name);
    /** @type {Scope} */
    let scope = new Map();
    let expected = family.type;
    let signature = type;
    /** @type {Var[]} */
    const params = [];
    for (let i = 0; i < family.parameters; i++) {
      const description = `Parameter ${i + 1} of ${shownName(name)}`;
      const [want, have] = [this.#whnfPi(expected, description), this.#whnfPi(signature, description)];
      this.#expect(have.domain, want.domain, description, scope);
      const v = variable(have.v.hint);
      scope = bind(scope, v, have.domain);
      params.push(v);
      expected = instantiate(want, v);
      signature = instantiate(have, v);
    }
    const sort = this.#resultSort(expected, scope);
    /** @param {readonly Term[]} args */
    const ownIndices = (args) => args.slice(0, family.parameters).every((a, i) => a === params[i]) &&
      !args.slice(family.parameters).some(mentions);
    // The family at its own parameters, possibly under binders that do not mention it.
    /** @param {Term} t @param {Scope} s @returns {void} */
    const recursive = (t, s) => {
      t = this.whnf(t);
      if (t.tag === 'pi') {
        requireTerm(!mentions(t.domain), `${name}: ${family.name} must not appear left of an arrow in a field`);
        const v = variable(t.v.hint);
        return recursive(instantiate(t, v), bind(s, v, t.domain));
      }
      const [head, args] = spine(t);
      if (head.tag === 'const' && head.name === family.name) {
        requireTerm(args.length === family.arity && ownIndices(args), `${name}: a field must use ${family.name} at its own parameters`);
      } else {
        requireTerm(!mentions(t), `${name}: ${family.name} may only appear as a field's type`);
      }
    };
    /** @type {{ v: Var, proof: boolean }[]} */
    const fields = [];
    for (let t = this.whnf(signature); t.tag === 'pi'; t = this.whnf(signature)) {
      recursive(t.domain, scope);
      const fieldSort = this.#sort(this.infer(t.domain, scope));
      requireTerm(sort === 0 || fieldSort <= sort, `${name}: a field is too large for ${family.name}`);
      const v = variable(t.v.hint);
      scope = bind(scope, v, t.domain);
      fields.push({ v, proof: fieldSort === 0 });
      signature = instantiate(t, v);
    }
    const [head, args] = spine(this.whnf(signature));
    requireTerm(head.tag === 'const' && head.name === family.name && args.length === family.arity && ownIndices(args),
      `${name} must return ${family.name} at its own parameters`);
    const indices = args.slice(family.parameters);
    return fields.every(({ v, proof }) => proof || indices.includes(v));
  }

  // An axiom is a trusted constant with no value, like Lean's Classical.em.
  /** @param {Signature} axiom */
  addAxiom({ name, type }) {
    this.#sort(this.infer(type));
    this.#insert({ kind: 'axiom', name, type });
  }

  /** @param {Definition} definition */
  addDefinition({ name, type, body }) {
    requireTerm(!this.#declarations.has(name), `Duplicate constant: ${shownName(name)}`);
    this.#insert(this.#checkDefinition({ name, type, body }, false));
  }

  // Drafts use typed placeholders in the body only and never enter the core's
  // declaration table.
  /** @param {Definition} draft */
  checkDraft({ name, type, body }) {
    requireTerm(!this.#declarations.has(name), `Duplicate constant: ${shownName(name)}`);
    return this.#checkDefinition({ name, type, body }, true);
  }

  /** @param {Definition} definition @param {boolean} draft @returns {DefinitionEntry} */
  #checkDefinition({ name, type, body }, draft) {
    const theorem = this.#sort(this.infer(type)) === 0;
    /** @type {Map<Var, number>} */
    const parameters = new Map();
    for (let t = body; t.tag === 'lam'; t = t.body) parameters.set(t.v, parameters.size);
    /** @type {Recursion} */
    const recursion = { type, parameters, candidates: undefined, draft };
    this.#expect(this.#infer(body, new Map(), recursion, new Map()), type, `Body of ${name}`);
    const decreasing = recursion.candidates && this.#decreasingParameter(type, recursion.candidates);
    const value = decreasing === undefined ? body : resolveSelf(body, name);
    return { kind: 'definition', name, type, body, value, theorem, decreasing };
  }

  /** @param {Term} type @param {readonly number[]} candidates */
  #decreasingParameter(type, candidates) {
    // Lean chooses a structural argument from the original signature, before
    // any Match refines its indices. A smaller field alone is not enough.
    for (let i = 0; i <= candidates[candidates.length - 1]; i++) {
      const binder = this.#whnfPi(type, `Parameter ${i + 1}`);
      if (candidates.includes(i)) {
        const [head, args] = spine(this.whnf(binder.domain));
        const family = head.tag === 'const' ? this.declaration(head.name) : undefined;
        if (family?.kind === 'inductive') {
          const indices = args.slice(family.parameters);
          if (indices.every(t => t.tag === 'var') && new Set(indices).size === indices.length) return i;
        }
      }
      type = binder.body;
    }
    throw new CheckError('Self needs a decreasing inductive parameter with distinct variable indices');
  }

  /** @param {Term} term @param {Scope} [scope] @returns {Term} */
  infer(term, scope = new Map()) {
    return this.#infer(term, scope, undefined, new Map());
  }

  /** @param {Term} term @param {Term} type */
  check(term, type) {
    this.#sort(this.infer(type));
    this.#expect(this.infer(term), type, 'Term');
  }

  // Weak-head reduction leaves arguments and binders alone until demanded.
  /** @param {Term} term @returns {Term} */
  whnf(term) {
    let [head, args] = spine(term);
    while (true) {
      if (head.tag === 'const') {
        const d = this.declaration(head.name);
        if (d.kind !== 'definition') break;
        if (d.decreasing !== undefined) {
          const arg = args[d.decreasing];
          if (!arg || !this.#asConstructor(this.whnf(arg))) break;
        }
        head = d.value;
      } else if (head.tag === 'lam' && args.length) {
        head = instantiate(head, args[0]);
        args = args.slice(1);
      } else if (head.tag === 'match') {
        const ctor = this.#asConstructor(this.whnf(head.scrutinee));
        // A checked match on True can use True.intro even for a neutral proof.
        if (!ctor && head.arms.length === 1 && head.arms[0].ctor === 'True.intro' && !head.arms[0].fields.length) {
          head = head.arms[0].body;
        } else {
          if (!ctor) break;
          const branch = head.arms.find((a) => a.ctor === ctor.entry.name);
          if (!branch) break;
          const fields = ctor.args.slice(ctor.entry.family.parameters);
          head = substitute(branch.body, new Map(branch.fields.map((v, i) => [v, fields[i]])));
        }
      } else {
        break;
      }
      const [next, extra] = spine(head);
      head = next;
      args = [...extra, ...args];
    }
    return app(head, ...args);
  }

  // `scope` maps free variables to their types. Proof irrelevance needs it to
  // see that two terms are proofs of the same proposition.
  /** @param {Term} a @param {Term} b @param {Scope} [scope] @returns {boolean} */
  convertible(a, b, scope = new Map()) {
    if (a === b) return true;
    a = this.whnf(a);
    b = this.whnf(b);
    if (a === b) return true;
    return this.#structural(a, b, scope) || this.#eta(a, b, scope) || this.#eta(b, a, scope) ||
      this.#structureEta(a, b, scope) || this.#structureEta(b, a, scope) || this.#irrelevant(a, b, scope);
  }

  // Lean identifies a structure value s with its constructor applied to
  // the projections of s.
  /** @param {Term} a @param {Term} b @param {Scope} scope */
  #structureEta(a, b, scope) {
    const ctor = this.#asConstructor(a);
    const projections = ctor?.entry.family.projections;
    if (!ctor || !projections || this.#asConstructor(b)) return false;
    const params = ctor.args.slice(0, ctor.entry.family.parameters);
    if (!projections.length) {
      try { return this.convertible(this.infer(b, scope), app(constant(ctor.entry.family.name), ...params), scope); }
      catch (e) { if (e instanceof CheckError) return false; throw e; }
    }
    return projections.every((p, i) => this.convertible(ctor.args[params.length + i], app(constant(p), ...params, b), scope));
  }

  // Lean identifies f with fun x => f x.
  /** @param {Term} a @param {Term} b @param {Scope} scope */
  #eta(a, b, scope) {
    if (a.tag !== 'lam' || b.tag === 'lam') return false;
    const v = variable(a.v.hint);
    return this.convertible(instantiate(a, v), app(b, v), new Map(scope).set(v, a.domain));
  }

  // Any two proofs of the same proposition are definitionally equal.
  /** @param {Term} a @param {Term} b @param {Scope} scope */
  #irrelevant(a, b, scope) {
    /** @param {Term} t */
    const proposition = (t) => {
      try {
        const type = this.#infer(t, scope, undefined, new Map());
        const sort = this.whnf(this.#infer(type, scope, undefined, new Map()));
        return sort.tag === 'sort' && sort.level === 0 ? type : undefined;
      } catch (error) {
        if (error instanceof CheckError) return undefined;
        throw error;
      }
    };
    const pa = proposition(a);
    if (pa === undefined) return false;
    const pb = proposition(b);
    return pb !== undefined && this.convertible(pa, pb, scope);
  }

  // `a` and `b` have the same tag; each case tests `b`'s only to narrow its type.
  /** @param {Term} a @param {Term} b @param {Scope} scope */
  #structural(a, b, scope) {
    if (a.tag !== b.tag) return false;
    /** @param {Term} x @param {Term} y */
    const eq = (x, y, s = scope) => this.convertible(x, y, s);
    /** @param {readonly Term[]} xs @param {readonly Term[]} ys */
    const eqList = (xs, ys) => xs.length === ys.length && xs.every((x, i) => eq(x, ys[i]));
    switch (a.tag) {
      case 'sort': return b.tag === 'sort' && a.level === b.level;
      case 'var': return false;
      case 'const': return b.tag === 'const' && a.name === b.name;
      case 'pi':
      case 'lam': {
        if (b.tag !== 'pi' && b.tag !== 'lam') return false;
        const v = variable();
        return eq(a.domain, b.domain) && eq(instantiate(a, v), instantiate(b, v), new Map(scope).set(v, a.domain));
      }
      case 'app': return b.tag === 'app' && eq(a.fn, b.fn) && eqList(a.args, b.args);
      case 'self': return b.tag === 'self' && eqList(a.args, b.args);
      case 'match': return b.tag === 'match' && eq(a.scrutinee, b.scrutinee) && eqList(a.indices, b.indices) && eq(a.motive, b.motive) &&
        a.arms.length === b.arms.length && a.arms.every(({ ctor, fields, body }) => {
          const other = b.arms.find((arm) => arm.ctor === ctor);
          if (!other || fields.length !== other.fields.length) return false;
          const vs = fields.map(() => variable());
          /** @param {readonly Var[]} xs @param {Term} t */
          const rename = (xs, t) => substitute(t, new Map(xs.map((v, i) => [v, vs[i]])));
          return eq(rename(fields, body), rename(other.fields, other.body));
        });
      default: return false;
    }
  }

  // The sort at the end of a Π telescope.
  /** @param {Term} type @param {Scope} [scope] */
  #resultSort(type, scope = new Map()) {
    let t = this.whnf(type);
    while (t.tag === 'pi') {
      const v = variable(t.v.hint);
      scope = bind(scope, v, t.domain);
      t = this.whnf(instantiate(t, v));
    }
    return this.#sort(t);
  }

  /** @param {Term} term */
  #arity(term) {
    let n = 0;
    for (let t = this.whnf(term); t.tag === 'pi'; t = this.whnf(t.body)) n++;
    return n;
  }

  // Whether no value of the family has these indices, which Lean decides by
  // solving the constructor's indices against the actual ones: variables are
  // free to take any value and are solved one at a time, and two different
  // constructors, or a variable under a constructor of itself, cannot be equal.
  // Anything else that cannot be solved counts as possible.
  /** @param {readonly Term[]} actual @param {readonly Term[]} ctorIndices */
  unreachable(actual, ctorIndices) {
    /** @type {Map<Var, Term>} */
    const solved = new Map();
    /** @param {Term} t */
    const resolve = (t) => this.#resolve(t, solved);
    /** @param {Var} v @param {Term} t @returns {boolean} */
    const inside = (v, t) => {
      t = resolve(t);
      const c = this.#asConstructor(t);
      return c ? c.args.some((a) => resolve(a) === v || inside(v, a)) : false;
    };
    /** @type {[Term, Term][]} */
    const queue = actual.map((a, i) => [a, ctorIndices[i]]);
    for (let pair = queue.pop(); pair; pair = queue.pop()) {
      const [a, b] = pair;
      const [x, y] = [resolve(a), resolve(b)];
      if (x === y) continue;
      const v = x.tag === 'var' ? x : y.tag === 'var' ? y : undefined;
      if (v) {
        const t = v === x ? y : x;
        if (!inside(v, t)) solved.set(v, t);
        else return true;
        continue;
      }
      const [cx, cy] = [this.#asConstructor(x), this.#asConstructor(y)];
      if (!cx || !cy) continue;
      if (cx.entry !== cy.entry) return true;
      cx.args.forEach((arg, i) => queue.push([arg, cy.args[i]]));
    }
    return false;
  }

  // What an arm of a match replaces, as Lean's match does by solving the
  // constructor's indices against the scrutinee's: a variable index absent from
  // the family's parameters and the other indices is replaced by the
  // constructor's index, and where both sides are applications of the same
  // constructor (`Nat.succ b` against `Nat.succ a`) their arguments are solved
  // in turn. Returns the variables the arm replaces, and by what.
  /** @param {readonly Term[]} actual @param {readonly Term[]} params @param {readonly Term[]} ctorIndices */
  refine(actual, params, ctorIndices) {
    /** @type {Map<Var, Term>} */
    const solved = new Map();
    /** @param {Term} t */
    const resolve = (t) => this.#resolve(t, solved);
    // `top` is the position among `actual` of a pair that is not nested.
    /** @type {[Term, Term, number | undefined][]} */
    const queue = actual.map((a, j) => [a, ctorIndices[j], j]);
    for (let item = queue.shift(); item; item = queue.shift()) {
      const [a, b, top] = item;
      const x = resolve(a);
      const y = resolve(b);
      if (x === y) continue;
      if (x.tag === 'var') {
        const free = !params.some((p) => occurs(x, p)) &&
          !(top !== undefined && actual.some((u, k) => k !== top && occurs(x, u)));
        if (free && !occurs(x, y)) solved.set(x, top === undefined ? y : b);
        continue;
      }
      const [cx, cy] = [this.#asConstructor(x), this.#asConstructor(y)];
      if (!cx || !cy || cx.entry !== cy.entry) continue;
      cx.args.forEach((arg, i) => queue.push([arg, cy.args[i], undefined]));
    }
    /** @type {Map<Var, Term>} */
    const values = new Map();
    for (const [v, value] of solved) {
      let t = value;
      for (let i = 0; i < solved.size; i++) t = substitute(t, solved);
      values.set(v, t);
    }
    return values;
  }

  // A term's weak head normal form after following the solved variables.
  /** @param {Term} t @param {ReadonlyMap<Var, Term>} solved */
  #resolve(t, solved) {
    t = this.whnf(t);
    for (let value; t.tag === 'var' && (value = solved.get(t));) t = this.whnf(value);
    return t;
  }

  // Whether the arms of a match on this variable see it replaced by the
  // constructor: a hypothesis depends on it, and neither the motive, the
  // family's parameters nor the indices mention it.
  /** @param {Term} scrutinee @param {Term} motive @param {readonly Term[]} params @param {readonly Term[]} indices */
  generalizesScrutinee(scrutinee, motive, params, indices) {
    return scrutinee.tag === 'var' && !occurs(scrutinee, motive) &&
      !params.some((p) => occurs(scrutinee, p)) && !indices.some((i) => occurs(scrutinee, i));
  }

  /** @param {Term} term */
  #asConstructor(term) {
    const [head, args] = spine(term);
    const entry = head.tag === 'const' ? this.declaration(head.name) : undefined;
    return entry?.kind === 'constructor' && args.length === entry.family.parameters + entry.fields
      ? { entry, args } : undefined;
  }

  /** @param {Term} type */
  #sort(type) {
    const t = this.whnf(type);
    requireTerm(t.tag === 'sort', 'Expected a type (a term of sort Prop, Type, or Type 1)');
    return t.level;
  }

  /** @param {Term} actual @param {Term} expected @param {string} description @param {Scope} [scope] */
  #expect(actual, expected, description, scope) {
    requireTerm(this.convertible(actual, expected, scope), `${description}: type mismatch`);
  }

  /** @param {Term} type @param {Term} arg @param {string} description */
  #apply(type, arg, description) {
    return instantiate(this.#whnfPi(type, description), arg);
  }

  /** @param {Term} type @param {string} description @returns {Pi} */
  #whnfPi(type, description) {
    const binder = this.whnf(type);
    requireTerm(binder.tag === 'pi', `${description}: expected a function type`);
    return binder;
  }

  /** @param {Term} term @param {Scope} scope @param {Recursion | undefined} recursion @param {Smaller} smaller @returns {Term} */
  #infer(term, scope, recursion, smaller) {
    /** @param {Term} t */
    const infer = (t, s = scope) => this.#infer(t, s, recursion, smaller);
    switch (term.tag) {
      case 'sort':
        requireTerm([0, 1, 2].includes(term.level), 'Unsupported sort');
        return { tag: 'sort', level: term.level + 1 };
      case 'var': {
        const type = scope.get(term);
        requireTerm(type, `Unbound variable: ${term.hint}`);
        return type;
      }
      case 'pi':
      case 'lam': {
        const domain = this.#sort(infer(term.domain));
        const body = infer(term.body, bind(scope, term.v, term.domain));
        if (term.tag === 'lam') return pi(term.v, term.domain, body);
        const codomain = this.#sort(body);
        return { tag: 'sort', level: codomain === 0 ? 0 : Math.max(domain, codomain) };
      }
      case 'const': return this.declaration(term.name).type;
      case 'sorry':
        requireTerm(recursion?.draft, 'Sorry is only allowed in draft bodies');
        this.#sort(this.infer(term.type, scope));
        return term.type;
      case 'app':
      case 'self': {
        /** @type {Term} */
        let type;
        if (term.tag === 'self') {
          requireTerm(recursion, 'Self is only allowed in a definition body');
          requireTerm(term.args.length >= recursion.parameters.size, 'Self must supply the definition parameters');
          // A field may only justify the same position as its original scrutinee.
          const positions = term.args.flatMap((a, i) => {
            const [head, args] = spine(this.whnf(a));
            const field = smaller.get(head);
            return field?.root === i && field.arity === args.length ? [i] : [];
          });
          requireTerm(positions.length, 'Self needs a smaller constructor field in the matched argument position');
          recursion.candidates = positions.filter((i) => recursion.candidates?.includes(i) ?? true);
          requireTerm(recursion.candidates.length, 'Self calls must decrease the same parameter');
          type = recursion.type;
        } else {
          type = infer(term.fn);
        }
        for (const [i, arg] of term.args.entries()) {
          const binder = this.whnf(type);
          requireTerm(binder.tag === 'pi', `Argument ${i + 1}: expected a function type`);
          this.#expect(infer(arg), binder.domain, `Argument ${i + 1}`, scope);
          type = instantiate(binder, arg);
        }
        return type;
      }
      case 'match': return this.#inferMatch(term, scope, recursion, smaller);
      default: throw new CheckError(`Unknown term form: ${term.tag}`);
    }
  }

  /** @param {Match} term @param {Scope} scope @param {Recursion | undefined} recursion @param {Smaller} smaller */
  #inferMatch(term, scope, recursion, smaller) {
    const { scrutinee, indices, motive, arms } = term;
    /** @param {Term} t */
    const infer = (t) => this.#infer(t, scope, recursion, smaller);
    const [head, args] = spine(this.whnf(infer(scrutinee)));
    const family = head.tag === 'const' ? this.declaration(head.name) : undefined;
    requireTerm(family?.kind === 'inductive' && args.length === family.arity, 'Match needs an inductive scrutinee');
    const params = args.slice(0, family.parameters);
    const actualIndices = args.slice(family.parameters);
    requireTerm(indices.length === actualIndices.length && indices.every((i, j) => {
      infer(i);
      return this.convertible(i, actualIndices[j], scope);
    }), 'Match indices do not agree with the scrutinee type');

    let indexType = params.reduce((t, p) => this.#apply(t, p, 'Inductive parameter'), family.type);
    let motiveType = infer(motive);
    /** @type {Var[]} */
    const abstractIndices = [];
    for (const _ of indices) {
      const expected = this.whnf(indexType);
      const binder = this.whnf(motiveType);
      requireTerm(expected.tag === 'pi' && binder.tag === 'pi', 'Motive must accept every index');
      this.#expect(binder.domain, expected.domain, 'Motive index', scope);
      const v = variable('index');
      abstractIndices.push(v);
      indexType = instantiate(expected, v);
      motiveType = instantiate(binder, v);
    }
    const major = this.whnf(motiveType);
    requireTerm(major.tag === 'pi', 'Motive must accept the scrutinee');
    this.#expect(major.domain, app(head, ...params, ...abstractIndices), 'Motive scrutinee', scope);
    const level = this.#sort(major.body);
    requireTerm(family.elimination === 'any' || level === 0, `${family.name} can only eliminate into Prop`);

    const seen = new Set();
    // Lean replaces a variable discriminant by the arm's pattern, so a later
    // match on that variable splits a constructor term, whose fields Lean's
    // structural recursion does not see as smaller.
    const known = smaller.get(scrutinee);
    const root = known ? (known.consumed ? undefined : known.root) :
      scrutinee.tag === 'var' ? recursion?.parameters.get(scrutinee) : undefined;
    for (const { ctor, fields, body } of arms) {
      const entry = family.constructors.get(ctor);
      requireTerm(entry && !seen.has(ctor), `Unexpected or duplicate constructor arm: ${ctor}`);
      seen.add(ctor);
      requireTerm(fields.length === entry.fields, `Wrong number of fields for ${ctor}`);
      let type = params.reduce((t, p) => this.#apply(t, p, 'Constructor parameter'), entry.type);
      let branchScope = scope;
      const branchSmaller = new Map(smaller);
      for (const d of [...indices, scrutinee]) if (d.tag === 'var') branchSmaller.set(d, { ...smaller.get(d), consumed: true });
      for (const field of fields) {
        const binder = this.#whnfPi(type, `Field of ${ctor}`);
        branchScope = bind(branchScope, field, binder.domain);
        let result = this.whnf(binder.domain), arity = 0;
        while (result.tag === 'pi') {
          arity++;
          result = this.whnf(result.body);
        }
        const [fieldHead, fieldArgs] = spine(result);
        if (root !== undefined && fieldHead.tag === 'const' && fieldHead.name === family.name &&
          fieldArgs.length === family.arity && params.every((p, i) => this.convertible(p, fieldArgs[i], branchScope))) {
          branchSmaller.set(field, { root, arity });
        }
        type = instantiate(binder, field);
      }
      const [result, ctorArgs] = spine(this.whnf(type));
      requireTerm(result.tag === 'const' && result.name === family.name && ctorArgs.length === family.arity &&
        params.every((p, i) => this.convertible(p, ctorArgs[i], branchScope)), `Invalid constructor result for ${ctor}`);
      const ctorTerm = app(constant(ctor), ...params, ...fields);
      let expected = app(motive, ...ctorArgs.slice(family.parameters), ctorTerm);
      // As Lean generalizes them, the arm sees index variables replaced.
      const values = this.refine(indices, params, ctorArgs.slice(family.parameters));
      let armBody = body;
      // As Lean generalizes the hypotheses that depend on a variable scrutinee,
      // they see the constructor in its place. The goal does so only when the
      // motive abstracts the scrutinee.
      /** @type {Map<Var, Term>} */
      const scrutineeValues = scrutinee.tag === 'var' && [...scope.values()].some((t) => occurs(scrutinee, t)) &&
        this.generalizesScrutinee(scrutinee, motive, params, indices) ? new Map([[scrutinee, ctorTerm]]) : new Map();
      if (values.size || scrutineeValues.size) {
        const all = new Map([...values, ...scrutineeValues]);
        /** @type {Map<Var, Term>} */
        const refined = new Map();
        for (const [v, t] of branchScope) if (!values.has(v)) refined.set(v, substitute(t, all));
        branchScope = refined;
        armBody = substituteKeepingSelf(body, all, new Set(scrutineeValues.keys()));
        expected = substitute(expected, values);
      }
      this.#expect(this.#infer(armBody, branchScope, recursion, branchSmaller), expected, `Arm ${ctor}`, branchScope);
    }
    // Lean leaves out the arms of constructors that cannot have these indices.
    for (const [ctor, entry] of family.constructors) {
      if (seen.has(ctor)) continue;
      let type = params.reduce((t, p) => this.#apply(t, p, 'Constructor parameter'), entry.type);
      for (let i = 0; i < entry.fields; i++) type = this.#apply(type, variable('field'), `Field of ${ctor}`);
      const ctorIndices = spine(this.whnf(type))[1].slice(family.parameters);
      requireTerm(this.unreachable(actualIndices, ctorIndices), `Missing arm for ${ctor}`);
    }
    return app(motive, ...indices, scrutinee);
  }
}
