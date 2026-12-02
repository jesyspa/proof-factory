// Converts drawn floors into core terms, labels every socket with its expected
// type, puts every value on a level by what depends on it, and attributes type
// errors to the wire or socket at fault. Nothing here draws.
import { declareTypes } from '../campaign/elaborate.mjs';
import { inferable as ruleInferable } from '../campaign/no-infer.mjs';
import { resultGraph } from '../campaign/result-graph.mjs';
import { printTacticDefinition, printTacticDraft } from '../core/lean-tactics.mjs';
import { implicitInfo, printCandidate, printDefinition, printDraft, printInductive } from '../core/lean.mjs';
import { arrow, atom, call, floorConstant, inferBinder, logicNotation, numeral, shownName } from '../core/notation.mjs';
import { leanCore } from '../core/prelude.mjs';
import { anyTerm, app, constant, instantiate, lam, match, occurs, pi, self, spine, variable } from '../core/terms.mjs';
import { FAIL, STUCK, Unifier, alphaEqual } from '../core/unify.mjs';
import { canvasFloorName } from './campaign-text.mjs';
import { CONTAINER_ZONES, containerArgs, isContainerZone } from './container-zones.mjs';
import { abstracted, addWire, isZone, outletScope, rootOf, socketScope, typedDocks, withinScope, zonesBetween } from './model.mjs';

// Read literal sums without unfolding definitions or expanding numerals into
// successor chains. An operand with a symbolic value keeps the sum intact.
function literalSum(t) {
  if (t.tag === 'const') {
    if (t.name === 'Nat.zero') return 0n;
    if (numeral(t.name)) return BigInt(t.name);
  } else if (t.tag === 'app' && t.fn.name === 'Nat.add' && t.args.length === 2) {
    const a = literalSum(t.args[0]);
    if (a === undefined) return;
    const b = literalSum(t.args[1]);
    if (b !== undefined) return a + b;
  }
}

// Beta-normalizes for display; definitions stay folded.
export function normalize(t, fuel = { n: 2000 }) {
  if (--fuel.n < 0) return t;
  const go = (x) => normalize(x, fuel);
  switch (t.tag) {
    case 'app': {
      let fn = go(t.fn);
      let args = t.args.map(go);
      while (fn.tag === 'lam' && args.length && fuel.n > 0) {
        fn = go(instantiate(fn, args[0]));
        args = args.slice(1);
      }
      return app(fn, ...args);
    }
    case 'pi': case 'lam': return { ...t, domain: go(t.domain), body: go(t.body) };
    case 'self': return { ...t, args: t.args.map(go) };
    default: return t;
  }
}

// `projection(name)` gives a structure projection's family and field index,
// to show its applications in dot notation as Lean prints them.
// A sort hole, a hole known to stand for some sort, shows as `type`.
function pretty(term, { holes, isSortHole, selfName, sortOf, projection, hiddenPrefix, onVariable }) {
  const wrap = ([s, p], min) => (p < min ? `(${s})` : s);
  const bind = (scope, v, type) => new Map(scope).set(v, type);
  function pp(t, scope) {
    const show = (x, min = 0) => wrap(pp(x, scope), min);
    const quantifier = (symbol, v, domain, body) => {
      const annotation = inferBinder(v, body, (x) => !holes.has(x)) ? '' : ` : ${show(domain)}`;
      return [`${symbol} ${v.hint}${annotation}, ${pp(body, bind(scope, v, domain))[0]}`, 0];
    };
    switch (t.tag) {
      case 'var':
        if (!scope.has(t) && !holes.has(t) && t.hint !== 'unused') onVariable?.(t);
        return [holes.has(t) ? (isSortHole(t) ? 'type' : '?') : t.hint === 'unused' ? '_' : t.hint, atom];
      case 'sort': return [['Prop', 'Type'][t.level] ?? `Type ${t.level - 1}`, t.level < 2 ? atom : call];
      case 'const': return [t.name === 'Nat.zero' ? '0' : shownName(t.name), atom];
      case 'pi': {
        const dependent = occurs(t.v, t.body);
        if (t.body.tag === 'const' && t.body.name === 'False') return logicNotation({ tag: 'const', name: 'Not' }, [t.domain], show);
        if (dependent && sortOf(t, scope) === 0) return quantifier('∀', t.v, t.domain, t.body);
        const body = wrap(pp(t.body, bind(scope, t.v, t.domain)), arrow);
        const domain = dependent ? `(${t.v.hint} : ${show(t.domain)})` : show(t.domain, arrow + 1);
        return [`${domain} → ${body}`, arrow];
      }
      case 'lam': return [`fun ${t.v.hint} => ${pp(t.body, bind(scope, t.v, t.domain))[0]}`, 0];
      case 'match': return [`match ${show(t.scrutinee)} …`, 0];
      case 'self': return [[selfName, ...t.args.map((a) => show(a, atom))].join(' '), t.args.length ? call : atom];
      case 'app': {
        const [head, args] = spine(t);
        if (head.tag === 'const' && head.name === 'Exists' && args.length === 2) {
          const [domain, pred] = args;
          if (pred.tag === 'lam') return quantifier('∃', pred.v, domain, pred.body);
          let name = 'x';
          for (let i = 1; anyTerm(term, (a) => a.hint === name) || [...scope.keys()].some((v) => v.hint === name); i++) name = `x${i}`;
          const v = variable(name);
          return quantifier('∃', v, domain, app(pred, v));
        }
        const field = head.tag === 'const' && projection(head.name);
        if (field && args.length > field.family.parameters) {
          const [value, ...rest] = args.slice(field.family.parameters);
          const name = field.family.projections[field.index].slice(field.family.name.length + 1);
          return [[`${show(value, atom)}.${name}`, ...rest.map((a) => show(a, atom))].join(' '), rest.length ? call : atom];
        }
        const notation = logicNotation(head, args, show);
        if (notation) return notation;
        const visible = head.tag === 'const' ? args.slice(hiddenPrefix(head.name)) : args;
        return visible.length ? [[show(head, call), ...visible.map((a) => show(a, atom))].join(' '), call] : pp(head, scope);
      }
      default: return [`<${t.tag}>`, atom];
    }
  }
  return pp(normalize(term), new Map())[0];
}

// Whether two analysis records, sockets or outlets, carry the same type.
export const sameType = (a, b) => !!a.typeTerm && !!b.typeTerm && alphaEqual(a.typeTerm, b.typeTerm);

// Whether an input `out` can feed the unwired socket `rec`: it has the
// socket's type, or its kind while the socket's type is unknown.
export function canFeed(out, rec) {
  return rec.label && rec.label !== '?' ? sameType(out, rec) : out.kind === rec.kind;
}

const emptyResult = (name) => ({
  name, sockets: {}, outlets: {}, deps: {}, automation: {}, roles: {}, matches: {}, levels: {}, maxLevel: 1,
  nodeErrors: {}, nodeAdvice: new Set(), wireErrors: {}, scrutineeErrorWires: new Set(), wireKinds: {}, wireLevels: {}, refinedTypes: {}, errors: [], missing: [], applications: {},
});

// What a problem calls a block: its constant's name, or what it is.
function blockName(node, port) {
  if (node.kind === 'floor') return port === 'result' ? 'The output' : 'The statement';
  if (node.kind === 'arm') return `The ${node.ctor} arm`;
  return node.name ?? { self: 'Self', built: 'Build', match: 'Match', lambda: 'λ zone', pi: 'Π zone', sort: 'Sort', arrow: '→', ...CONTAINER_ZONES }[node.kind] ?? node.kind;
}

function socketName(core, floor, node, port) {
  const [kind, id] = port.split(':');
  if (kind === 'arg') {
    if (node.kind === 'arrow') return id === '0' ? 'domain socket' : 'codomain socket';
    const name = node.kind === 'self' && rootOf(floor)?.docks[Number(id)]?.name;
    if (name) return `input \`${name}\``;
    const skip = node.kind === 'const' ? implicitInfo(core, callee(core, node.name))?.skip ?? 0 : 0;
    return Number(id) < skip ? `implicit input ${Number(id) + 1}` : `input ${Number(id) - skip + 1}`;
  }
  if (kind === 'type' || kind === 'gap') {
    const dock = node.docks.find((d) => d.id === id);
    const name = dock?.name || `input ${node.docks.indexOf(dock) + 1}`;
    return kind === 'type' ? `type socket for ${name}` : isContainerZone(node) ? 'container socket' : `value socket for ${name}`;
  }
  if (kind === 'index') return `index socket ${Number(id) + 1}`;
  return { fn: 'function socket', scrutinee: 'top socket', motive: 'motive socket',
    result: 'result socket', resultType: 'result type socket' }[port] ?? port;
}

function zoneName(zone) {
  if (!zone || zone.kind === 'floor') return 'the machine';
  if (zone.kind === 'arm') return `the ${zone.ctor} arm`;
  const inputs = zone.docks?.map((d) => d.name).filter(Boolean).join(', ');
  return `the ${blockName(zone)}${inputs ? ` (${inputs})` : ''}`;
}

function scopeError(floor, nodes, wire, from, source, destination) {
  const target = zoneName(nodes.get(destination));
  const dock = wire.from.port.startsWith('dock:');
  const name = dock ? from.docks.find((d) => `dock:${d.id}` === wire.from.port)?.name ?? 'This input' : blockName(from, wire.from.port);
  // Only suggest moving an ordinary block if its other wires can stay in scope.
  const movable = !dock && !from.locked && !isZone(from) && from.kind !== 'match' && !nodes.get(destination)?.locked &&
    floor.wires.every((other) => {
      if (other.to.node === from.id) {
        const upstream = nodes.get(other.from.node);
        return upstream && withinScope(nodes, destination, outletScope(upstream, other.from.port));
      }
      if (other.from.node === from.id) {
        const downstream = nodes.get(other.to.node);
        return downstream && withinScope(nodes, socketScope(downstream, other.to.port), destination);
      }
      return true;
    });
  const origin = zoneName(nodes.get(source));
  return movable ? `Move ${name} from ${origin} to ${target}.`
    : `${name} in ${origin} is not visible in ${target}.`;
}

class Abort extends Error {}

class ScrutineeError extends Error {
  constructor(node, message) {
    super(message ?? 'Wire a proof or value into the Match\'s top socket: its type decides the arms');
    this.node = node;
    this.unwired = message === undefined;
  }
}

// A name on a block means the machine of that name when there is one; the
// prelude's constant of the same name is then out of reach, not in conflict.
// Inputs each exported floor's own block exposes: its docks. The Π's in its
// result type are applied through a Build, as the importer does.
const machineDocks = new WeakMap();

function callee(core, name) {
  const machine = floorConstant(name);
  try { core.declaration(machine); return machine; } catch { return name; }
}

// The wires whose values disagreed with what was inferred, per analysis.
const conflicts = new WeakMap();

// Inference is optional: a wire the player drew decides its input when the
// inferred value only differs in a way that conversion erases, as in
// `erase 0` and `erase 1`. Where taking the wire early removes conflicts, so
// it does; a real mismatch keeps its message.
function analyzeFloor(core, floor) {
  const first = analyzeFloorWith(core, floor, new Set());
  const count = (r) => Object.keys(r.wireErrors).length + Object.keys(r.nodeErrors).length + r.errors.length;
  const early = new Set();
  let best = first, latest = first;
  for (let round = 0; round < 4; round++) {
    const before = early.size;
    for (const id of conflicts.get(latest)) early.add(id);
    if (early.size === before) break;
    latest = analyzeFloorWith(core, floor, early);
    if (count(latest) < count(best)) best = latest;
  }
  return best;
}

function analyzeFloorWith(core, floor, early) {
  const nodes = new Map(floor.nodes.map((n) => [n.id, n]));
  const result = emptyResult(floor.name);
  const vars = new Map();
  const varTypes = new Map();
  const U = new Unifier(core, (v) => varTypes.get(v));
  const hole = () => U.hole();
  const hasHole = U.hasHole;
  const zonk = (t) => U.zonk(t);
  const determined = (t) => !hasHole(t);
  const displayed = (t) => normalize(zonk(t));
  // Whether two types are the same with every open hole read as one unknown,
  // as the board shows each of them as `?`.
  const unknown = variable('?');
  const sameShape = (a, b) => {
    const open = (t) => {
      const z = zonk(t);
      const holes = new Map();
      anyTerm(z, (x) => { if (U.holes.has(x) && hasHole(x)) holes.set(x, unknown); return false; });
      return normalize(holes.size ? U.substitute(z, holes, false) : z);
    };
    return alphaEqual(open(a), open(b));
  };
  // A socket that takes any sort has a sort hole as its type: a hole that
  // solving may fill with a sort only, and that shows as `type` and ranks as
  // a type while open.
  const sortHole = () => U.sortHole();
  const isSortHole = U.isSortHole;
  const openSortHole = (t) => anyTerm(zonk(t), isSortHole);
  // Holes other than sort holes, which leave a type unsettled.
  const unsettled = (t) => anyTerm(zonk(t), (x) => U.holes.has(x) && !isSortHole(x) && hasHole(x));
  const projection = (name) => {
    try { return core.declaration(name).projection; } catch { return undefined; }
  };
  const show = (t, explicit = false, onVariable) => pretty(zonk(t), {
    holes: U.holes, isSortHole, selfName: floor.name, sortOf, projection, onVariable,
    hiddenPrefix: (name) => explicit ? 0 : implicitInfo(core, name)?.skip ?? 0,
  });
  // Keep differences in implicit arguments visible when they explain a fault.
  const compare = (a, b) => {
    const labels = [show(a), show(b)];
    return labels[0] === labels[1] ? [show(a, true), show(b, true)] : labels;
  };
  const binders = new Map();
  const memo = new Map();
  const reads = new Map();
  let computing;
  // Inputs this floor's job teaches (its parsed noInfer rules, which
  // level.mjs copies from the job): the checker leaves them for the player to wire.
  const noInfer = floor.noInfer ?? [];
  const inferable = (node, port) => !port.startsWith('arg:') ||
    ruleInferable(noInfer, node.kind === 'built' ? 'build' : node.kind, node.name, Number(port.slice(4)));
  // Forcible inputs wait for solving before they take their wired value. Where
  // a term is needed sooner, as a Match's scrutinee type is, it takes them early.
  const wiredHoles = new Map();
  const provisional = (t) => {
    // Inference may have solved a wired hole by another hole, as unifying the
    // type of `h : ¬p ∧ ¬q` with And.left's `?a ∧ ?b` does: read the wire's
    // value through that hole too.
    const wired = new Map(wiredHoles);
    for (const [h, value] of wiredHoles) {
      const r = zonk(h);
      if (r !== h && U.isHole(r) && !wired.has(r)) wired.set(r, value);
    }
    for (let i = 0; i < 20; i++) {
      const next = U.substitute(zonk(t), wired, false);
      if (next === t || alphaEqual(next, t)) return next;
      t = next;
    }
    return t;
  };
  const wiresTo = new Map();
  // Inputs, outlets, and type constraints are recorded while the term is
  // built, and labelled once the constraints are solved.
  const entries = [];
  const outlets = [];
  const constraints = [];
  const failures = [];
  const solver = constraintSolver(U, constraints, (c, stuck) => failures.push([c, stuck]));
  // What each Match and arm needs once solving is done, to place it on levels.
  const matchInfo = new Map();
  const armInfo = new Map();
  for (const w of floor.wires) {
    const key = `${w.to.node}/${w.to.port}`;
    if (wiresTo.has(key)) result.wireErrors[w.id] = 'Socket already wired';
    else wiresTo.set(key, w);
  }

  function memoize(key, compute) {
    if (computing) reads.get(computing).add(key);
    if (memo.has(key)) {
      const m = memo.get(key);
      if (m === Abort) throw new Error('Wiring cycle');
      if (m.error) throw m.error;
      return m.value;
    }
    memo.set(key, Abort);
    reads.set(key, new Set());
    const parent = computing;
    computing = key;
    try {
      const value = compute();
      memo.set(key, { value });
      return value;
    } catch (error) {
      memo.set(key, { error });
      throw error;
    } finally {
      computing = parent;
    }
  }

  function readBy(key, seen = new Set()) {
    if (seen.has(key)) return seen;
    seen.add(key);
    for (const child of reads.get(key) ?? []) readBy(child, seen);
    return seen;
  }

  const whnf = (t) => { try { return core.whnf(t); } catch { return t; } };
  const convertible = (a, b) => { try { return core.convertible(a, b, U.scope(a, b)); } catch { return false; } };

  // Rank of a value whose type is t: 0 for data and proofs, 1 for types and families.
  function rank(t) {
    let x = whnf(zonk(t));
    while (x.tag === 'pi') x = whnf(x.body);
    if (isSortHole(x)) return 1;
    if (x.tag === 'sort') return Math.max(1, x.level);
    return 0;
  }

  // Sort level of a type, when it can be read off cheaply.
  function sortOf(t, scope = new Map()) {
    const x = whnf(zonk(t));
    if (x.tag === 'sort') return x.level + 1;
    if (x.tag === 'pi') return sortOf(x.body, new Map(scope).set(x.v, x.domain));
    const [head, args] = spine(x);
    let type;
    if (head.tag === 'const') {
      try { type = core.declaration(head.name).type; } catch { return undefined; }
    } else if (head.tag === 'var') {
      type = scope.get(head) ?? varTypes.get(head);
    }
    if (!type) return undefined;
    for (const a of args) {
      const b = whnf(zonk(type));
      if (b.tag !== 'pi') return undefined;
      type = instantiate(b, a);
    }
    const s = whnf(zonk(type));
    return s.tag === 'sort' ? s.level : undefined;
  }

  // Proofs ride pipes, data rides belts, and types and families are dashed.
  const wireKind = (type) => (rank(type) >= 1 ? 'type' : sortOf(type) === 0 ? 'pipe' : 'belt');

  const exact = (T) => ({ label: T, exact: true });
  // A value whose type is a sort hole is a type.
  const anySort = () => ({ label: sortHole(), sort: true, accepts: (t) => {
    const x = whnf(t);
    return x.tag === 'sort' || isSortHole(x);
  } });
  function piSort(domain, codomain) {
    const [a, b] = [whnf(provisional(domain)), whnf(provisional(codomain))];
    return a.tag === 'sort' && b.tag === 'sort' && a.level > b.level && b.level !== 0 ? a : codomain;
  }
  const anything = () => ({ label: null });

  function socketRecord(nodeId, port, record) {
    (result.sockets[nodeId] ??= {})[port] = record;
  }

  // tier 1 is inference; tier 2 checks a wired value against what was inferred;
  // tier 3 is a hint, tried last, that may fail without blame.
  function constrain(tier, actual, expected, blame) {
    constraints.push({ tier, actual, expected, ...blame });
  }

  // A forcible input is a hole that the checker fills in from the other inputs
  // and from where the block's output goes. A wire into it must agree.
  function input(nodeId, port, spec, { forcible = false } = {}) {
    return memoize(`in:${nodeId}/${port}`, () => {
      const record = {};
      socketRecord(nodeId, port, record);
      const entry = { nodeId, port, spec, record };
      entries.push(entry);
      const w = wiresTo.get(`${nodeId}/${port}`);
      const node = nodes.get(nodeId);
      if (node.kind !== 'lambda' && abstracted(node, port)) {
        // A blueprint caps this socket: it becomes a binder of the socket's type.
        record.capped = true;
        entry.capped = true;
        if (w) result.wireErrors[w.id] = 'The blueprint caps this input';
        if (!spec.label) throw new Error(`Wire the inputs that ${node.name ?? node.kind}'s ${port} depends on before abstracting it`);
        // A socket that takes any sort binds a variable of a sort to infer.
        const type = spec.sort ? hole() : spec.label;
        entry.binderType = type;
        const v = variable(node.blueprint.abstract[port] || 'x');
        varTypes.set(v, type);
        (binders.get(nodeId) ?? binders.set(nodeId, []).get(nodeId)).push({ port, v, type });
        return { term: v, type };
      }
      const missing = () => {
        if (!forcible) record.missing = true;
        return entry.gap = { term: forcible ? entry.hole : hole(), type: spec.label ?? hole() };
      };
      if (forcible) entry.hole = spec.hole ?? hole();
      if (!w) return missing();
      entry.wire = w;
      const from = nodes.get(w.from.node);
      if (!from) { result.wireErrors[w.id] = 'Source block is gone'; return missing(); }
      const source = outletScope(from, w.from.port);
      const destination = socketScope(node, port);
      if (!withinScope(nodes, destination, source)) {
        result.wireErrors[w.id] = scopeError(floor, nodes, w, from, source, destination);
        entry.scopeFault = true;
        return missing();
      }
      let v;
      try {
        v = valueOf(w.from, spec.exact ? spec.label : undefined);
      } catch (error) {
        result.wireErrors[w.id] = `Source has an error: ${error.message}`;
        if (error instanceof ScrutineeError) result.scrutineeErrorWires.add(w.id);
        return missing();
      }
      // Inside an arm, the arm's constructor indices replace the matched
      // index variables in the value and its type, as Lean generalizes them.
      for (const id of zonesBetween(nodes, destination, source) ?? []) {
        const zone = nodes.get(id);
        if (zone?.kind !== 'arm') continue;
        let values;
        try { values = armRefinement(zone); } catch { continue; }
        if (!values.size) continue;
        const before = v.type;
        // Self's argument keeps the variable it decreases.
        const term = node.kind === 'self' && values.has(v.term) && !hasHole(v.term) ? v.term : U.substitute(v.term, values);
        v = { term, type: U.substitute(provisional(v.type), values) };
        (entry.crossings ??= []).push({ arm: id, before, type: v.type });
      }
      entry.value = v;
      if (spec.exact) constrain(1, v.type, spec.label, { wire: w, record });
      if (!forcible) return v;
      wiredHoles.set(entry.hole, v.term);
      if (early.has(w.id) && !hasHole(v.term)) U.replace(entry.hole, v.term);
      constrain(2, entry.hole, v.term, { wire: w, record, agree: entry.hole, nodeId });
      return { term: entry.hole, type: spec.label };
    });
  }

  function dockVar(dock) {
    if (!vars.has(dock.id)) vars.set(dock.id, variable(dock.name || 'x'));
    return vars.get(dock.id);
  }

  function dockType(zone, dock) {
    return memoize(`dock:${zone.id}/${dock.id}`, () => {
      let type;
      const port = `type:${dock.id}`;
      if (typedDocks(zone, dock.id) || (zone.kind === 'lambda' && wiresTo.has(`${zone.id}/${port}`))) {
        // As in Lean, a parameter's type may be left to inference.
        type = input(zone.id, port, anySort(), { forcible: !wiresTo.has(`${zone.id}/${port}`) }).term;
      } else if (isContainerZone(zone)) {
        type = containerHeader(zone).item;
      } else if (zone.kind === 'lambda') {
        type = input(zone.id, `gap:${dock.id}`, anything()).type;
      } else {
        const fields = armFields(zone);
        const i = zone.docks.indexOf(dock);
        if (i >= fields.types.length) throw new Error(`${zone.ctor} has no field ${dock.name}`);
        type = fields.types[i];
      }
      varTypes.set(dockVar(dock), type);
      return type;
    });
  }

  function valueOf({ node: id, port }, expected) {
    return memoize(`out:${id}/${port}`, () => {
      const node = nodes.get(id);
      if (!node) throw new Error('Missing block');
      let value;
      if (port.startsWith('dock:')) {
        const dock = node.docks?.find((d) => d.id === port.slice(5));
        if (!dock) throw new Error('Missing input');
        value = { term: dockVar(dock), type: dockType(node, dock) };
      } else if (port === 'out') {
        value = nodeValue(node, expected);
      } else {
        throw new Error(`Unknown outlet ${port}`);
      }
      outlets.push({ id, port, value });
      return value;
    });
  }

  // Which earlier sockets each socket's type mentions, and which the output's
  // type mentions, read off the signature once solving has filled it in.
  const signatures = [];
  const trailingCaps = new Set();
  function socketDeps(node, type, ports) {
    type = zonk(type);
    const deps = {};
    const seen = [];
    for (const port of ports) {
      const b = whnf(type);
      if (b.tag !== 'pi') break;
      const on = seen.filter(([v]) => occurs(v, b.domain)).map(([, p]) => p);
      if (on.length) deps[port] = on;
      seen.push([b.v, port]);
      type = b.body;
    }
    const out = seen.filter(([v]) => occurs(v, type)).map(([, p]) => p);
    if (out.length) deps.out = out;
    if (Object.keys(deps).length) result.deps[node.id] = deps;
  }

  // A λ with open binders learns their types from the other inputs, so its
  // body is built after them: a Build inside needs its function's type.
  const opensBinders = (node, port) => {
    const w = wiresTo.get(`${node.id}/${port}`);
    const from = w && nodes.get(w.from.node);
    return from?.kind === 'lambda' && from.docks.some((d) => abstracted(from, `gap:${d.id}`));
  };

  function applySockets(node, type, ports, readType = (t) => whnf(zonk(t))) {
    signatures.push([node, type, ports]);
    const args = [];
    const later = [];
    for (const [i, port] of ports.entries()) {
      const b = readType(type);
      if (b.tag !== 'pi') break;
      let v;
      if (opensBinders(node, port) && ports.slice(i + 1).some((p) => wiresTo.has(`${node.id}/${p}`))) {
        v = { term: hole() };
        later.push({ port, v, domain: b.domain });
      } else v = input(node.id, port, exact(b.domain), { forcible: inferable(node, port) });
      args.push(v.term);
      if (ports.slice(i).every((p) => abstracted(node, p))) trailingCaps.add(v.term);
      // Holes created before a trailing cap stay assignable across a Build.
      // A pending substitution, however, can introduce the capped variable.
      type = U.instantiate(b, v.term, trailingCaps.has(b.v) ? 'existing' : undefined);
    }
    if (later.length) {
      solver.infer();
      for (const { port, v, domain } of later) {
        U.unify(v.term, input(node.id, port, exact(domain), { forcible: inferable(node, port) }).term);
      }
    }
    return { args, type };
  }
  const argPorts = (n) => Array.from({ length: n }, (_, i) => `arg:${i}`);

  function floorType() {
    return memoize('floorType', () => {
      const root = rootOf(floor);
      const resultType = input(root.id, 'resultType', anySort()).term;
      return root.docks.reduceRight((body, d) => pi(dockVar(d), dockType(root, d), body), resultType);
    });
  }

  function nodeValue(node, expected) {
    const value = innerValue(node, expected);
    if (!node.blueprint || node.kind === 'lambda') return value;
    const bs = binders.get(node.id) ?? [];
    return {
      term: bs.reduceRight((t, b) => lam(b.v, b.type, t), value.term),
      type: bs.reduceRight((t, b) => pi(b.v, b.type, t), value.type),
    };
  }

  function arity(type, readType = whnf) {
    let n = 0;
    for (let t = readType(type); t.tag === 'pi'; t = readType(t.body)) n++;
    return n;
  }

  function containerHeader(zone, expected) {
    return memoize(`container:${zone.id}`, () => {
      const ops = floor.zones?.[zone.kind];
      if (!ops?.length) throw new Error(`${CONTAINER_ZONES[zone.kind]} is not enabled on this machine`);
      const port = `gap:${zone.docks[0].id}`;
      const spec = anything();
      const arg = input(zone.id, port, spec);
      solver.infer();
      const [inHead, inArgs] = spine(whnf(provisional(arg.type)));
      const [outHead, outArgs] = expected ? spine(whnf(provisional(expected))) : [null, []];
      const family = (head, args) => head?.tag === 'const' && args.length === 1 && ops.find((op) => op.family === head.name);
      const fromContext = family(outHead, outArgs);
      const op = family(inHead, inArgs) || fromContext || (ops.length === 1 ? ops[0] : undefined);
      const item = hole(), delivered = op && op === fromContext ? outArgs[0] : hole();
      const record = result.sockets[zone.id][port];
      const wire = wiresTo.get(`${zone.id}/${port}`);
      if (!op) {
        if (wire && !U.isHole(inHead)) {
          result.wireErrors[wire.id] ??= `Expected ${ops.map(({ family }) => `${family} ?`).join(' or ')}, got ${show(arg.type)}`;
        }
        return { arg, item, delivered };
      }
      const F = (t) => app(constant(op.family), t);
      spec.label = F(item);
      if (wire && !result.wireErrors[wire.id]) constrain(1, arg.type, spec.label, { wire, record });
      // Make the element available before inspecting a Match or Build inside.
      solver.infer();
      return { op, arg, item, delivered, output: F(delivered) };
    });
  }

  function innerValue(node, expected) {
    switch (node.kind) {
      case 'const': {
        const name = callee(core, node.name);
        const { type } = core.declaration(name);
        const r = applySockets(node, type, argPorts(Math.min(arity(type), machineDocks.get(core)?.get(name) ?? Infinity)));
        // Inputs Lean takes implicitly; Blueprint leaves them to the checker.
        for (let i = 0; i < (implicitInfo(core, name)?.skip ?? 0); i++) {
          const record = result.sockets[node.id]?.[`arg:${i}`];
          if (record) record.implicit = true;
        }
        return { term: app(constant(name), ...r.args), type: r.type };
      }
      case 'sort': return { term: { tag: 'sort', level: node.sort }, type: { tag: 'sort', level: node.sort + 1 } };
      case 'arrow': {
        // The function type of two types: a Π whose binder nothing uses.
        const domain = input(node.id, 'arg:0', anySort());
        const codomain = input(node.id, 'arg:1', anySort());
        return { term: pi(variable('unused'), domain.term, codomain.term), type: piSort(domain.type, codomain.type) };
      }
      case 'self': {
        result.usesSelf = true;
        const root = rootOf(floor);
        const r = applySockets(node, floorType(), argPorts(root.docks.length));
        return { term: self(...r.args), type: r.type };
      }
      case 'built': {
        // Build takes its type from the function wired into it.
        const spec = { label: null, accepts: (t) => whnf(t).tag === 'pi' };
        const f = input(node.id, 'fn', spec);
        spec.label = f.type;
        // The function's type may wait on implicit inputs (And.left h) and on
        // the wired types those are inferred from, as a Match's scrutinee may.
        solver.infer();
        // Read provisional wires only to expose a Π that inference cannot
        // yet see. In a known Π, keep its holes shared with the source.
        const readType = (t) => {
          const known = whnf(zonk(t));
          return known.tag === 'pi' ? known : whnf(provisional(t));
        };
        if (readType(f.type).tag !== 'pi' && f.term.tag === 'match') {
          // With no function type supplied by the destination, a complete
          // non-indexed Match can still return the same function type in every arm.
          const source = wiresTo.get(`${node.id}/fn`)?.from.node;
          const arms = floor.nodes.filter((a) => a.kind === 'arm' && a.match === source && !armUnreachable(a));
          if (!f.term.indices.length && arms.length) {
            const types = arms.map((a) => zonk(armBody(a).type));
            const [type] = types;
            if (whnf(type).tag === 'pi' && types.every((t, j) => determined(t) &&
              !armFields(arms[j]).fields.some((v) => occurs(v, t)) && convertible(t, type))) {
              U.unify(f.type, type);
            }
          }
        }
        const total = arity(f.type, readType);
        if (!total || U.isHole(f.term)) return { term: f.term, type: hole() };
        const count = Number.isInteger(node.applyCount) ? Math.max(1, Math.min(node.applyCount, total)) : total;
        const r = applySockets(node, f.type, argPorts(count), readType);
        result.applications[node.id] = { count, total };
        let term = f.term;
        const args = [...r.args];
        // Inline capped Self arguments so the recursion check sees the actual
        // decreasing argument at the call, not the temporary binder.
        let body = term;
        while (body.tag === 'lam') body = body.body;
        if (body.tag === 'self') {
          while (term.tag === 'lam' && args.length) term = U.instantiate(term, args.shift());
        }
        return { term: app(term, ...args), type: r.type };
      }
      case 'match': return matchValue(node);
      case 'map': case 'bind': {
        const { op, arg, item, delivered, output } = containerHeader(node, expected);
        const dock = node.docks[0];
        const type = dockType(node, dock);
        const body = input(node.id, 'result', exact(node.kind === 'map' ? delivered : output ?? hole()));
        if (!op) return { term: hole(), type: hole() };
        const fn = lam(dockVar(dock), type, body.term);
        return { term: app(constant(callee(core, op.name)), item, delivered, ...containerArgs(op.first, arg.term, fn)), type: output };
      }
      case 'lambda': {
        // Abstracted docks become binders; the others take their gap's value.
        // Read expected domains before building the body: Build and Match
        // need the types of their inputs in order to create sockets and arms.
        let remaining = expected && provisional(expected);
        const applied = new Map();
        const docks = node.docks.map((d) => {
          const open = abstracted(node, `gap:${d.id}`);
          const annotated = wiresTo.has(`${node.id}/type:${d.id}`);
          const gap = annotated && !open ? exact(U.substitute(dockType(node, d), applied)) : anything();
          const arg = open ? null : input(node.id, `gap:${d.id}`, gap);
          if (open) {
            socketRecord(node.id, `gap:${d.id}`, { label: '', capped: true });
            const w = wiresTo.get(`${node.id}/gap:${d.id}`);
            if (w) result.wireErrors[w.id] = 'The blueprint caps this input';
          }
          const v = dockVar(d), type = dockType(node, d);
          if (arg) applied.set(v, arg.term);
          if (open && remaining) {
            const b = whnf(remaining);
            if (b.tag === 'pi') {
              if (U.isHole(type) && determined(b.domain)) U.replace(type, b.domain);
              remaining = U.instantiate(b, v);
            } else remaining = undefined;
          }
          return { v, type, arg };
        });
        const body = input(node.id, 'result', anything());
        // Applied docks are substituted out of the body's type, so the type the
        // λ must have only hints at the body's: a Match inside learns its motive.
        if (remaining && docks.some((d) => d.arg)) constrain(3, body.type, remaining, {});
        // Apply consecutive gaps together: a later binder's annotation is
        // checked after the preceding arguments instantiate its parameters.
        let term = body.term;
        let args = [];
        for (let i = docks.length - 1; i >= 0; i--) {
          const d = docks[i];
          if (!d.arg) {
            term = app(term, ...args);
            args = [];
          } else args.unshift(d.arg.term);
          term = lam(d.v, d.type, term);
        }
        term = app(term, ...args);
        const type = docks.reduceRight((t, d) => (d.arg ? t : pi(d.v, d.type, t)), body.type);
        return { term, type: U.substitute(type, applied) };
      }
      case 'pi': {
        const docks = node.docks.map((d) => ({ v: dockVar(d), type: dockType(node, d) }));
        const body = input(node.id, 'result', anySort());
        const type = node.docks.reduceRight((t, d) => piSort(input(node.id, `type:${d.id}`, anySort()).type, t), body.type);
        return { term: docks.reduceRight((t, d) => pi(d.v, d.type, t), body.term), type };
      }
      default: throw new Error(`No value for ${node.kind}`);
    }
  }

  // The scrutinee's type picks the inductive family, and with it the arms.
  function matchHeader(m) {
    return memoize(`header:${m.id}`, () => {
      const spec = { label: null };
      const scrutinee = input(m.id, 'scrutinee', spec);
      spec.label = scrutinee.type;
      const scrutineeType = provisional(scrutinee.type);
      const [head, actual] = spine(whnf(scrutineeType));
      let family;
      try { family = head.tag === 'const' ? core.declaration(head.name) : undefined; } catch { /* not a constant */ }
      if (family?.kind !== 'inductive' || actual.length !== family.arity) {
        const wire = wiresTo.get(`${m.id}/scrutinee`);
        if (!wire) throw new ScrutineeError(m.id);
        const type = show(scrutineeType);
        let reason;
        if (head.tag === 'sort') {
          reason = `“${show(provisional(scrutinee.term))}” is ${head.level === 0 ? 'a proposition, not a proof' : 'a type, not a value of that type'}`;
        } else if (head.tag === 'pi') {
          reason = `“${type}” is a function type, with no constructors to split on`;
        } else if (U.isHole(head)) {
          reason = 'the scrutinee’s type is not known yet';
        } else {
          reason = `“${type}” is not a known inductive type, so Match cannot determine its constructors`;
        }
        const message = `Match has no arms: ${reason}.`;
        if (!result.wireErrors[wire.id]) {
          result.wireErrors[wire.id] = message;
          result.scrutineeErrorWires.add(wire.id);
        }
        throw new ScrutineeError(m.id, message);
      }
      const P = family.parameters;
      result.matches[m.id] = {
        family: family.name,
        ctors: [...family.constructors.values()].map((ctor) => {
          const fields = [];
          let t = ctor.type;
          for (let i = 0; i < P + ctor.fields; i++) {
            const b = whnf(t);
            if (i >= P) fields.push(b.v.hint);
            t = b.body;
          }
          return { name: ctor.name, fields };
        }),
      };
      return { family, scrutinee, params: actual.slice(0, P), actualIndices: actual.slice(P) };
    });
  }

  function motiveOf(m) {
    return memoize(`motive:${m.id}`, () => {
      const { family, params, actualIndices, scrutinee } = matchHeader(m);
      let indexType = params.reduce((t, p) => instantiate(whnf(t), p), family.type);
      const indices = [];
      const ivars = [];
      const itypes = [];
      for (let j = 0; j < actualIndices.length; j++) {
        const b = whnf(indexType);
        // The scrutinee's type determines every index.
        const v = input(m.id, `index:${j}`, exact(b.domain), { forcible: true });
        constrain(1, v.term, actualIndices[j], { record: result.sockets[m.id][`index:${j}`] });
        indices.push(v.term);
        const iv = variable(b.v.hint === 'unused' ? 'i' : b.v.hint);
        ivars.push(iv);
        itypes.push(b.domain);
        varTypes.set(iv, b.domain);
        indexType = instantiate(b, iv);
      }
      const major = app(constant(family.name), ...params, ...ivars);
      const x = variable('x');
      varTypes.set(x, major);
      const label = ivars.reduceRight((t, v, j) => pi(v, itypes[j], t), pi(x, major, sortHole()));
      const accepts = (type) => {
        if ([...params, ...actualIndices].some(hasHole) || hasHole(type)) return undefined;
        let t = whnf(type);
        for (let j = 0; j < ivars.length; j++) {
          if (t.tag !== 'pi' || !convertible(t.domain, zonk(itypes[j]))) return false;
          t = whnf(instantiate(t, ivars[j]));
        }
        if (t.tag !== 'pi' || !convertible(t.domain, zonk(major))) return false;
        const s = whnf(instantiate(t, x));
        return s.tag === 'sort' && (family.elimination === 'any' || s.level === 0);
      };
      // An unwired motive is solved by abstracting the indices and the
      // scrutinee out of the type the match must have.
      const forcible = !wiresTo.has(`${m.id}/motive`) && !abstracted(m, 'motive');
      const spec = { label, accepts };
      if (forcible) {
        spec.hole = U.motiveHole([...ivars.map((v, j) => ({ v, type: itypes[j] })), { v: x, type: major }],
          [...indices, scrutinee.term]);
      }
      const motive = input(m.id, 'motive', spec, { forcible });
      matchInfo.set(m.id, { motive: motive.term, scrutinee: scrutinee.type,
        discriminants: [...indices.map((_, j) => `index:${j}`), 'scrutinee'] });
      return { indices, motive: motive.term };
    });
  }

  function armFields(armNode) {
    return memoize(`fields:${armNode.id}`, () => {
      const m = nodes.get(armNode.match);
      const { family, params } = matchHeader(m);
      const entry = core.declaration(armNode.ctor);
      if (entry.family !== family) throw new Error(`${armNode.ctor} is not a constructor of ${family.name}`);
      let type = params.reduce((t, p) => instantiate(whnf(t), p), entry.type);
      const types = [];
      const fields = [];
      for (let i = 0; i < entry.fields; i++) {
        const b = whnf(type);
        const dock = armNode.docks[i];
        if (!dock) throw new Error(`${armNode.ctor} needs ${entry.fields} inputs`);
        const v = dockVar(dock);
        types.push(b.domain);
        fields.push(v);
        varTypes.set(v, b.domain);
        type = instantiate(b, v);
      }
      const [, ctorArgs] = spine(whnf(type));
      return { types, fields, indices: ctorArgs.slice(family.parameters), ctorTerm: app(constant(entry.name), ...params, ...fields) };
    });
  }

  // The index variables an arm replaces, and by what (terms.mjs::refinement).
  function armRefinement(armNode) {
    return memoize(`refine:${armNode.id}`, () => {
      const m = nodes.get(armNode.match);
      const { params, actualIndices, scrutinee } = matchHeader(m);
      // The discriminants are the wired indices, as the export prints them.
      const { indices } = motiveOf(m);
      const known = actualIndices.map((a, j) => {
        const wired = provisional(indices[j]);
        return hasHole(wired) ? provisional(a) : wired;
      });
      const values = core.refine(known, params.map(provisional), armFields(armNode).indices);
      // A variable scrutinee on which a hypothesis depends is replaced by the
      // arm's constructor too, as the core checks the arm (Core.generalizesScrutinee).
      const f = armFields(armNode);
      const motive = provisional(motiveOf(m).motive);
      const dependent = [...varTypes].some(([v, t]) => v !== scrutinee.term && occurs(scrutinee.term, provisional(t)));
      if (dependent && core.generalizesScrutinee(scrutinee.term, hasHole(motive) ? constant('_') : motive,
        params.map(provisional), actualIndices.map(provisional))) {
        values.set(scrutinee.term, f.ctorTerm);
      }
      return values;
    });
  }

  // Lean leaves out the arm of a constructor that cannot have the matched
  // indices; the arm then delivers nothing and is not part of the term.
  function armUnreachable(armNode) {
    return ctorUnreachable(nodes.get(armNode.match), armNode.ctor);
  }

  function ctorUnreachable(m, ctor) {
    return memoize(`unreachable:${m.id}/${ctor}`, () => {
      const { family, params, actualIndices } = matchHeader(m);
      const entry = core.declaration(ctor);
      if (!actualIndices.length || entry.family !== family) return false;
      let type = params.reduce((t, p) => instantiate(whnf(t), p), entry.type);
      for (let i = 0; i < entry.fields; i++) {
        const b = whnf(type);
        type = instantiate(b, variable('field'));
      }
      const indices = spine(whnf(type))[1].slice(family.parameters);
      return core.unreachable(actualIndices.map((t) => provisional(t)), indices);
    });
  }

  function armBody(armNode) {
    const m = nodes.get(armNode.match);
    const { motive } = motiveOf(m);
    const f = armFields(armNode);
    // As Lean's match solves the indices, the arm's goal sees them replaced.
    let refined = new Map();
    try { refined = armRefinement(armNode); } catch { /* the arm's constructor does not fit */ }
    const expected = U.substitute(app(motive, ...f.indices, f.ctorTerm), refined);
    armInfo.set(armNode.id, { ...f, expected });
    return input(armNode.id, 'result', exact(expected));
  }

  function matchValue(m) {
    const { family, scrutinee } = matchHeader(m);
    const { indices, motive } = motiveOf(m);
    const arms = floor.nodes.filter((n) => n.kind === 'arm' && n.match === m.id);
    const ctors = [...family.constructors.keys()];
    for (const ctor of ctors) {
      if (!arms.some((a) => a.ctor === ctor) && !ctorUnreachable(m, ctor)) throw new Error(`Missing arm for ${ctor}`);
    }
    const built = arms.filter((a) => !armUnreachable(a)).map((a) => ({ ctor: a.ctor, fields: armFields(a).fields, body: armBody(a).term }));
    return { term: match(scrutinee.term, indices, motive, built), type: app(motive, ...indices, scrutinee.term) };
  }

  function floorValue(root) {
    const type = floorType();
    // Settle implicit types in the statement before using it to read the body.
    // Wired values still wait until inference has also seen the body.
    solver.infer();
    const resultType = input(root.id, 'resultType', anySort()).term;
    const body = input(root.id, 'result', exact(resultType)).term;
    return { type, body: root.docks.reduceRight((t, d) => lam(dockVar(d), dockType(root, d), t), body) };
  }

  function role(node) {
    if (node.kind === 'const') {
      try {
        return { constructor: 'ctor', inductive: 'type' }[core.declaration(callee(core, node.name)).kind] ?? 'const';
      } catch { return 'const'; }
    }
    return { built: 'build', self: 'self', sort: 'type', arrow: 'type' }[node.kind];
  }

  function reportNodeError(node, error) {
    const scrutinee = error instanceof ScrutineeError;
    const id = scrutinee ? error.node : node;
    if (!result.nodeErrors[id]) {
      result.nodeErrors[id] = error.message;
      if (scrutinee && error.unwired) result.nodeAdvice.add(id);
    }
  }

  const root = rootOf(floor);
  let definition;
  if (!root) {
    result.errors.push('The machine zone is missing');
  } else {
    try { definition = memoize('floorValue', () => floorValue(root)); } catch (error) { reportNodeError(root.id, error); }
  }
  // Label every socket, including those of blocks nothing reads yet.
  for (const node of floor.nodes) {
    if (!isZone(node) && node.kind !== 'match') result.roles[node.id] = role(node);
    try {
      if (isZone(node)) for (const d of node.docks ?? []) valueOf({ node: node.id, port: `dock:${d.id}` });
      if (node.kind === 'arm') { if (!armUnreachable(node)) armBody(node); }
      else if (node.kind !== 'floor') valueOf({ node: node.id, port: 'out' });
    } catch (error) {
      reportNodeError(node.id, error);
    }
  }

  // Failures are described once solving is done, with everything it found.
  solver.finish(dataflowRank(floor));
  conflicts.set(result, new Set(failures.filter(([c]) => c.agree && c.wire).map(([c]) => c.wire.id)));
  for (const [c, stuck] of failures) {
    const [expected, actual] = c.agree ? compare(c.agree, c.expected) : compare(c.expected, c.actual);
    const message = c.agree
      ? `Inferred ${expected}, but the wire carries ${actual}`
      : `Expected ${expected}, got ${actual}${stuck ? ' (could not be unified)' : ''}`;
    if (c.wire) result.wireErrors[c.wire.id] ??= message;
    c.record.error ??= message;
  }

  // Keep all gaps for checker and export decisions, even those omitted from Problems.
  const gaps = [];
  // Retain a binder's name if a floor formula refers to it.
  const namedInFormulas = new Set();
  const showFormula = (t) => show(t, false, (v) => namedInFormulas.add(v));
  for (const { nodeId, port, spec, record, hole: h, wire, value, capped, gap, scopeFault, crossings, binderType } of entries) {
    const node = nodes.get(nodeId);
    // A socket that takes anything still shows the type solving found for it.
    const type = spec.label ? zonk(spec.label) : gap && !hasHole(zonk(gap.type)) ? zonk(gap.type) : null;
    // An unrestricted socket takes its label from the wire once connected.
    const labelType = value && (!type || openSortHole(type)) ? value.type : type;
    record.label = labelType ? showFormula(labelType) : '';
    // Raised-input hints compare this term, implicit arguments included.
    if (labelType) record.typeTerm = displayed(labelType);
    // An arm's result type applies the motive to the constructor term, whose
    // holes the motive may drop.
    const settled = type && node.kind === 'arm' && port === 'result' ? normalize(type) : type;
    record.kind = settled && !unsettled(settled) ? wireKind(settled) : 'belt';
    if (value && (record.kind === 'type' || port === 'motive')) record.valueLabel = show(value.term);
    if (capped && (!type || !determined(binderType ? zonk(binderType) : type))) {
      result.nodeErrors[nodeId] ??= `Wire the inputs that ${node.name ?? node.kind}'s ${port} depends on before abstracting it`;
    }
    if (value) {
      result.wireKinds[wire.id] = wireKind(value.type);
      for (const c of crossings ?? []) {
        if (!sameShape(c.type, c.before)) (result.refinedTypes[wire.id] ??= {})[c.arm] = show(c.type);
      }
      if (spec.accepts && spec.accepts(zonk(value.type)) === false) {
        const expected = spec.sort || (type && isSortHole(type)) ? 'a type' : type ? show(type) : 'something else';
        const message = `Expected ${expected}, got ${show(value.type)}`;
        result.wireErrors[wire.id] ??= message;
        record.error ??= message;
      }
    }
    if (h && !value) {
      if (hasHole(h)) {
        record.missing = true;
        gaps.push({ nodeId, port, record, inferable: true, scopeFault });
      } else {
        // The socket shows the value the checker filled in.
        record.forced = true;
        record.type = record.label;
        record.label = showFormula(h);
        result.automation[nodeId] = (result.automation[nodeId] ?? 0) + 1;
      }
    }
    if (record.missing && !h) gaps.push({ nodeId, port, record, scopeFault });
  }
  for (const { id, port, value } of outlets) {
    (result.outlets[id] ??= {})[port] = {
      label: unsettled(value.type) && zonk(value.type).tag === 'var' ? '' : showFormula(value.type),
      ...(port.startsWith('dock:') && { typeTerm: displayed(value.type) }),
      kind: wireKind(value.type),
      callable: whnf(zonk(value.type)).tag === 'pi',
    };
  }
  for (const { id, port, value } of outlets) {
    if (port.startsWith('dock:') && namedInFormulas.has(value.term)) result.outlets[id][port].namedInFormula = true;
  }

  for (const [node, type, ports] of signatures) socketDeps(node, type, ports);
  // Dependencies only known after solving: what a Match's result type
  // mentions, and what an arm's field types and result type mention.
  // While a motive is still unsolved, nothing is known to depend on the
  // discriminants or on the arms' fields, so they stay where they are.
  // A solved motive's binder types may still hold the scrutinee's own holes,
  // as `Classical.em ?p` gives `?p ∨ ¬?p`; only its body says what arms deliver.
  const unsolvedMotive = (id) => {
    const info = matchInfo.get(id);
    if (!info) return false;
    let body = normalize(zonk(info.motive));
    for (let i = 0; i < info.discriminants.length && body.tag === 'lam'; i++) body = body.body;
    return hasHole(body);
  };
  for (const [id, { motive, discriminants }] of matchInfo) {
    let body = normalize(zonk(motive));
    const on = new Set(['motive']);
    if (unsolvedMotive(id)) { result.deps[id] = { out: [...on] }; continue; }
    for (const port of discriminants) {
      if (body.tag !== 'lam') { discriminants.forEach((p) => on.add(p)); break; }
      if (occurs(body.v, body.body)) on.add(port);
      body = body.body;
    }
    result.deps[id] = { out: [...on] };
  }
  const fieldDeps = new Map();
  for (const [id, { fields, types, expected }] of armInfo) {
    const arm = nodes.get(id);
    const after = normalize(zonk(expected));
    const pending = unsolvedMotive(arm.match);
    fields.forEach((v, i) => {
      const on = types.slice(i + 1).flatMap((t, j) => (occurs(v, zonk(t)) ? [`dock:${arm.docks[i + 1 + j].id}`] : []));
      if (!pending && occurs(v, after)) on.push('result');
      if (on.length) fieldDeps.set(`${id}/dock:${arm.docks[i].id}`, on);
    });
  }
  placeOnLevels(floor, nodes, result, fieldDeps);
  // Until a Match's output is wired, its arms' result types are unknown and
  // print as holes applied to the arm's fields. Show a plain `?` instead.
  const pendingMatches = new Set([...matchInfo.keys()].filter(unsolvedMotive));
  for (const match of pendingMatches) if (result.outlets[match]?.out) result.outlets[match].out.label = '';
  for (const id of armInfo.keys()) {
    const record = result.sockets[id]?.result;
    if (pendingMatches.has(nodes.get(id).match) && record && !record.forced) record.label = '?';
  }
  const reported = new Set();

  // Start with ordinary wiring (including arguments such as a Build's proof).
  // Leave out implicit plumbing and inputs that another socket or the outlet
  // can constrain. If no ordinary gaps remain, offer the next sockets to wire.
  // A pending Match whose output is wired waits on its scrutinee's type,
  // so its arms come after the sockets that type depends on.
  const outputWired = (match) => floor.wires.some((w) => w.from.node === match && w.from.port === 'out');
  // So does an arm whose fields' types the scrutinee's type does not settle yet.
  const waiting = (node, port) => node.kind === 'arm' && port === 'result' &&
    ((pendingMatches.has(node.match) && outputWired(node.match)) || (matchInfo.has(node.match) && hasHole(zonk(matchInfo.get(node.match).scrutinee))));
  const steps = [[], [], []];
  for (const gap of gaps) {
    const { nodeId, port, record, inferable, scopeFault } = gap;
    const wire = wiresTo.get(`${nodeId}/${port}`);
    if (scopeFault || (wire && result.scrutineeErrorWires.has(wire.id))) continue;
    const plumbing = record.implicit || port.startsWith('type:') ||
      (nodes.get(nodeId).kind === 'match' && (port === 'motive' || port.startsWith('index:')));
    const dependent = Object.values(result.deps[nodeId] ?? {}).some((on) => on.includes(port));
    steps[waiting(nodes.get(nodeId), port) ? 2 : !inferable ? 0 : plumbing ? 2 : dependent ? 1 : 0].push(gap);
  }
  for (const { nodeId, port, record } of steps.find((step) => step.length) ?? []) {
    const node = nodes.get(nodeId);
    const level = record.level ?? 0;
    if (node.kind === 'arm' && port === 'result' && pendingMatches.has(node.match)) {
      if (reported.has(node.match)) continue;
      reported.add(node.match);
      const where = `Match (${canvasFloorName(level)})`;
      const text = outputWired(node.match)
        ? `${where}: wire the inputs of the block in its top socket; their types tell each arm what to deliver`
        : `${where}: wire its output first; that tells each arm what to deliver`;
      result.missing.push({ node: node.match, port: outputWired(node.match) ? 'scrutinee' : 'out', level, text, advice: true });
      result.errors.push(text);
      continue;
    }
    const location = node.kind === 'floor' && port === 'result' ? 'machine' : canvasFloorName(level);
    const where = `${blockName(node, port)} (${location})`;
    const required = !inferable(node, port) && !wiresTo.has(`${nodeId}/${port}`);
    const type = record.label && record.label !== '?' && record.label !== 'type'
      ? required ? ` of type \`${record.label}\`` : ` (\`${record.label}\`)`
      : '';
    const text = `${where}: ${required ? 'this job requires a wire to ' : 'wire '}${socketName(core, floor, node, port)}${type}`;
    result.missing.push({ node: nodeId, port, level, text, ...(required && { required }) });
    result.errors.push(text);
  }
  const faults = Object.keys(result.wireErrors).length + Object.keys(result.nodeErrors).length;
  if (definition) {
    const type = zonk(definition.type);
    // Materialize inferred indices as decimal literals when possible. The
    // player's wired arithmetic and the statement keep their written form.
    const inferredLiterals = new Map();
    if (!faults) for (const { hole, wire } of entries) {
      if (!hole || wire) continue;
      const value = zonk(hole);
      if (value.tag !== 'app') continue;
      const n = literalSum(value);
      if (n !== undefined) inferredLiterals.set(hole, constant(String(n)));
    }
    if (!gaps.length && determined(type) && determined(definition.body)) {
      if (!faults) {
        // A Match index the player wired is the discriminant Lean sees, even
        // where it only agrees with the scrutinee type's index by reduction.
        const wiredIndices = new Map(entries.filter((e) => e.hole && e.value && e.port.startsWith('index:') &&
          nodes.get(e.nodeId).kind === 'match').map((e) => [e.hole, provisional(e.value.term)]));
        const replacements = new Map([...inferredLiterals, ...wiredIndices]);
        const body = replacements.size ? U.zonk(definition.body, replacements) : zonk(definition.body);
        result.definition = { name: floorConstant(floor.name), type: normalize(type), body };
      } else {
        // Inference still drives socket labels, but the exported program must
        // keep any conflicting values the player actually wired.
        const overrides = new Map(failures.filter(([c]) => c.agree).map(([c]) => [c.agree, zonk(c.expected)]));
        const candidateType = U.zonk(definition.type, overrides);
        const body = U.zonk(definition.body, overrides);
        if (determined(candidateType) && determined(body)) {
          result.candidate = { name: floorConstant(floor.name), type: normalize(candidateType), body, explicitInputs: overrides.size > 0 };
        }
      }
    } else if (!faults && gaps.length && determined(type)) {
      const statement = readBy('floorType');
      const body = readBy('floorValue');
      const replacements = inferredLiterals;
      for (const { nodeId, port, record, gap } of entries) {
        const key = `in:${nodeId}/${port}`;
        if (!record.missing || !body.has(key)) continue;
        // Never guess a statement or hide a required wire behind unification.
        // A placeholder's type must stand on its own without other gaps.
        if (statement.has(key) || !gap || !U.isHole(gap.term) || !determined(gap.type)) return result;
        replacements.set(gap.term, { tag: 'sorry', type: normalize(zonk(gap.type)) });
      }
      const draft = U.zonk(definition.body, replacements);
      if (determined(draft) && anyTerm(draft, (t) => t.tag === 'sorry')) {
        result.draft = { name: floorConstant(floor.name), type: normalize(type), body: draft };
      }
    }
  }
  return result;
}

// How far downstream each node is: one more than the furthest node its value
// or type depends on. Docks are sources: a zone's parameters come before what
// it contains. Self's type is the floor's statement, so Self comes after it.
function dataflowRank(floor) {
  const into = new Map();
  const edge = (to, from) => (into.get(to) ?? into.set(to, []).get(to)).push(from);
  const root = rootOf(floor);
  for (const w of floor.wires) {
    if (w.from.port.startsWith('dock:')) continue;
    if (w.to.node === root?.id && w.to.port === 'result') continue;
    edge(w.to.node, w.from.node);
  }
  for (const n of floor.nodes) if (n.kind === 'self' && root) edge(n.id, root.id);
  const ranks = new Map();
  const rank = (id) => {
    if (ranks.has(id)) return ranks.get(id) ?? 0;
    ranks.set(id, null);
    const r = 1 + Math.max(-1, ...(into.get(id) ?? []).map(rank));
    ranks.set(id, r);
    return r;
  };
  return rank;
}

// Levels by dependency: whatever determines the type of something on level n
// sits on level n + 1 or higher. The floor's result is on level 0, and a value
// sits on the highest level of the sockets it feeds. A block nothing reads yet
// stays on the level it was placed on.
function placeOnLevels(floor, nodes, result, fieldDeps) {
  const levels = new Map();
  const get = (key) => levels.get(key) ?? 0;
  const from = new Map();
  for (const w of floor.wires) {
    if (!nodes.has(w.from.node) || !nodes.has(w.to.node)) continue;
    const key = `${w.from.node}/${w.from.port}`;
    (from.get(key) ?? from.set(key, []).get(key)).push(`${w.to.node}/${w.to.port}`);
  }
  // socket → the ports of the same node whose types mention it
  const dependents = new Map();
  for (const [id, deps] of Object.entries(result.deps)) {
    for (const [port, on] of Object.entries(deps)) {
      for (const d of on) {
        const key = `${id}/${d}`;
        (dependents.get(key) ?? dependents.set(key, []).get(key)).push(`${id}/${port}`);
      }
    }
  }
  const root = rootOf(floor);
  if (root) (dependents.get(`${root.id}/resultType`) ?? dependents.set(`${root.id}/resultType`, []).get(`${root.id}/resultType`)).push(`${root.id}/result`);
  const above = (keys) => Math.max(-1, ...(keys ?? []).map(get)) + 1;
  const feeds = (key) => Math.max(...(from.get(key) ?? []).map(get));

  function nodeLevel(n) {
    if (n.kind === 'floor') return 0;
    if (n.kind === 'arm') return get(`${n.match}/out`);
    return from.has(`${n.id}/out`) ? feeds(`${n.id}/out`) : n.level ?? 0;
  }
  function socketLevel(n, port) {
    let base;
    if (port.startsWith('type:')) base = get(`${n.id}/dock:${port.slice(5)}`) + 1;
    else if (port.startsWith('gap:')) base = Math.max(get(`${n.id}/out`), get(`${n.id}/dock:${port.slice(4)}`));
    else base = n.kind === 'floor' ? 0 : get(`${n.id}/out`);
    return Math.max(base, above(dependents.get(`${n.id}/${port}`)));
  }
  function dockLevel(n, d) {
    const key = `${n.id}/dock:${d.id}`;
    const fed = from.has(key) ? feeds(key) : get(`${n.id}/out`);
    return Math.max(fed, above(fieldDeps.get(key)));
  }

  const sockets = Object.entries(result.sockets).flatMap(([id, ports]) => (nodes.has(id) ? Object.keys(ports).map((p) => [nodes.get(id), p]) : []));
  // Levels only rise, and wiring is acyclic, so this settles; the bound
  // guards against a cycle the analysis has already reported.
  for (let round = 0, changed = true; changed && round < 64; round++) {
    changed = false;
    const set = (key, value) => {
      if (value > get(key)) { levels.set(key, value); changed = true; }
    };
    for (const n of floor.nodes) {
      set(`${n.id}/out`, nodeLevel(n));
      for (const d of n.docks ?? []) set(`${n.id}/dock:${d.id}`, dockLevel(n, d));
    }
    for (const [n, port] of sockets) set(`${n.id}/${port}`, socketLevel(n, port));
  }

  let max = 1;
  for (const n of floor.nodes) {
    result.levels[n.id] = get(`${n.id}/out`);
    max = Math.max(max, result.levels[n.id]);
    for (const d of n.docks ?? []) {
      const level = get(`${n.id}/dock:${d.id}`);
      ((result.outlets[n.id] ??= {})[`dock:${d.id}`] ??= { label: '', kind: 'belt' }).level = level;
      max = Math.max(max, level);
    }
    if (result.outlets[n.id]?.out) result.outlets[n.id].out.level = result.levels[n.id];
  }
  for (const [n, port] of sockets) {
    const level = get(`${n.id}/${port}`);
    result.sockets[n.id][port].level = level;
    max = Math.max(max, level);
  }
  for (const w of floor.wires) {
    if (nodes.has(w.from.node)) result.wireLevels[w.id] = get(`${w.from.node}/${w.from.port}`);
  }
  result.maxLevel = max;
}

// Solves inference constraints to a fixpoint, then takes the wired values of
// forcible inputs one at a time, upstream blocks first, solving again after
// each. A wired value that disagrees with what was inferred from everything
// upstream of it is blamed on the wire into the input.
function constraintSolver(U, constraints, fail) {
  const attempt = (c) => {
    const known = U.solutions.size;
    const r = U.unify(c.actual, c.expected);
    if (r === STUCK) return U.solutions.size !== known;
    c.done = true;
    if (r === FAIL) fail(c, false);
    // Keep the term the player wired rather than the inferred one.
    else if (c.agree) U.replace(c.agree, c.expected);
    return true;
  };
  const infer = () => {
    for (let progress = true; progress;) {
      progress = false;
      for (const c of constraints) if (!c.done && c.tier === 1) progress = attempt(c) || progress;
    }
  };
  function finish(upstream) {
    infer();
    const agreements = constraints.filter((c) => c.tier === 2).map((c, i) => [c, i])
      .sort(([a, i], [b, j]) => upstream(a.nodeId) - upstream(b.nodeId) || i - j).map(([c]) => c);
    const agree = () => {
      for (let progress = true; progress;) {
        progress = false;
        for (const c of agreements) {
          if (c.done) continue;
          if (attempt(c)) {
            progress = true;
            infer();
          }
        }
      }
    };
    agree();
    // A hint that fails is dropped; one that holds is a valid choice of
    // solution for the constraints it stands in for.
    for (const c of constraints.filter((c) => c.tier === 3)) {
      c.done = true;
      if (U.unify(c.actual, c.expected) === FAIL) continue;
      infer();
      agree();
    }
    for (const c of constraints) {
      if (!c.done && !U.hasHole(c.actual) && !U.hasHole(c.expected)) fail(c, true);
    }
  }
  return { infer, finish };
}

const validFloorName = (name) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name ?? '') && name !== '_root_';
const LEAN_NAMESPACE = 'Floors';

// A workspace's `types` are inductive declarations, as a campaign chapter
// gives them, that its floors may use.
// A wire has to be read by the checker, not just free of reported faults.
export const wireFits = (analysis, id) => Object.hasOwn(analysis.wireKinds, id) && !Object.hasOwn(analysis.wireErrors, id);

export function wirePreview(workspace, index) {
  const floor = workspace.floors[index];
  // Use exactly the declarations available to this floor, not its own old
  // definition or definitions from later floors.
  const { core } = analyzeWorkspace({ ...workspace, floors: workspace.floors.slice(0, index) });
  return (from, to) => {
    // addWire replaces an existing wire and advances the id on this copy.
    const trial = { ...floor };
    const wire = addWire(trial, from, to);
    if (typeof wire === 'string') return false;
    try {
      return wireFits(analyzeFloor(core, trial), wire.id);
    } catch {
      return false;
    }
  };
}

function analyzeForWorkspace(core, floor, resultOnly) {
  const analyze = (graph) => {
    try { return analyzeFloor(core, graph); }
    catch (error) { return { ...emptyResult(graph.name), errors: [error.message] }; }
  };
  const graph = resultOnly ? resultGraph(floor, rootOf(floor)) : floor;
  const display = analyze(floor);
  if (graph === floor) return display;
  const checked = analyze(graph);
  // Keep the full board's layout, advice and draft while the result is
  // unfinished. Only the isolated check can supply a complete definition.
  const diagnostics = checked.definition || display.definition ? checked : display;
  const { errors, missing, nodeErrors, nodeAdvice, wireErrors, scrutineeErrorWires, draft } = diagnostics;
  const { definition, candidate } = checked;
  return { ...display, errors, missing, nodeErrors, nodeAdvice, wireErrors, scrutineeErrorWires, definition, draft, candidate };
}

export function analyzeWorkspace(workspace) {
  const core = leanCore();
  declareTypes(core, workspace.types);
  // The declared types an exported floor mentions, through constructors too.
  const mentioned = new Set();
  const mention = (names, ...terms) => {
    for (const term of terms) anyTerm(term, (t) => {
      if (t.tag === 'const') {
        const entry = core.declaration(t.name);
        names.add((entry.family ?? entry.projection?.family)?.name ?? t.name);
      }
      return false;
    });
  };
  const floors = [];
  const exported = new Set();
  const declaredTypes = new Set((workspace.types ?? []).flatMap(({ name }) => [name, ...core.declaration(name).constructors.keys()]));
  const tacticExports = [];
  let candidate;
  for (const [i, floor] of workspace.floors.entries()) {
    const a = analyzeForWorkspace(core, floor, workspace.resultOnly === true && i === workspace.floors.length - 1);
    const { draft } = a;
    candidate = a.candidate ?? a.definition;
    delete a.draft;
    delete a.candidate;
    const missingCount = a.missing.length;
    if (!validFloorName(floor.name)) a.errors.unshift(`"${floor.name}" is not a valid name`);
    else if (a.definition || draft) {
      try {
        if (exported.has(floor.name) || declaredTypes.has(floor.name)) throw new Error(`Duplicate constant: ${floor.name}`);
        // The floor's docks are the parameters; a function delivered to the
        // output stays a `fun`.
        const options = { keepParameterNames: true, arity: rootOf(floor)?.docks.length };
        if (draft) a.lean = printDraft(core, draft, options);
        else {
          core.addDefinition(a.definition);
          if (!machineDocks.has(core)) machineDocks.set(core, new Map());
          machineDocks.get(core).set(floorConstant(floor.name), rootOf(floor).docks.length);
          a.lean = printDefinition(core, floorConstant(floor.name), options);
        }
        tacticExports.push(() => draft ? printTacticDraft(core, draft, options) : printTacticDefinition(core, floorConstant(floor.name), options));
        exported.add(floor.name);
        const checked = draft ?? a.definition;
        mention(mentioned, checked.type, checked.body);
      } catch (error) {
        a.errors.push(error.message);
        if (/Self/.test(error.message)) {
          for (const n of floor.nodes) if (n.kind === 'self') a.nodeErrors[n.id] = error.message;
        }
      }
    }
    if (!a.lean) delete a.definition;
    a.status = a.errors.length > missingCount || Object.keys(a.nodeErrors).length || Object.keys(a.wireErrors).length
      ? 'error' : a.definition ? 'complete' : 'unfinished';
    floors.push(a);
  }
  // Floors may take names Lean's own library declares (id, rfl, absurd), so
  // the export opens a namespace of its own.
  const defs = floors.map((f) => f.lean).filter(Boolean);
  const types = (workspace.types ?? []).map(({ name }) => core.declaration(name));
  function program(definitions, names) {
    if (!definitions.length) return '';
    // Later types may use earlier ones, so walk the declarations backwards.
    for (const family of [...types].reverse()) {
      if (names.has(family.name)) mention(names, ...[...family.constructors.values()].map((c) => c.type));
    }
    const inductives = types.filter((f) => names.has(f.name)).map((f) => printInductive(core, f.name));
    return `namespace ${LEAN_NAMESPACE}\n\n${[...inductives, ...definitions].join('\n')}\nend ${LEAN_NAMESPACE}\n`;
  }
  const lean = program(defs, mentioned);
  let tacticProgram;
  let rejectedLean;
  // The campaign floor is last. Export a rejected candidate separately so
  // neither the checker nor later floors can use it as a checked declaration.
  if (candidate && !floors.at(-1)?.lean && validFloorName(shownName(candidate.name))) {
    try {
      const names = new Set(mentioned);
      mention(names, candidate.type, candidate.body);
      const arity = rootOf(workspace.floors.at(-1))?.docks.length;
      const source = printCandidate(core, candidate, { keepParameterNames: true, arity, explicitInputs: candidate.explicitInputs });
      if (floors.slice(0, -1).every((f) => f.definition)) rejectedLean = program([...defs, source], names);
    } catch { /* Some rejected terms cannot be rendered as Lean. */ }
  }
  return { floors, core, lean, rejectedLean,
    get leanTactic() { return tacticProgram ??= program(tacticExports.map((print) => print()), mentioned); },
  };
}
