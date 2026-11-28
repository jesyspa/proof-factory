// Converts drawn floors into core terms, labels every socket with its expected
// type, and attributes type errors to the wire or socket at fault.
import { printDefinition } from '../core/lean.mjs';
import { leanCore } from '../core/prelude.mjs';
import { app, constant, instantiate, lam, match, pi, self, spine, substitute, variable } from '../core/terms.mjs';

// Display-only placeholder for "some sort"; never reaches the core.
const SORT = Object.freeze({ tag: 'sortAny' });

const ZONE_KINDS = new Set(['floor', 'blueprint', 'lambda', 'arm']);
export const isZone = (node) => ZONE_KINDS.has(node.kind);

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
  const result = { name: floor.name, sockets: {}, outlets: {}, nodeErrors: {}, wireErrors: {}, wireKinds: {}, wireLevels: {}, errors: [] };
  const holes = new Set();
  const hole = () => { const h = variable('?'); holes.add(h); return h; };
  const hasHole = (t) => anyVar(t, (v) => holes.has(v));
  const show = (t) => pretty(t, { holes, selfName: floor.name });
  const vars = new Map();
  const varTypes = new Map();
  const capTypes = new Map();
  const memo = new Map();
  const wiresTo = new Map();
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
    let x = whnf(t);
    while (x.tag === 'pi') x = whnf(x.body);
    if (x.tag === 'sortAny') return 1;
    if (x.tag === 'sort') return Math.max(1, x.level);
    return 0;
  }

  // Sort level of a type, when it can be read off cheaply.
  function sortOf(t) {
    const x = whnf(t);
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
      const b = whnf(type);
      if (b.tag !== 'pi') return undefined;
      type = instantiate(b, a);
    }
    const s = whnf(type);
    return s.tag === 'sort' ? s.level : undefined;
  }

  const wireKind = (type) => (rank(type) >= 1 ? 'type' : sortOf(type) === 0 ? 'pipe' : 'belt');

  const exact = (T) => ({ label: T, accepts: (t) => (hasHole(T) || hasHole(t) ? undefined : convertible(t, T)) });
  const anySort = { label: SORT, rank: 1, accepts: (t) => whnf(t).tag === 'sort' };
  const anything = { label: null, accepts: () => true };

  function socketRecord(nodeId, port, record) {
    (result.sockets[nodeId] ??= {})[port] = record;
  }
  function outletRecord(nodeId, port, value, level) {
    (result.outlets[nodeId] ??= {})[port] = {
      label: hasHole(value.type) && value.type.tag === 'var' ? '' : show(value.type),
      level: Math.max(level, rank(value.type)), kind: wireKind(value.type),
    };
  }

  function input(nodeId, port, spec, level) {
    return memoize(`in:${nodeId}/${port}`, () => {
      const sockLevel = Math.max(level, spec.rank ?? (spec.label ? rank(spec.label) : 0));
      const record = { label: spec.label ? show(spec.label) : '', level: sockLevel };
      socketRecord(nodeId, port, record);
      const missing = () => ({ term: hole(), type: spec.label ?? hole() });
      const w = wiresTo.get(`${nodeId}/${port}`);
      if (!w) { record.missing = true; return missing(); }
      result.wireLevels[w.id] = sockLevel;
      const from = nodes.get(w.from.node);
      if (!from) { result.wireErrors[w.id] = 'Source block is gone'; record.missing = true; return missing(); }
      if (!withinScope(nodes, socketScope(nodes.get(nodeId), port), outletScope(from, w.from.port))) {
        result.wireErrors[w.id] = 'A wire must stay in its zone or enter a zone nested inside it';
        record.missing = true;
        return missing();
      }
      // A dock that caps this socket takes its type from the socket.
      const capped = w.from.port.startsWith('dock:') &&
        from.docks?.find((d) => d.id === w.from.port.slice(5) && d.cap?.node === nodeId && d.cap?.port === port);
      if (capped) {
        capTypes.set(capped.id, spec.label ?? hole());
        result.wireKinds[w.id] = wireKind(spec.label ?? hole());
        return { term: dockVar(capped), type: capTypes.get(capped.id) };
      }
      let v;
      try {
        v = valueOf(w.from);
      } catch (error) {
        result.wireErrors[w.id] = `Source has an error: ${error.message}`;
        record.missing = true;
        return missing();
      }
      result.wireKinds[w.id] = wireKind(v.type);
      if (spec.accepts(v.type) === false) {
        const want = spec.label ? show(spec.label) : 'something else';
        result.wireErrors[w.id] = `Expected ${want}, got ${show(v.type)}`;
        record.error = result.wireErrors[w.id];
      }
      return v;
    });
  }

  function dockVar(dock) {
    if (!vars.has(dock.id)) vars.set(dock.id, variable(dock.name || 'x'));
    return vars.get(dock.id);
  }

  function dockType(zone, dock) {
    return memoize(`dock:${zone.id}/${dock.id}`, () => {
      let type;
      if (dock.cap) {
        try { valueOf({ node: dock.cap.node, port: 'out' }); } catch { /* reported on that block */ }
        if (!capTypes.has(dock.id)) throw new Error(`Dock ${dock.name} no longer caps its socket`);
        type = capTypes.get(dock.id);
      } else if (zone.kind === 'floor' || zone.kind === 'blueprint') {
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
      outletRecord(id, port, value, node.level ?? 0);
      return value;
    });
  }

  function applySockets(node, type, first = 0) {
    const args = [];
    for (let i = first; ; i++) {
      const b = whnf(type);
      if (b.tag !== 'pi') break;
      const v = input(node.id, `arg:${i}`, exact(b.domain), node.level ?? 0);
      args.push(v.term);
      type = instantiate(b, v.term);
    }
    return { args, type };
  }

  function floorType() {
    return memoize('floorType', () => {
      const root = floor.nodes.find((n) => n.kind === 'floor');
      const resultType = input(root.id, 'resultType', anySort, 0).term;
      return root.docks.reduceRight((body, d) => pi(dockVar(d), dockType(root, d), body), resultType);
    });
  }

  function nodeValue(node) {
    switch (node.kind) {
      case 'const': {
        const { type } = core.declaration(node.name);
        const r = applySockets(node, type);
        return { term: app(constant(node.name), ...r.args), type: r.type };
      }
      case 'sort': return { term: { tag: 'sort', level: node.sort }, type: { tag: 'sort', level: node.sort + 1 } };
      case 'self': {
        result.usesSelf = true;
        let type = floorType();
        const args = [];
        const root = floor.nodes.find((n) => n.kind === 'floor');
        for (let i = 0; i < root.docks.length; i++) {
          const b = whnf(type);
          const v = input(node.id, `arg:${i}`, exact(b.domain), node.level ?? 0);
          args.push(v.term);
          type = instantiate(b, v.term);
        }
        return { term: self(...args), type };
      }
      case 'built': {
        const fnSpec = { label: pi(variable('unused'), hole(), hole()), accepts: (t) => whnf(t).tag === 'pi' };
        const f = input(node.id, 'fn', fnSpec, node.level ?? 0);
        const r = whnf(f.type).tag === 'pi' && !holes.has(f.term) ? applySockets(node, f.type) : { args: [], type: hole() };
        return { term: app(f.term, ...r.args), type: r.type };
      }
      case 'match': return matchValue(node);
      case 'blueprint': {
        const body = input(node.id, 'result', anything, node.level ?? 0);
        const docks = node.docks.map((d) => [dockVar(d), dockType(node, d)]);
        return {
          term: docks.reduceRight((t, [v, T]) => lam(v, T, t), body.term),
          type: docks.reduceRight((t, [v, T]) => pi(v, T, t), body.type),
        };
      }
      case 'lambda': {
        const args = node.docks.map((d) => input(node.id, `gap:${d.id}`, anything, node.level ?? 0));
        const docks = node.docks.map((d) => [dockVar(d), dockType(node, d)]);
        const body = input(node.id, 'result', anything, node.level ?? 0);
        const fn = docks.reduceRight((t, [v, T]) => lam(v, T, t), body.term);
        return {
          term: app(fn, ...args.map((a) => a.term)),
          type: substitute(body.type, new Map(docks.map(([v], i) => [v, args[i].term]))),
        };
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
        const [h, args] = spine(whnf(t));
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
      const { family, params, actualIndices } = matchHeader(m);
      let indexType = params.reduce((t, p) => instantiate(whnf(t), p), family.type);
      const indices = [];
      const ivars = [];
      const itypes = [];
      for (let j = 0; j < actualIndices.length; j++) {
        const b = whnf(indexType);
        const v = input(m.id, `index:${j}`, exact(b.domain), m.level ?? 0);
        if (!hasHole(v.term) && !hasHole(actualIndices[j]) && !convertible(v.term, actualIndices[j])) {
          const w = wiresTo.get(`${m.id}/index:${j}`);
          result.wireErrors[w.id] = `Index must be ${show(actualIndices[j])}`;
        }
        indices.push(v.term);
        const iv = variable(b.v.hint === 'unused' ? 'i' : b.v.hint);
        ivars.push(iv);
        itypes.push(b.domain);
        indexType = instantiate(b, iv);
      }
      const major = app(constant(family.name), ...params, ...ivars);
      const x = variable('x');
      const label = ivars.reduceRight((t, v, j) => pi(v, itypes[j], t), pi(x, major, SORT));
      const accepts = (type) => {
        if ([...params, ...actualIndices].some(hasHole) || hasHole(type)) return undefined;
        let t = whnf(type);
        for (let j = 0; j < ivars.length; j++) {
          if (t.tag !== 'pi' || !convertible(t.domain, itypes[j])) return false;
          t = whnf(instantiate(t, ivars[j]));
        }
        if (t.tag !== 'pi' || !convertible(t.domain, major)) return false;
        const s = whnf(instantiate(t, x));
        return s.tag === 'sort' && (family.elimination === 'any' || s.level === 0);
      };
      const motive = input(m.id, 'motive', { label, rank: 1, accepts }, m.level ?? 0);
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
  const unwired = Object.values(result.sockets).flatMap((s) => Object.values(s)).filter((s) => s.missing).length;
  if (unwired) result.errors.push(`${unwired} socket${unwired > 1 ? 's' : ''} not wired yet`);
  const faults = Object.keys(result.wireErrors).length + Object.keys(result.nodeErrors).length;
  if (definition && !unwired && !faults && !hasHole(definition.type) && !hasHole(definition.body)) {
    result.definition = { name: floor.name, ...definition };
  }
  return result;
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
      a = { name: floor.name, sockets: {}, outlets: {}, nodeErrors: {}, wireErrors: {}, wireKinds: {}, wireLevels: {}, errors: [error.message] };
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
