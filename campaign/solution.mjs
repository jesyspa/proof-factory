// Parses the Lean subset that reference solutions use, so a test can check
// that a solution stays within what a floor can express and what its level allows.

import { numeral } from '../core/notation.ts';

/**
 * The parsed Lean subset.
 * @typedef {{ named?: string, value: Ast }} Argument
 * @typedef {{ ctor: string, fields: string[], body: Ast }} MatchArm
 * @typedef {{ tag: 'hole' }
 *   | { tag: 'ident', name: string }
 *   | { tag: 'app', fn: Ast, args: Argument[] }
 *   | { tag: 'binop', op: string, left: Ast, right: Ast }
 *   | { tag: 'not', arg: Ast }
 *   | { tag: 'forall' | 'exists', binders: { name: string, type?: Ast }[], body: Ast }
 *   | { tag: 'fun', binders: string[], types: (Ast | undefined)[], body: Ast }
 *   | { tag: 'match', scrutinee: Ast, arms: MatchArm[] }
 *   | { tag: 'let', name: string, value: Ast, body: Ast }
 *   | { tag: 'nomatch', scrutinee: Ast }} Ast
 * A statement's binders, each with its type, and the type after the colon.
 * @typedef {{ parameters: string[], binders: { name: string, type: Ast }[], type: Ast }} Statement
 */

const symbols = ['=>', ':=', '(', ')', '|', ',', ':', '→', '∧', '∨', '×', '⊕', '¬', '↔', '=', '∀', '∃', '+', '*', '≤', '<', ';'];
const keywords = new Set(['fun', 'let', 'match', 'with', 'nomatch']);

/** @returns {{ tokens: string[], columns: number[] }} */
function tokenize(source) {
  const tokens = [], columns = [];
  let i = 0;
  while (i < source.length) {
    if (/\s/.test(source[i])) { i++; continue; }
    columns.push([...source.slice(source.lastIndexOf('\n', i) + 1, i)].length);
    const symbol = symbols.find((s) => source.startsWith(s, i));
    if (symbol) { tokens.push(symbol); i += symbol.length; continue; }
    const word = /^([\p{L}_][\p{L}\p{N}_'.₀-₉]*|[0-9]+)/u.exec(source.slice(i));
    if (!word) throw new Error(`Unexpected character ${JSON.stringify(source[i])} in ${JSON.stringify(source)}`);
    tokens.push(word[0]);
    i += word[0].length;
  }
  return { tokens, columns };
}

const operators = {
  '↔': { name: '↔', prec: 20 },
  '→': { name: '→', prec: 25, right: true },
  '∨': { name: '∨', prec: 30, right: true },
  '∧': { name: '∧', prec: 35, right: true },
  '⊕': { name: '⊕', prec: 30, right: true },
  '×': { name: '×', prec: 35, right: true },
  '=': { name: '=', prec: 50 },
  '≤': { name: '≤', prec: 50 },
  '<': { name: '<', prec: 50 },
  '+': { name: '+', prec: 65 },
  '*': { name: '*', prec: 70 },
};
// Arithmetic is notation for these constants, which machines on a floor show
// as the operator (core/notation.ts::blockLabel).
const arithmetic = { '+': 'Nat.add', '*': 'Nat.mul', '≤': 'Nat.le', '<': 'Nat.lt' };

const isName = (t) => t !== undefined && !keywords.has(t) && (/^[\p{L}_]/u.test(t) || numeral(t));

class Parser {
  constructor(source) {
    this.source = source;
    ({ tokens: this.tokens, columns: this.columns } = tokenize(source));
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
  // Binders with their types: `(p q : Prop)` gives two names sharing one type.
  binderGroup() {
    this.expect('(');
    const names = [];
    while (this.peek() !== ':') names.push(this.name());
    this.expect(':');
    const type = this.term();
    this.expect(')');
    return names.map((name) => ({ name, type }));
  }
  binders(end) {
    const binders = [];
    while (this.peek() !== end) {
      if (this.peek() === '(') binders.push(...this.binderGroup());
      else binders.push({ name: this.name() });
    }
    this.expect(end);
    return binders;
  }

  // Lean's precedences: ↔ 20, → 25, ∨ and ⊕ 30, ∧ and × 35, ¬ 40, =, ≤ and < 50,
  // + 65, * 70. Binders extend as far right as they can, and so
  // does a match whose arms are on one line.
  term(min = 0) {
    let left = this.leading();
    for (;;) {
      const op = operators[this.peek()];
      if (!op || op.prec < min) return left;
      this.next();
      const right = this.term(op.right ? op.prec : op.prec + 1);
      left = arithmetic[op.name]
        ? { tag: 'app', fn: { tag: 'ident', name: arithmetic[op.name] }, args: [{ value: left }, { value: right }] }
        : { tag: 'binop', op: op.name, left, right };
    }
  }
  leading() {
    switch (this.peek()) {
      case 'fun': {
        this.next();
        const binders = this.binders('=>');
        return { tag: 'fun', binders: binders.map((b) => b.name), types: binders.map((b) => b.type), body: this.term() };
      }
      case '∀': case '∃': {
        const quantifier = this.next() === '∀' ? 'forall' : 'exists';
        return { tag: quantifier, binders: this.binders(','), body: this.term() };
      }
      case '(': {
        // `(α β : Type) → B` is the dependent arrow, as `∀ (α β : Type), B`.
        let k = 1;
        while (isName(this.peek(k))) k++;
        if (k === 1 || this.peek(k) !== ':') return this.application();
        const binders = [];
        while (this.peek() === '(') binders.push(...this.binderGroup());
        this.expect('→');
        return { tag: 'forall', binders, body: this.term(25) };
      }
      case '¬':
        this.next();
        return { tag: 'not', arg: this.term(40) };
      case 'match': {
        this.next();
        const scrutinee = this.term();
        this.expect('with');
        const arms = [];
        // As in Lean, an arm left of the first one belongs to an outer match.
        const column = this.columns[this.i];
        while (this.peek() === '|' && this.columns[this.i] >= column) {
          this.next();
          const ctor = this.name();
          const fields = [];
          while (this.peek() !== '=>') fields.push(this.name());
          this.expect('=>');
          arms.push({ ctor, fields, body: this.term() });
        }
        return { tag: 'match', scrutinee, arms };
      }
      case 'let': {
        this.next();
        const name = this.name();
        this.expect(':=');
        const value = this.term();
        this.expect(';');
        return { tag: 'let', name, value, body: this.term() };
      }
      case 'nomatch':
        this.next();
        return { tag: 'nomatch', scrutinee: this.term() };
      default: return this.application();
    }
  }
  application() {
    const fn = this.atom();
    const args = [];
    while (this.peek() === '(' || isName(this.peek())) args.push(this.argument());
    return args.length ? { tag: 'app', fn, args } : fn;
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

// `(p q : Prop) (hp : p) : p ∧ q` gives the parameter names p, q and hp,
// each binder with its type, and the type after the colon.
/** @param {string} source @returns {Statement} */
export function parseStatement(source) {
  const p = new Parser(source);
  const binders = [];
  while (p.peek() === '(') binders.push(...p.binderGroup());
  p.expect(':');
  if (p.i === p.tokens.length) throw new Error(`Missing type in ${JSON.stringify(source)}`);
  const type = p.term();
  p.done();
  return { parameters: binders.map((b) => b.name), binders, type };
}

/** @param {string} source @returns {Ast} */
export function parseSolution(source) {
  const p = new Parser(source);
  const term = p.term();
  p.done();
  return term;
}

// The floor's docks are the statement's explicit parameters. Returns the
// floor body and the dock names.
export function floorOf(statement, solution) {
  return { docks: [...parseStatement(statement).parameters], body: parseSolution(solution) };
}

const connectives = { '∧': 'And', '∨': 'Or', '↔': 'Iff', '×': 'Prod', '⊕': 'Sum', '=': 'Eq' };

// Notation for a type, written out as the blocks that make it, as
// elaborate.mjs reads it.
function desugar(term) {
  const apply = (name, ...values) => ({ tag: 'app', fn: { tag: 'ident', name }, args: values.map((value) => ({ value })) });
  switch (term.tag) {
    case 'not': return apply('Not', term.arg);
    case 'exists': return term.binders.reduceRight((body, { name, type }) =>
      apply('Exists', { tag: 'fun', binders: [name], types: [type], body }), term.body);
    default: return term.op === '→'
      ? { tag: 'forall', binders: [{ name: '_', type: term.left }], body: term.right }
      : apply(connectives[term.op], term.left, term.right);
  }
}

// Lists the editor features a floor body needs and the constants it uses.
// `arity(name)` gives a constant's explicit argument count, or undefined if
// no such constant exists; `self` is the level's own name and dock count.
// `zones` lists the enabled implementations and their container/callback order.
export function requirements(body, docks, { arity, self, zones = {}, supplied }) {
  let starter = supplied && JSON.stringify(supplied);
  const needs = { constants: new Set(), match: false, self: false, blueprint: false, build: false, lambda: false, pi: false, numerals: false, map: false, bind: false };
  const errors = [];
  const walk = (term, scope) => {
    if (starter && JSON.stringify(term) === starter) { starter = undefined; return; }
    switch (term.tag) {
      case 'hole': return;
      case 'ident': return head(term, [], scope);
      case 'app': {
        const args = term.args.filter((a) => !a.named);
        if (term.fn.tag === 'ident' && !scope.has(term.fn.name) && term.fn.name !== self?.name &&
            args.length === arity(term.fn.name) && args.slice(0, -2).every(({ value }) => value.tag === 'hole') &&
            term.args.every(({ named, value }) => !named || value.tag === 'hole')) {
          for (const [kind, ops] of Object.entries(zones)) {
            const op = ops.find(({ name }) => name === term.fn.name);
            if (!op) continue;
            const fn = args.at(op.first ? -1 : -2)?.value;
            if (fn?.tag !== 'fun' || fn.types[0]) continue;
            needs[kind] = true;
            walk(args.at(op.first ? -2 : -1).value, scope);
            const [binder, ...binders] = fn.binders;
            const inner = binders.length ? { ...fn, binders, types: fn.types.slice(1) } : fn.body;
            return walk(inner, new Set([...scope, binder]));
          }
        }
        for (const { value } of term.args) walk(value, scope);
        // A fun applied to arguments is a λ zone used in place; any binders
        // left over make it a function, and extra arguments are a Build.
        if (term.fn.tag === 'fun') {
          needs.lambda = true;
          if (args.length < term.fn.binders.length) needs.blueprint = true;
          if (args.length > term.fn.binders.length) needs.build = true;
          return walk(term.fn.body, new Set([...scope, ...term.fn.binders]));
        }
        return head(term.fn, args, scope);
      }
      case 'fun':
        // A function on a wire is a blueprint: of one machine whose inputs
        // the binders fill directly, or else of a λ zone.
        needs.blueprint = true;
        if (!machineBlueprint(term, scope)) needs.lambda = true;
        return walk(term.body, new Set([...scope, ...term.binders]));
      case 'forall': {
        needs.pi = true;
        const inner = new Set(scope);
        for (const { name, type } of term.binders) {
          if (type) walk(type, inner);
          inner.add(name);
        }
        return walk(term.body, inner);
      }
      case 'match':
        needs.match = true;
        walk(term.scrutinee, scope);
        for (const arm of term.arms) {
          if (arity(arm.ctor) === undefined) errors.push(`Unknown constructor ${arm.ctor}`);
          walk(arm.body, new Set([...scope, ...arm.fields]));
        }
        return;
      case 'let':
        walk(term.value, scope);
        return walk(term.body, new Set([...scope, term.name]));
      case 'nomatch':
        needs.match = true;
        return walk(term.scrutinee, scope);
      case 'not': case 'exists': case 'binop': return walk(desugar(term), scope);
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
    if (numeral(fn.name)) {
      needs.numerals = true;
      expected = 0;
    } else if (fn.name === self?.name) {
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
  // `fun xs => c a…` where c is a constant or Self and each binder is one of
  // its explicit arguments, used nowhere else.
  const machineBlueprint = (fn, scope) => {
    const { body, binders } = fn;
    if (body.tag !== 'app' || body.fn.tag !== 'ident' || scope.has(body.fn.name) || binders.includes(body.fn.name)) return false;
    const args = body.args.filter((a) => !a.named).map((a) => a.value);
    const direct = args.filter((a) => a.tag === 'ident' && binders.includes(a.name)).map((a) => a.name);
    const uses = (t) => (t.tag === 'ident' ? [t.name] : Object.values(t).flat().filter((v) => v && typeof v === 'object').flatMap(uses));
    const all = args.flatMap(uses);
    return binders.every((b) => direct.filter((n) => n === b).length === 1 && all.filter((n) => n === b).length === 1);
  };
  walk(body, new Set(docks));
  return { needs, errors };
}
