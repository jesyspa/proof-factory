// Parses the Lean subset that reference solutions use, so a test can check
// that a solution stays within what a floor can express and what its level allows.

const symbols = ['=>', ':=', '(', ')', '|', ',', ':', '→', '∧', '∨', '¬', '↔', '=', '∀', '∃'];
const keywords = new Set(['fun', 'match', 'with', 'nomatch']);

export function tokenize(source) {
  const tokens = [];
  let i = 0;
  while (i < source.length) {
    if (/\s/.test(source[i])) { i++; continue; }
    const symbol = symbols.find((s) => source.startsWith(s, i));
    if (symbol) { tokens.push(symbol); i += symbol.length; continue; }
    const word = /^[\p{L}_][\p{L}\p{N}_'.₀-₉]*/u.exec(source.slice(i));
    if (!word) throw new Error(`Unexpected character ${JSON.stringify(source[i])} in ${JSON.stringify(source)}`);
    tokens.push(word[0]);
    i += word[0].length;
  }
  return tokens;
}

const isName = (t) => t !== undefined && !keywords.has(t) && /^[\p{L}_]/u.test(t);

class Parser {
  constructor(source) {
    this.source = source;
    this.tokens = tokenize(source);
    this.i = 0;
  }
  peek(offset = 0) { return this.tokens[this.i + offset]; }
  next() { return this.tokens[this.i++]; }
  expect(token) {
    const t = this.next();
    if (t !== token) throw new Error(`Expected ${token}, got ${t ?? 'end'} in ${JSON.stringify(this.source)}`);
  }
  name() {
    const t = this.next();
    if (!isName(t)) throw new Error(`Expected a name, got ${t ?? 'end'} in ${JSON.stringify(this.source)}`);
    return t;
  }
  done() {
    if (this.i !== this.tokens.length) throw new Error(`Unexpected ${this.peek()} in ${JSON.stringify(this.source)}`);
  }
  // Types are left to Lean; the parser only finds where they end.
  skipType() {
    let depth = 0;
    while (this.i < this.tokens.length) {
      const t = this.peek();
      if (depth === 0 && t === ')') return;
      if (t === '(') depth++;
      if (t === ')') depth--;
      this.i++;
    }
  }
  binderGroup() {
    this.expect('(');
    const names = [];
    while (this.peek() !== ':') names.push(this.name());
    this.expect(':');
    this.skipType();
    this.expect(')');
    return names;
  }

  term() {
    switch (this.peek()) {
      case 'fun': {
        this.next();
        const binders = [];
        while (this.peek() !== '=>') {
          if (this.peek() === '(') binders.push(...this.binderGroup());
          else binders.push(this.name());
        }
        this.expect('=>');
        return { tag: 'fun', binders, body: this.term() };
      }
      case 'match': {
        this.next();
        const scrutinee = this.term();
        this.expect('with');
        const arms = [];
        while (this.peek() === '|') {
          this.next();
          const ctor = this.name();
          const fields = [];
          while (this.peek() !== '=>') fields.push(this.name());
          this.expect('=>');
          arms.push({ ctor, fields, body: this.term() });
        }
        return { tag: 'match', scrutinee, arms };
      }
      case 'nomatch':
        this.next();
        return { tag: 'nomatch', scrutinee: this.term() };
      default: {
        const fn = this.atom();
        const args = [];
        while (this.peek() === '(' || isName(this.peek())) args.push(this.argument());
        return args.length ? { tag: 'app', fn, args } : fn;
      }
    }
  }
  argument() {
    if (this.peek() === '(' && isName(this.peek(1)) && this.peek(2) === ':=') {
      this.next();
      const name = this.name();
      this.expect(':=');
      const value = this.term();
      this.expect(')');
      return { named: name, value };
    }
    return { value: this.atom() };
  }
  atom() {
    const t = this.peek();
    if (t === '(') {
      this.next();
      const inner = this.term();
      this.expect(')');
      return inner;
    }
    const name = this.name();
    return name === '_' ? { tag: 'hole' } : { tag: 'ident', name };
  }
}

// `(p q : Prop) (hp : p) : p ∧ q` gives the parameter names p, q and hp.
export function parseStatement(source) {
  const p = new Parser(source);
  const parameters = [];
  while (p.peek() === '(') parameters.push(...p.binderGroup());
  p.expect(':');
  if (p.i === p.tokens.length) throw new Error(`Missing type in ${JSON.stringify(source)}`);
  return { parameters };
}

export function parseSolution(source) {
  const p = new Parser(source);
  const term = p.term();
  p.done();
  return term;
}

// The floor's docks are the statement's parameters and the binders of the
// solution's leading λ. Returns the floor body and the dock names.
export function floorOf(statement, solution) {
  const docks = [...parseStatement(statement).parameters];
  let body = parseSolution(solution);
  while (body.tag === 'fun') {
    docks.push(...body.binders);
    body = body.body;
  }
  return { docks, body };
}

// Lists the editor features a floor body needs and the constants it uses.
// `arity(name)` gives a constant's explicit argument count, or undefined if
// no such constant exists; `self` is the level's own name and dock count.
export function requirements(body, docks, { arity, self }) {
  const needs = { constants: new Set(), match: false, self: false, blueprint: false, build: false, lambda: false };
  const errors = [];
  const walk = (term, scope) => {
    switch (term.tag) {
      case 'hole': return;
      case 'ident': return head(term, [], scope);
      case 'app': {
        for (const { value } of term.args) walk(value, scope);
        return head(term.fn, term.args.filter((a) => !a.named), scope);
      }
      case 'fun':
        needs.lambda = true;
        return walk(term.body, new Set([...scope, ...term.binders]));
      case 'match':
        needs.match = true;
        walk(term.scrutinee, scope);
        for (const arm of term.arms) {
          if (arity(arm.ctor) === undefined) errors.push(`Unknown constructor ${arm.ctor}`);
          walk(arm.body, new Set([...scope, ...arm.fields]));
        }
        return;
      case 'nomatch':
        needs.match = true;
        return walk(term.scrutinee, scope);
      default: throw new Error(`Unknown term ${term.tag}`);
    }
  };
  // Constants and Self are machines with one socket per explicit argument. A
  // floor cannot leave one unapplied, and applying its result is a Build.
  const head = (fn, args, scope) => {
    if (fn.tag !== 'ident' || scope.has(fn.name)) {
      if (fn.tag !== 'ident') walk(fn, scope);
      if (args.length) needs.build = true;
      return;
    }
    let expected;
    if (fn.name === self?.name) {
      needs.self = true;
      expected = self.arity;
    } else {
      expected = arity(fn.name);
      if (expected === undefined) return errors.push(`Unknown name ${fn.name}`);
      needs.constants.add(fn.name);
    }
    if (args.length < expected) errors.push(`${fn.name} needs ${expected} arguments, got ${args.length}`);
    if (args.length > expected) needs.build = true;
  };
  walk(body, new Set(docks));
  return { needs, errors };
}
