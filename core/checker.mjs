import { numeral, shownName } from './notation.mjs';
import { anyTerm, app, arm, constant, instantiate, lam, match, occurs, pi, resolveSelf, spine, substitute, substituteKeepingSelf, variable } from './terms.mjs';

export class CheckError extends Error {
  name = 'CheckError';
}

function requireTerm(ok, message) {
  if (!ok) throw new CheckError(message);
}

function bind(scope, v, type) {
  requireTerm(v.tag === 'var' && !scope.has(v), 'Expected a fresh binder variable');
  return new Map(scope).set(v, type);
}

export class Core {
  #declarations = new Map();

  // Copy checked declarations together to preserve binder and family identities
  // within the copy. The new core starts with an empty numeral cache.
  fork() {
    const core = new Core();
    core.#declarations = structuredClone(this.#declarations);
    return core;
  }

  declaration(name) {
    const entry = this.#declarations.get(name) ?? this.#numeral(name);
    requireTerm(entry, `Unknown constant: ${shownName(name)}`);
    return entry;
  }

  // A numeral `n` is a constant of type Nat that unfolds to `Nat.succ` of
  // the numeral before it, as Lean's kernel identifies `n + 1` with `Nat.succ n`.
  #numerals = new Map();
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

  #insert(entry) {
    requireTerm(!this.#declarations.has(entry.name), `Duplicate constant: ${shownName(entry.name)}`);
    this.#declarations.set(entry.name, entry);
  }

  // Without `declared`, these signatures describe existing Lean inductives
  // and are trusted. A declared inductive is a new Lean declaration: its
  // constructors must return the family at its own parameters, mention it
  // only strictly positively, and take fields that fit its sort. Its
  // elimination then follows Lean's rule unless given.
  addInductive({ name, type, parameters, elimination, constructors, declared = false }) {
    this.#sort(this.infer(type));
    const arity = this.#arity(type);
    requireTerm(Number.isInteger(parameters) && parameters >= 0 && parameters <= arity, `Invalid parameters of ${name}`);
    requireTerm(elimination === undefined || elimination === 'prop' || elimination === 'any', `Invalid elimination of ${name}`);
    const family = { kind: 'inductive', name, type, parameters, arity, elimination: elimination ?? 'any', constructors: new Map(), declared };
    this.#insert(family);
    try {
      for (const { name: ctor, type: signature } of constructors) {
        requireTerm(!declared || ctor !== `${name}.rec`, `${ctor} conflicts with Lean's generated recursor`);
        this.#sort(this.infer(signature));
        const fields = this.#arity(signature) - parameters;
        requireTerm(fields >= 0, `Missing parameters of ${ctor}`);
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
  addStructure({ name, type, parameters, constructor, fields }) {
    this.addInductive({ name, type, parameters, constructors: [constructor], declared: true });
    const family = this.declaration(name);
    const ctor = family.constructors.get(constructor.name);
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
        const binders = [];
        let t = ctor.type;
        for (let i = 0; i < parameters; i++) {
          const binder = this.whnf(t);
          const v = variable(binder.v.hint);
          binders.push([v, binder.domain]);
          t = instantiate(binder, v);
        }
        const params = binders.map(([v]) => v);
        const fieldType = (i, value) => {
          let s = t;
          for (let j = 0; j < i; j++) s = instantiate(this.whnf(s), app(constant(projections[j]), ...params, value));
          return this.whnf(s).domain;
        };
        return { binders, struct: app(constant(name), ...params), fieldType };
      };
      projections.forEach((projection, i) => {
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
  #checkConstructor(family, { name, type }) {
    const mentions = (t) => anyTerm(t, (x) => x.tag === 'const' && x.name === family.name);
    let scope = new Map();
    let expected = family.type;
    let signature = type;
    const params = [];
    for (let i = 0; i < family.parameters; i++) {
      const [want, have] = [this.whnf(expected), this.whnf(signature)];
      this.#expect(have.domain, want.domain, `Parameter ${i + 1} of ${shownName(name)}`, scope);
      const v = variable(have.v.hint);
      scope = bind(scope, v, have.domain);
      params.push(v);
      expected = instantiate(want, v);
      signature = instantiate(have, v);
    }
    const sort = this.#resultSort(expected, scope);
    const ownIndices = (args) => args.slice(0, family.parameters).every((a, i) => a === params[i]) &&
      !args.slice(family.parameters).some(mentions);
    // The family at its own parameters, possibly under binders that do not mention it.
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
  addAxiom({ name, type }) {
    this.#sort(this.infer(type));
    this.#insert({ kind: 'axiom', name, type });
  }

  addDefinition({ name, type, body }) {
    requireTerm(!this.#declarations.has(name), `Duplicate constant: ${shownName(name)}`);
    this.#insert(this.#checkDefinition({ name, type, body }, false));
  }

  // Drafts use typed placeholders in the body only and never enter the core's
  // declaration table.
  checkDraft({ name, type, body }) {
    requireTerm(!this.#declarations.has(name), `Duplicate constant: ${shownName(name)}`);
    return this.#checkDefinition({ name, type, body }, true);
  }

  #checkDefinition({ name, type, body }, draft) {
    const theorem = this.#sort(this.infer(type)) === 0;
    const parameters = new Map();
    for (let t = body; t.tag === 'lam'; t = t.body) parameters.set(t.v, parameters.size);
    const recursion = { type, parameters, candidates: undefined, draft };
    this.#expect(this.#infer(body, new Map(), recursion, new Map()), type, `Body of ${name}`);
    const decreasing = recursion.candidates && this.#decreasingParameter(type, recursion.candidates);
    const value = decreasing === undefined ? body : resolveSelf(body, name);
    return { kind: 'definition', name, type, body, value, theorem, decreasing };
  }

  #decreasingParameter(type, candidates) {
    // Lean chooses a structural argument from the original signature, before
    // any Match refines its indices. A smaller field alone is not enough.
    for (let i = 0; i <= candidates.at(-1); i++) {
      const binder = this.whnf(type);
      if (candidates.includes(i)) {
        const [head, args] = spine(this.whnf(binder.domain));
        const family = head.tag === 'const' && this.declaration(head.name);
        if (family?.kind === 'inductive') {
          const indices = args.slice(family.parameters);
          if (indices.every(t => t.tag === 'var') && new Set(indices).size === indices.length) return i;
        }
      }
      type = binder.body;
    }
    throw new CheckError('Self needs a decreasing inductive parameter with distinct variable indices');
  }

  infer(term, scope = new Map()) {
    return this.#infer(term, scope, undefined, new Map());
  }

  check(term, type) {
    this.#sort(this.infer(type));
    this.#expect(this.infer(term), type, 'Term');
  }

  // Weak-head reduction leaves arguments and binders alone until demanded.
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
  #structureEta(a, b, scope) {
    const ctor = this.#asConstructor(a);
    const projections = ctor?.entry.family.projections;
    if (!projections || this.#asConstructor(b)) return false;
    const params = ctor.args.slice(0, ctor.entry.family.parameters);
    if (!projections.length) {
      try { return this.convertible(this.infer(b, scope), app(constant(ctor.entry.family.name), ...params), scope); }
      catch (e) { if (e instanceof CheckError) return false; throw e; }
    }
    return projections.every((p, i) => this.convertible(ctor.args[params.length + i], app(constant(p), ...params, b), scope));
  }

  // Lean identifies f with fun x => f x.
  #eta(a, b, scope) {
    if (a.tag !== 'lam' || b.tag === 'lam') return false;
    const v = variable(a.v.hint);
    return this.convertible(instantiate(a, v), app(b, v), new Map(scope).set(v, a.domain));
  }

  // Any two proofs of the same proposition are definitionally equal.
  #irrelevant(a, b, scope) {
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
    const pb = pa && proposition(b);
    return pb !== undefined && this.convertible(pa, pb, scope);
  }

  #structural(a, b, scope) {
    if (a.tag !== b.tag) return false;
    const eq = (x, y, s = scope) => this.convertible(x, y, s);
    const eqList = (xs, ys) => xs.length === ys.length && xs.every((x, i) => eq(x, ys[i]));
    switch (a.tag) {
      case 'sort': return a.level === b.level;
      case 'var': return false;
      case 'const': return a.name === b.name;
      case 'pi':
      case 'lam': {
        const v = variable();
        return eq(a.domain, b.domain) && eq(instantiate(a, v), instantiate(b, v), new Map(scope).set(v, a.domain));
      }
      case 'app': return eq(a.fn, b.fn) && eqList(a.args, b.args);
      case 'self': return eqList(a.args, b.args);
      case 'match': return eq(a.scrutinee, b.scrutinee) && eqList(a.indices, b.indices) && eq(a.motive, b.motive) &&
        a.arms.length === b.arms.length && a.arms.every(({ ctor, fields, body }) => {
          const other = b.arms.find((arm) => arm.ctor === ctor);
          if (!other || fields.length !== other.fields.length) return false;
          const vs = fields.map(() => variable());
          const rename = (xs, t) => substitute(t, new Map(xs.map((v, i) => [v, vs[i]])));
          return eq(rename(fields, body), rename(other.fields, other.body));
        });
      default: return false;
    }
  }

  // The sort at the end of a Π telescope.
  #resultSort(type, scope = new Map()) {
    let t = this.whnf(type);
    while (t.tag === 'pi') {
      const v = variable(t.v.hint);
      scope = bind(scope, v, t.domain);
      t = this.whnf(instantiate(t, v));
    }
    return this.#sort(t);
  }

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
  unreachable(actual, ctorIndices) {
    const solved = new Map();
    const resolve = (t) => {
      t = this.whnf(t);
      while (t.tag === 'var' && solved.has(t)) t = this.whnf(solved.get(t));
      return t;
    };
    const inside = (v, t) => {
      t = resolve(t);
      const c = this.#asConstructor(t);
      return c ? c.args.some((a) => resolve(a) === v || inside(v, a)) : false;
    };
    const queue = actual.map((a, i) => [a, ctorIndices[i]]);
    while (queue.length) {
      const [a, b] = queue.pop();
      const [x, y] = [resolve(a), resolve(b)];
      if (x === y) continue;
      if (x.tag === 'var' || y.tag === 'var') {
        const [v, t] = x.tag === 'var' ? [x, y] : [y, x];
        if (!inside(v, t)) solved.set(v, t);
        else return true;
        continue;
      }
      const [cx, cy] = [this.#asConstructor(x), this.#asConstructor(y)];
      if (!cx || !cy) continue;
      if (cx.entry !== cy.entry) return true;
      queue.push(...cx.args.map((arg, i) => [arg, cy.args[i]]));
    }
    return false;
  }

  // What an arm of a match replaces, as Lean's match does by solving the
  // constructor's indices against the scrutinee's: a variable index absent from
  // the family's parameters and the other indices is replaced by the
  // constructor's index, and where both sides are applications of the same
  // constructor (`Nat.succ b` against `Nat.succ a`) their arguments are solved
  // in turn. Returns the variables the arm replaces, and by what.
  refine(actual, params, ctorIndices) {
    const solved = new Map();
    const resolve = (t) => {
      t = this.whnf(t);
      while (t.tag === 'var' && solved.has(t)) t = this.whnf(solved.get(t));
      return t;
    };
    const queue = actual.map((a, j) => [a, ctorIndices[j], j]);
    while (queue.length) {
      const [a, b, top] = queue.shift();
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
      queue.push(...cx.args.map((arg, i) => [arg, cy.args[i], undefined]));
    }
    const values = new Map();
    for (const v of solved.keys()) {
      let t = solved.get(v);
      for (let i = 0; i < solved.size; i++) t = substitute(t, solved);
      values.set(v, t);
    }
    return values;
  }

  // Whether the arms of a match on this variable see it replaced by the
  // constructor: a hypothesis depends on it, and neither the motive, the
  // family's parameters nor the indices mention it.
  generalizesScrutinee(scrutinee, motive, params, indices) {
    return scrutinee.tag === 'var' && !occurs(scrutinee, motive) &&
      !params.some((p) => occurs(scrutinee, p)) && !indices.some((i) => occurs(scrutinee, i));
  }

  #asConstructor(term) {
    const [head, args] = spine(term);
    const entry = head.tag === 'const' && this.declaration(head.name);
    return entry?.kind === 'constructor' && args.length === entry.family.parameters + entry.fields
      ? { entry, args } : undefined;
  }

  #sort(type) {
    const t = this.whnf(type);
    requireTerm(t.tag === 'sort', 'Expected a type (a term of sort Prop, Type, or Type 1)');
    return t.level;
  }

  #expect(actual, expected, description, scope) {
    requireTerm(this.convertible(actual, expected, scope), `${description}: type mismatch`);
  }

  #apply(type, arg, description) {
    const binder = this.whnf(type);
    requireTerm(binder.tag === 'pi', `${description}: expected a function type`);
    return instantiate(binder, arg);
  }

  #infer(term, scope, recursion, smaller) {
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

  #inferMatch(term, scope, recursion, smaller) {
    const { scrutinee, indices, motive, arms } = term;
    const infer = (t) => this.#infer(t, scope, recursion, smaller);
    const [head, args] = spine(this.whnf(infer(scrutinee)));
    const family = head.tag === 'const' && this.declaration(head.name);
    requireTerm(family?.kind === 'inductive' && args.length === family.arity, 'Match needs an inductive scrutinee');
    const params = args.slice(0, family.parameters);
    const actualIndices = args.slice(family.parameters);
    requireTerm(indices.length === actualIndices.length && indices.every((i, j) => {
      infer(i);
      return this.convertible(i, actualIndices[j], scope);
    }), 'Match indices do not agree with the scrutinee type');

    let indexType = params.reduce((t, p) => this.#apply(t, p, 'Inductive parameter'), family.type);
    let motiveType = infer(motive);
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
    const root = known ? (known.consumed ? undefined : known.root) : recursion?.parameters.get(scrutinee);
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
        const binder = this.whnf(type);
        branchScope = bind(branchScope, field, binder.domain);
        let result = this.whnf(binder.domain), arity = 0;
        while (result.tag === 'pi') {
          arity++;
          result = this.whnf(result.body);
        }
        const [fieldHead, fieldArgs] = spine(result);
        if (root !== undefined && fieldHead.tag === 'const' && fieldHead.name === head.name &&
          fieldArgs.length === family.arity && params.every((p, i) => this.convertible(p, fieldArgs[i], branchScope))) {
          branchSmaller.set(field, { root, arity });
        }
        type = instantiate(binder, field);
      }
      const [result, ctorArgs] = spine(this.whnf(type));
      requireTerm(result.tag === 'const' && result.name === head.name && ctorArgs.length === family.arity &&
        params.every((p, i) => this.convertible(p, ctorArgs[i], branchScope)), `Invalid constructor result for ${ctor}`);
      const ctorTerm = app(constant(ctor), ...params, ...fields);
      let expected = app(motive, ...ctorArgs.slice(family.parameters), ctorTerm);
      // As Lean generalizes them, the arm sees index variables replaced.
      const values = this.refine(indices, params, ctorArgs.slice(family.parameters));
      let armBody = body;
      // As Lean generalizes the hypotheses that depend on a variable scrutinee,
      // they see the constructor in its place. The goal does so only when the
      // motive abstracts the scrutinee.
      const scrutineeValues = [...scope.values()].some((t) => occurs(scrutinee, t)) && this.generalizesScrutinee(scrutinee, motive, params, indices) ? new Map([[scrutinee, ctorTerm]]) : new Map();
      if (values.size || scrutineeValues.size) {
        const all = new Map([...values, ...scrutineeValues]);
        branchScope = new Map([...branchScope].filter(([v]) => !values.has(v)).map(([v, t]) => [v, substitute(t, all)]));
        armBody = substituteKeepingSelf(body, all, new Set(scrutineeValues.keys()));
        expected = substitute(expected, values);
      }
      this.#expect(this.#infer(armBody, branchScope, recursion, branchSmaller), expected, `Arm ${ctor}`, branchScope);
    }
    // Lean leaves out the arms of constructors that cannot have these indices.
    for (const [ctor, entry] of family.constructors) {
      if (seen.has(ctor)) continue;
      let type = params.reduce((t, p) => this.#apply(t, p, 'Constructor parameter'), entry.type);
      for (let i = 0; i < entry.fields; i++) {
        const binder = this.whnf(type);
        type = instantiate(binder, variable('field'));
      }
      const ctorIndices = spine(this.whnf(type))[1].slice(family.parameters);
      requireTerm(this.unreachable(actualIndices, ctorIndices), `Missing arm for ${ctor}`);
    }
    return app(motive, ...indices, scrutinee);
  }
}
