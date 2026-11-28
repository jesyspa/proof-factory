// Converts drawn floors into core terms, labels every socket with its expected
// type, and attributes type errors to the wire or socket at fault.
import { printDefinition } from '../core/lean.mjs';
import { leanCore } from '../core/prelude.mjs';
import { app, constant, instantiate, lam, match, pi, self, spine, variable } from '../core/terms.mjs';
import { FAIL, STUCK, Unifier } from '../core/unify.mjs';

// Display-only placeholder for "some sort"; never reaches the core.
const SORT = Object.freeze({ tag: 'sortAny' });

const ZONE_KINDS = new Set(['floor', 'lambda', 'arm']);
export const isZone = (node) => ZONE_KINDS.has(node.kind);

// Blueprint is a toggle on a block or λ zone. These are the inputs it can abstract.
export const canBlueprint = (node) => !['floor', 'arm', 'sort'].includes(node.kind);
export const abstractable = (node, port) => node.kind === 'lambda' ? port.startsWith('gap:') :
  port === 'fn' || port === 'scrutinee' || port === 'motive' || /^(arg|index):/.test(port);
export const abstracted = (node, port) => !!node.blueprint && Object.hasOwn(node.blueprint.abstract ?? {}, port);

// Version 1 blueprints were zones; a zone around a single block with capped docks
// becomes that block blueprinted, and any other becomes a blueprinted λ zone.
export function upgrade(workspace) {
  if ((workspace.version ?? 1) >= 2) return workspace;
  for (const floor of workspace.floors ?? []) {
    for (const zone of floor.nodes.filter((n) => n.kind === 'blueprint')) {
      const inside = floor.nodes.filter((n) => n.zone === zone.id);
      const block = inside.length === 1 && !isZone(inside[0]) ? inside[0] : null;
      if (block && zone.docks.every((d) => d.cap?.node === block.id)) {
        block.blueprint = { abstract: Object.fromEntries(zone.docks.map((d) => [d.cap.port, d.name])) };
        block.zone = zone.zone;
        floor.wires = floor.wires.filter((w) => !(w.from.node === zone.id && w.from.port.startsWith('dock:')) && w.to.node !== zone.id);
        for (const w of floor.wires) if (w.from.node === zone.id && w.from.port === 'out') w.from = { node: block.id, port: 'out' };
        floor.nodes = floor.nodes.filter((n) => n !== zone);
      } else {
        zone.kind = 'lambda';
        zone.blueprint = { abstract: Object.fromEntries(zone.docks.map((d) => [`gap:${d.id}`, d.name])) };
        for (const d of zone.docks) delete d.cap;
      }
    }
  }
  workspace.version = 2;
  return workspace;
}

export function parentZone(nodes, node) {
  if (node.kind === 'arm') return nodes.get(node.match)?.zone ?? null;
  return node.zone ?? null;
}

// The zone in which a port's value is visible, or which a socket reads from.
export function outletScope(node, port) {
  return port.startsWith('dock:') ? node.id : node.zone;
}
export function socketScope(node, port) {
  if (isZone(node) && !port.startsWith('gap:')) return node.id;
  return node.zone;
}

export function withinScope(nodes, inner, outer) {
  for (let z = inner; z != null; z = parentZone(nodes, nodes.get(z) ?? {})) {
    if (z === outer) return true;
  }
  return false;
}

function occurs(v, t) {
  switch (t.tag) {
    case 'var': return t === v;
    case 'pi': case 'lam': return occurs(v, t.domain) || occurs(v, t.body);
    case 'app': return occurs(v, t.fn) || t.args.some((a) => occurs(v, a));
    case 'self': return t.args.some((a) => occurs(v, a));
    case 'match': return occurs(v, t.scrutinee) || occurs(v, t.motive) || t.indices.some((a) => occurs(v, a)) ||
      t.arms.some((a) => occurs(v, a.body));
    default: return false;
  }
}

function hasSortAny(t) {
  switch (t.tag) {
    case 'sortAny': return true;
    case 'pi': case 'lam': return hasSortAny(t.domain) || hasSortAny(t.body);
    case 'app': return hasSortAny(t.fn) || t.args.some(hasSortAny);
    default: return false;
  }
}

function anyVar(t, test) {
  switch (t.tag) {
    case 'var': return test(t);
    case 'pi': case 'lam': return anyVar(t.domain, test) || anyVar(t.body, test);
    case 'app': return anyVar(t.fn, test) || t.args.some((a) => anyVar(a, test));
    case 'self': return t.args.some((a) => anyVar(a, test));
    case 'match': return [t.scrutinee, t.motive, ...t.indices, ...t.arms.map((a) => a.body)].some((a) => anyVar(a, test));
    default: return false;
  }
}

// Beta-normalizes for display; definitions stay folded.
function normalize(t, fuel = { n: 2000 }) {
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

export function pretty(term, { holes = new Set(), selfName = 'Self' } = {}) {
  const atom = 1024;
  const wrap = ([s, p], min) => (p < min ? `(${s})` : s);
  function pp(t) {
    switch (t.tag) {
      case 'var': return [holes.has(t) ? '?' : t.hint === 'unused' ? '_' : t.hint, atom];
      case 'sort': return [['Prop', 'Type', 'Type 1'][t.level] ?? `Sort ${t.level}`, atom];
      case 'sortAny': return ['Sort', atom];
      case 'const': return [t.name === 'Nat.zero' ? '0' : t.name, atom];
      case 'pi': {
        const body = wrap(pp(t.body), 25);
        if (!occurs(t.v, t.body)) return [`${wrap(pp(t.domain), 26)} → ${body}`, 25];
        return [`(${t.v.hint} : ${wrap(pp(t.domain), 0)}) → ${body}`, 25];
      }
      case 'lam': return [`fun ${t.v.hint} => ${wrap(pp(t.body), 0)}`, 0];
      case 'match': return [`match ${wrap(pp(t.scrutinee), 0)} …`, 0];
      case 'self': return [[selfName, ...t.args.map((a) => wrap(pp(a), atom))].join(' '), t.args.length ? 1000 : atom];
      case 'app': {
        const [head, args] = spine(t);
        if (head.tag === 'const') {
          const infix = { Eq: [' = ', 3, 50], And: [' ∧ ', 2, 35], Or: [' ∨ ', 2, 30] }[head.name];
          if (infix && args.length === infix[1]) {
            const [l, r] = args.slice(-2);
            return [`${wrap(pp(l), infix[2] + 1)}${infix[0]}${wrap(pp(r), infix[2] + 1)}`, infix[2]];
          }
        }
        return [[wrap(pp(head), 1000), ...args.map((a) => wrap(pp(a), atom))].join(' '), 1000];
      }
      default: return [`<${t.tag}>`, atom];
    }
  }
  return pp(normalize(term))[0];
}

class Abort extends Error {}

function analyzeFloor(core, floor) {
  const nodes = new Map(floor.nodes.map((n) => [n.id, n]));
  const result = {
    name: floor.name, sockets: {}, outlets: {}, deps: {}, automation: {},
    nodeErrors: {}, wireErrors: {}, wireKinds: {}, wireLevels: {}, errors: [],
  };
  const vars = new Map();
  const varTypes = new Map();
  const U = new Unifier(core, (v) => varTypes.get(v));
  const hole = () => U.hole();
  const hasHole = U.hasHole;
  const zonk = (t) => U.zonk(t);
  const determined = (t) => !hasHole(t) && !hasSortAny(t);
  const show = (t) => pretty(zonk(t), { holes: U.holes, selfName: floor.name });
  const binders = new Map();
  const memo = new Map();
  const wiresTo = new Map();
  // Inputs, outlets, and type constraints are recorded while the term is
  // built, and labelled once the constraints are solved.
  const entries = [];
  const outlets = [];
  const constraints = [];
  for (const w of floor.wires) {
    const key = `${w.to.node}/${w.to.port}`;
    if (wiresTo.has(key)) result.wireErrors[w.id] = 'Socket already wired';
    else wiresTo.set(key, w);
  }

  function memoize(key, compute) {
    if (memo.has(key)) {
      const m = memo.get(key);
      if (m === Abort) throw new Error('Wiring cycle');
      if (m.error) throw m.error;
      return m.value;
    }
    memo.set(key, Abort);
    try {
      const value = compute();
      memo.set(key, { value });
      return value;
    } catch (error) {
      memo.set(key, { error });
      throw error;
    }
  }

  const whnf = (t) => { try { return core.whnf(t); } catch { return t; } };
  const convertible = (a, b) => { try { return core.convertible(a, b); } catch { return false; } };

  // Rank of a value whose type is t: 0 for data and proofs, 1 for types and families.
  function rank(t) {
    let x = whnf(zonk(t));
    while (x.tag === 'pi') x = whnf(x.body);
    if (x.tag === 'sortAny') return 1;
    if (x.tag === 'sort') return Math.max(1, x.level);
    return 0;
  }

  // Sort level of a type, when it can be read off cheaply.
  function sortOf(t) {
    const x = whnf(zonk(t));
    if (x.tag === 'sort') return x.level + 1;
    if (x.tag === 'pi') return sortOf(x.body);
    const [head, args] = spine(x);
    let type;
    if (head.tag === 'const') {
      try { type = core.declaration(head.name).type; } catch { return undefined; }
    } else if (head.tag === 'var') {
      type = varTypes.get(head);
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

  const wireKind = (type) => (rank(type) >= 1 ? 'type' : sortOf(type) === 0 ? 'pipe' : 'belt');

  const exact = (T) => ({ label: T, exact: true });
  const anySort = { label: SORT, rank: 1, accepts: (t) => whnf(t).tag === 'sort' };
  const anything = { label: null };

  function socketRecord(nodeId, port, record) {
    (result.sockets[nodeId] ??= {})[port] = record;
  }

  // tier 1 is inference; tier 2 checks a wired value against what was inferred.
  function constrain(tier, actual, expected, blame) {
    constraints.push({ tier, actual, expected, ...blame });
  }

  // A forcible input is a hole that the checker fills in from the other inputs
  // and from where the block's output goes. A wire into it must agree.
  function input(nodeId, port, spec, level, { forcible = false } = {}) {
    return memoize(`in:${nodeId}/${port}`, () => {
      const record = {};
      socketRecord(nodeId, port, record);
      const entry = { nodeId, port, spec, level, record };
      entries.push(entry);
      const w = wiresTo.get(`${nodeId}/${port}`);
      const node = nodes.get(nodeId);
      if (node.kind !== 'lambda' && abstracted(node, port)) {
        // A blueprint caps this socket: it becomes a binder of the socket's type.
        record.capped = true;
        entry.capped = true;
        if (w) result.wireErrors[w.id] = 'The blueprint caps this input';
        if (!spec.label) throw new Error(`Wire the inputs that ${node.name ?? node.kind}'s ${port} depends on before abstracting it`);
        const v = variable(node.blueprint.abstract[port] || 'x');
        varTypes.set(v, spec.label);
        (binders.get(nodeId) ?? binders.set(nodeId, []).get(nodeId)).push({ port, v, type: spec.label });
        return { term: v, type: spec.label };
      }
      const missing = () => {
        if (forcible) return { term: entry.hole, type: spec.label ?? hole() };
        record.missing = true;
        return { term: hole(), type: spec.label ?? hole() };
      };
      if (forcible) entry.hole = spec.hole ?? hole();
      if (!w) return missing();
      entry.wire = w;
      const from = nodes.get(w.from.node);
      if (!from) { result.wireErrors[w.id] = 'Source block is gone'; return missing(); }
      if (!withinScope(nodes, socketScope(node, port), outletScope(from, w.from.port))) {
        result.wireErrors[w.id] = 'A wire must stay in its zone or enter a zone nested inside it';
        return missing();
      }
      let v;
      try {
        v = valueOf(w.from);
      } catch (error) {
        result.wireErrors[w.id] = `Source has an error: ${error.message}`;
        return missing();
      }
      entry.value = v;
      if (spec.exact) constrain(1, v.type, spec.label, { wire: w, record });
      if (!forcible) return v;
      constrain(2, entry.hole, v.term, { wire: w, record, agree: entry.hole });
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
      if (zone.kind === 'floor' || (zone.kind === 'lambda' && abstracted(zone, `gap:${dock.id}`))) {
        type = input(zone.id, `type:${dock.id}`, anySort, zone.level ?? 0).term;
      } else if (zone.kind === 'lambda') {
        type = input(zone.id, `gap:${dock.id}`, anything, zone.level ?? 0).type;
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

  function valueOf({ node: id, port }) {
    return memoize(`out:${id}/${port}`, () => {
      const node = nodes.get(id);
      if (!node) throw new Error('Missing block');
      let value;
      if (port.startsWith('dock:')) {
        const dock = node.docks?.find((d) => d.id === port.slice(5));
        if (!dock) throw new Error('Missing dock');
        value = { term: dockVar(dock), type: dockType(node, dock) };
      } else if (port === 'out') {
        value = nodeValue(node);
      } else {
        throw new Error(`Unknown outlet ${port}`);
      }
      outlets.push({ id, port, value, level: node.level ?? 0 });
      return value;
    });
  }

  // Which earlier sockets each socket's type mentions, read off the signature.
  function socketDeps(node, type, ports) {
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
    if (Object.keys(deps).length) result.deps[node.id] = deps;
  }

  function applySockets(node, type, ports) {
    socketDeps(node, type, ports);
    const args = [];
    for (const port of ports) {
      const b = whnf(zonk(type));
      if (b.tag !== 'pi') break;
      const v = input(node.id, port, exact(b.domain), node.level ?? 0, { forcible: true });
      args.push(v.term);
      type = U.instantiate(b, v.term);
    }
    return { args, type };
  }
  const argPorts = (n) => Array.from({ length: n }, (_, i) => `arg:${i}`);

  function floorType() {
    return memoize('floorType', () => {
      const root = floor.nodes.find((n) => n.kind === 'floor');
      const resultType = input(root.id, 'resultType', anySort, 0).term;
      return root.docks.reduceRight((body, d) => pi(dockVar(d), dockType(root, d), body), resultType);
    });
  }

  function nodeValue(node) {
    const value = innerValue(node);
    if (!node.blueprint || node.kind === 'lambda') return value;
    const bs = binders.get(node.id) ?? [];
    return {
      term: bs.reduceRight((t, b) => lam(b.v, b.type, t), value.term),
      type: bs.reduceRight((t, b) => pi(b.v, b.type, t), value.type),
    };
  }

  function arity(type) {
    let n = 0;
    for (let t = whnf(type); t.tag === 'pi'; t = whnf(t.body)) n++;
    return n;
  }

  function innerValue(node) {
    switch (node.kind) {
      case 'const': {
        const { type } = core.declaration(node.name);
        const r = applySockets(node, type, argPorts(arity(type)));
        return { term: app(constant(node.name), ...r.args), type: r.type };
      }
      case 'sort': return { term: { tag: 'sort', level: node.sort }, type: { tag: 'sort', level: node.sort + 1 } };
      case 'self': {
        result.usesSelf = true;
        const root = floor.nodes.find((n) => n.kind === 'floor');
        const r = applySockets(node, floorType(), argPorts(root.docks.length));
        return { term: self(...r.args), type: r.type };
      }
      case 'built': {
        const fnSpec = { label: pi(variable('unused'), hole(), hole()), accepts: (t) => whnf(t).tag === 'pi' };
        const f = input(node.id, 'fn', fnSpec, node.level ?? 0);
        const fnType = whnf(zonk(f.type));
        const r = fnType.tag === 'pi' && !U.isHole(f.term) ? applySockets(node, fnType, argPorts(arity(fnType))) : { args: [], type: hole() };
        return { term: app(f.term, ...r.args), type: r.type };
      }
      case 'match': return matchValue(node);
      case 'lambda': {
        // Abstracted docks become binders; the others take their gap's value.
        const docks = node.docks.map((d) => {
          const open = abstracted(node, `gap:${d.id}`);
          const arg = open ? null : input(node.id, `gap:${d.id}`, anything, node.level ?? 0);
          if (open) {
            socketRecord(node.id, `gap:${d.id}`, { label: '', level: node.level ?? 0, capped: true });
            const w = wiresTo.get(`${node.id}/gap:${d.id}`);
            if (w) result.wireErrors[w.id] = 'The blueprint caps this input';
          }
          return { v: dockVar(d), type: dockType(node, d), arg };
        });
        const body = input(node.id, 'result', anything, node.level ?? 0);
        const term = docks.reduceRight((t, d) => (d.arg ? app(lam(d.v, d.type, t), d.arg.term) : lam(d.v, d.type, t)), body.term);
        const applied = new Map(docks.filter((d) => d.arg).map((d) => [d.v, d.arg.term]));
        const type = docks.reduceRight((t, d) => (d.arg ? t : pi(d.v, d.type, t)), body.type);
        return { term, type: U.substitute(type, applied) };
      }
      default: throw new Error(`No value for ${node.kind}`);
    }
  }

  function matchHeader(m) {
    return memoize(`header:${m.id}`, () => {
      const family = core.declaration(m.family);
      if (family.kind !== 'inductive') throw new Error(`${m.family} is not an inductive type`);
      const P = family.parameters;
      const isFamily = (t) => {
        const [h, args] = spine(whnf(zonk(t)));
        return h.tag === 'const' && h.name === family.name && args.length === family.arity ? args : undefined;
      };
      const label = app(constant(family.name), ...Array.from({ length: family.arity }, hole));
      const scrutinee = input(m.id, 'scrutinee', { label, accepts: (t) => !!isFamily(t) }, m.level ?? 0);
      const actual = isFamily(scrutinee.type) ?? Array.from({ length: family.arity }, hole);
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
        const v = input(m.id, `index:${j}`, exact(b.domain), m.level ?? 0, { forcible: true });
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
      const label = ivars.reduceRight((t, v, j) => pi(v, itypes[j], t), pi(x, major, SORT));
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
      const spec = { label, rank: 1, accepts };
      if (forcible) {
        spec.hole = U.motiveHole([...ivars.map((v, j) => ({ v, type: itypes[j] })), { v: x, type: major }],
          [...indices, scrutinee.term]);
      }
      const motive = input(m.id, 'motive', spec, m.level ?? 0, { forcible });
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
        if (!dock) throw new Error(`${armNode.ctor} needs ${entry.fields} docks`);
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

  function armBody(armNode) {
    const m = nodes.get(armNode.match);
    const { motive } = motiveOf(m);
    const f = armFields(armNode);
    return input(armNode.id, 'result', exact(app(motive, ...f.indices, f.ctorTerm)), m.level ?? 0).term;
  }

  function matchValue(m) {
    const { family, scrutinee } = matchHeader(m);
    const { indices, motive } = motiveOf(m);
    const arms = floor.nodes.filter((n) => n.kind === 'arm' && n.match === m.id);
    const ctors = [...family.constructors.keys()];
    for (const ctor of ctors) {
      if (!arms.some((a) => a.ctor === ctor)) throw new Error(`Missing arm for ${ctor}`);
    }
    const built = arms.map((a) => ({ ctor: a.ctor, fields: armFields(a).fields, body: armBody(a) }));
    return { term: match(scrutinee.term, indices, motive, built), type: app(motive, ...indices, scrutinee.term) };
  }

  function floorValue(root) {
    const type = floorType();
    const resultType = input(root.id, 'resultType', anySort, 0).term;
    const body = input(root.id, 'result', exact(resultType), 0).term;
    return { type, body: root.docks.reduceRight((t, d) => lam(dockVar(d), dockType(root, d), t), body) };
  }

  const root = floor.nodes.find((n) => n.kind === 'floor');
  let definition;
  if (!root) {
    result.errors.push('The floor zone is missing');
  } else {
    try { definition = floorValue(root); } catch (error) { result.nodeErrors[root.id] = error.message; }
  }
  // Label every socket, including those of blocks nothing reads yet.
  for (const node of floor.nodes) {
    try {
      if (isZone(node)) for (const d of node.docks ?? []) valueOf({ node: node.id, port: `dock:${d.id}` });
      if (node.kind === 'arm') armBody(node);
      else if (node.kind !== 'floor') valueOf({ node: node.id, port: 'out' });
    } catch (error) {
      result.nodeErrors[node.id] ??= error.message;
    }
  }

  // Failures are described once solving is done, with everything it found.
  const failures = [];
  solve(U, constraints, (c, stuck) => failures.push([c, stuck]));
  for (const [c, stuck] of failures) {
    const message = c.agree
      ? `Inferred ${show(c.agree)}, but the wire carries ${show(c.expected)}`
      : `Expected ${show(c.expected)}, got ${show(c.actual)}${stuck ? ' (could not be unified)' : ''}`;
    if (c.wire) result.wireErrors[c.wire.id] ??= message;
    c.record.error ??= message;
  }

  let unwired = 0;
  let unsolved = 0;
  for (const { nodeId, port, spec, level, record, hole: h, wire, value, capped } of entries) {
    const node = nodes.get(nodeId);
    const type = spec.label ? zonk(spec.label) : null;
    record.level = Math.max(level, spec.rank ?? (type ? rank(type) : 0));
    record.label = type ? show(type) : '';
    if (wire) result.wireLevels[wire.id] = record.level;
    if (capped && (!type || !determined(type))) {
      result.nodeErrors[nodeId] ??= `Wire the inputs that ${node.name ?? node.kind}'s ${port} depends on before abstracting it`;
    }
    if (value) {
      result.wireKinds[wire.id] = wireKind(value.type);
      if (spec.accepts && spec.accepts(zonk(value.type)) === false) {
        const message = `Expected ${spec.label ? show(spec.label) : 'something else'}, got ${show(value.type)}`;
        result.wireErrors[wire.id] ??= message;
        record.error ??= message;
      }
    }
    if (h && !value) {
      if (hasHole(h)) {
        record.missing = true;
        record.error ??= `Cannot be inferred from the other inputs or where the output goes; wire it`;
        unsolved++;
      } else {
        // The socket shows the value the checker filled in.
        record.forced = true;
        record.type = record.label;
        record.label = show(h);
        result.automation[nodeId] = (result.automation[nodeId] ?? 0) + 1;
      }
    }
    if (record.missing && !h) unwired++;
  }
  for (const { id, port, value, level } of outlets) {
    (result.outlets[id] ??= {})[port] = {
      label: hasHole(value.type) && zonk(value.type).tag === 'var' ? '' : show(value.type),
      level: Math.max(level, rank(value.type)), kind: wireKind(value.type),
    };
  }
  if (unwired) result.errors.push(`${unwired} socket${unwired > 1 ? 's' : ''} not wired yet`);
  if (unsolved) result.errors.push(`${unsolved} input${unsolved > 1 ? 's' : ''} could not be inferred`);
  const faults = Object.keys(result.wireErrors).length + Object.keys(result.nodeErrors).length;
  if (definition) {
    definition = { type: zonk(definition.type), body: zonk(definition.body) };
    if (!unwired && !unsolved && !faults && !hasHole(definition.type) && !hasHole(definition.body)) {
      result.definition = { name: floor.name, ...definition };
    }
  }
  return result;
}

// Solves inference constraints to a fixpoint, then checks the wired values of
// forcible inputs, so that a disagreement is blamed on the wire into the input.
function solve(U, constraints, fail) {
  for (const tier of [1, 2]) {
    for (let progress = true; progress;) {
      progress = false;
      for (const c of constraints) {
        if (c.done || c.tier > tier) continue;
        const known = U.solutions.size;
        const r = U.unify(c.actual, c.expected);
        if (r === STUCK) {
          progress ||= U.solutions.size !== known;
          continue;
        }
        c.done = true;
        progress = true;
        if (r === FAIL) fail(c, false);
        // Keep the term the player wired rather than the inferred one.
        else if (c.agree) U.replace(c.agree, c.expected);
      }
    }
  }
  for (const c of constraints) {
    if (!c.done && !U.hasHole(c.actual) && !U.hasHole(c.expected)) fail(c, true);
  }
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function analyzeWorkspace(workspace) {
  const core = leanCore();
  const floors = [];
  for (const floor of workspace.floors) {
    let a;
    try {
      a = analyzeFloor(core, floor);
    } catch (error) {
      a = { name: floor.name, sockets: {}, outlets: {}, deps: {}, automation: {}, nodeErrors: {}, wireErrors: {}, wireKinds: {}, wireLevels: {}, errors: [error.message] };
    }
    if (!IDENT.test(floor.name ?? '')) a.errors.unshift(`"${floor.name}" is not a valid name`);
    else if (a.definition) {
      try {
        core.addDefinition(a.definition);
        a.lean = printDefinition(core, floor.name);
      } catch (error) {
        a.errors.push(error.message);
        if (/Self/.test(error.message)) {
          for (const n of floor.nodes) if (n.kind === 'self') a.nodeErrors[n.id] = error.message;
        }
      }
    }
    floors.push(a);
  }
  return { floors, lean: floors.map((f) => f.lean).filter(Boolean).join('\n') };
}
