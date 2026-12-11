// Edits to a board: the operations the editor offers, each a function on a
// Board that either changes it or says why not. Nothing here draws.
import type { Core } from '../core/checker.ts';
import { numeral } from '../core/notation.ts';
import { spine } from '../core/terms.ts';
import type { Term } from '../core/terms.ts';
import type { BoardAnalysis } from './elaborate.ts';
import { endKey, fixedSockets, isAbstracted, isZone, outlets, parentZone, portKey, rootOf, samePort, typedPort } from './graph.ts';
import type { End, Machine, Node, NodeId, Outlet, PortId, Socket, Wire, Zone, ZonePort } from './graph.ts';
import type { Implementation } from '../campaign/container-implementations.mjs';

export type Template =
  // `apply`: a job block's inputs are its statement's, though its result may be a function.
  | { kind: 'const'; name: string; apply?: number }
  | { kind: 'sort'; level: number }
  | { kind: 'match' | 'self' | 'build' | 'arrow' | 'pi' }
  | { kind: 'lambda'; blueprint?: boolean }
  // A map or bind zone: the implementation block with a λ zone wired into its function.
  | { kind: 'map' | 'bind'; impl: Implementation };

export const fresh = (m: Machine, prefix: string): string => {
  let n = 0;
  for (const id of [...m.nodes.map((x) => x.id), ...m.wires.map((w) => w.id), ...m.nodes.flatMap((x) => (isZone(x) ? x.ports.map((d) => d.id) : []))]) {
    const k = /\d+$/.exec(id);
    if (k) n = Math.max(n, Number(k[0]));
  }
  return `${prefix}${n + 1}`;
};

const nodeMap = (m: Machine) => new Map(m.nodes.map((n) => [n.id, n]));

export function stepNumber(m: Machine, id: NodeId, delta: -1 | 1): string | undefined {
  const n = m.nodes.find(x => x.id === id);
  if (n?.kind !== 'const' || n.locked || !numeral(n.name) || (delta < 0 && n.name === '0')) return 'This number cannot change';
  n.name = String(BigInt(n.name) + BigInt(delta));
}

// A new input may repeat a name the statement's `∀` binds, as in a function for it,
// but not one an `∃` binds: a proof of `∃ x` named `x` would read as the value.
export const usedNames = (m: Machine): Set<string> => new Set(m.nodes.flatMap((n) =>
  (isZone(n) && !(n.kind === 'pi' && n.locked) ? n.ports.map((d) => d.name) : [])));

// A name not yet in use among the board's inputs, from `hint` or the letters.
export function freshName(m: Machine, hint?: string, extra: Iterable<string> = []): string {
  const used = new Set([...usedNames(m), ...extra]);
  const ok = hint && hint !== 'unused' && hint !== '_' && hint !== 'h';
  if (ok && !used.has(hint)) return hint;
  // A word that is taken is numbered; a letter gives way to another letter.
  if (ok && hint.length > 1) {
    let n = 2;
    while (used.has(`${hint}${n}`)) n++;
    return `${hint}${n}`;
  }
  for (const c of 'xyzabcdefghijklmnpqrstuvw') if (!used.has(c)) return c;
  let i = 1;
  while (used.has(`x${i}`)) i++;
  return `x${i}`;
}

export function newPort(m: Machine, hint?: string): ZonePort {
  return { id: fresh(m, 'd'), name: freshName(m, hint) };
}

// Adds the nodes for a palette block inside `zone`. Returns the ids, the
// block itself first.
export function addBlock(m: Machine, t: Template, zone: NodeId): NodeId[] {
  const id = fresh(m, 'n');
  switch (t.kind) {
    case 'const': m.nodes.push({ kind: 'const', id, zone, name: t.name, ...(t.apply === undefined ? {} : { applyCount: t.apply }) }); break;
    case 'sort': m.nodes.push({ kind: 'sort', id, zone, level: t.level }); break;
    case 'match': case 'self': case 'build': case 'arrow': m.nodes.push({ kind: t.kind, id, zone }); break;
    case 'pi': m.nodes.push({ kind: t.kind, id, zone, ports: [newPort(m)] }); break;
    case 'lambda': {
      const port = newPort(m);
      m.nodes.push({ kind: 'lambda', id, zone, ports: [port], ...(t.blueprint && {
        blueprint: { abstract: [{ socket: { kind: 'gap', port: port.id }, name: port.name }] },
      }) });
      break;
    }
    case 'map': case 'bind': {
      m.nodes.push({ kind: 'const', id, zone, name: t.impl.name });
      // The zone's λ is blueprinted over its input, so it carries the function.
      const lam = fresh(m, 'n');
      const port = newPort(m);
      m.nodes.push({ kind: 'lambda', id: lam, zone, ports: [port], blueprint: { abstract: [{ socket: { kind: 'gap', port: port.id }, name: port.name }] } });
      const w = fresh(m, 'w');
      m.wires.push({ id: w, from: { node: lam, port: { kind: 'out' } }, to: { node: id, port: { kind: 'arg', index: t.impl.first ? 3 : 2 } } });
      return [id, lam];
    }
  }
  return [id];
}

// The blocks and arms inside node `id`, at any depth, and `id` itself.
export function subtree(m: Machine, id: NodeId): Set<NodeId> {
  const nodes = nodeMap(m);
  const holder = (n: Node) => n.kind === 'arm' ? n.match : parentZone(nodes, n);
  const out = new Set<NodeId>();
  for (const n of m.nodes) {
    const seen = new Set<NodeId>();
    for (let z: NodeId | undefined = n.id; z !== undefined && !seen.has(z); z = nodes.get(z) ? holder(nodes.get(z)!) : undefined) {
      if (z === id) { out.add(n.id); break; }
      seen.add(z);
    }
  }
  out.add(id);
  return out;
}

export const isLocked = (n: Node | undefined) => !!n && 'locked' in n && !!n.locked;

export function nodeDeleteRefusal(m: Machine, id: NodeId): string | undefined {
  const n = m.nodes.find((x) => x.id === id);
  if (!n) return 'No such block';
  if (n.kind === 'machine') return 'The level cannot be removed';
  if (n.kind === 'arm') return 'Delete the Match to remove its cases';
  const gone = subtree(m, id);
  if (m.nodes.some((x) => gone.has(x.id) && isLocked(x)) ||
    m.wires.some((w) => w.locked && (gone.has(w.from.node) || gone.has(w.to.node)))) return 'The target is fixed';
}

export function removeNode(m: Machine, id: NodeId): string | undefined {
  const refused = nodeDeleteRefusal(m, id);
  if (refused) return refused;
  const gone = subtree(m, id);
  m.nodes = m.nodes.filter((x) => !gone.has(x.id));
  m.wires = m.wires.filter((w) => !gone.has(w.from.node) && !gone.has(w.to.node));
  return undefined;
}

// Moves a block, with what is inside it, into another zone. Its wires stay;
// a wire that no longer reaches its source in scope shows as an error.
export function moveNode(m: Machine, id: NodeId, zone: NodeId): string | undefined {
  const n = m.nodes.find((x) => x.id === id);
  if (!n || !('zone' in n)) return 'This block cannot be moved';
  if (isLocked(n)) return 'The target is fixed';
  if (n.zone === zone) return undefined;
  if (subtree(m, id).has(zone)) return 'A block cannot go inside itself';
  n.zone = zone;
  return undefined;
}

export function removeWire(m: Machine, id: string): string | undefined {
  const w = m.wires.find((x) => x.id === id);
  if (!w) return 'No such pipe';
  if (w.locked) return 'This pipe is part of the target';
  m.wires = m.wires.filter((x) => x !== w);
  return undefined;
}

// The board with a block blueprint's input at `to` open to a wire. A λ's
// capped input is its parameter, which no wire replaces.
export function uncapped(m: Machine, to: End<Socket>): Machine {
  const n = m.nodes.find((x) => x.id === to.node);
  if (!n || !canBlueprint(n) || n.kind === 'lambda' || isLocked(n) || !isAbstracted(n, to.port)) return m;
  const abstract = n.blueprint!.abstract.filter((a) => !samePort(a.socket, to.port));
  return { ...m, nodes: m.nodes.map((x) => x === n ? { ...n, blueprint: { abstract } } : x) };
}

// Wires an outlet to a socket, replacing what was wired there, and opening a
// blueprint's capped input. Returns the wire, or the reason the edit is refused.
export function addWire(m: Machine, from: End<Outlet>, to: End<Socket>): Wire | string {
  const open = uncapped(m, to), nodes = nodeMap(open);
  const target = nodes.get(to.node), source = nodes.get(from.node);
  if (!target || !source) return 'No such block';
  if (m.wires.some((w) => w.locked && endKey(w.to) === endKey(to))) return 'This pipe is part of the target';
  if (isLocked(target) && !(target.kind === 'machine' && to.port.kind === 'result')) return 'The target is fixed';
  if (isAbstracted(target, to.port)) return 'This input belongs to the function';
  const trial = { ...open, wires: m.wires.filter((w) => endKey(w.to) !== endKey(to)) };
  const wire: Wire = { id: fresh(trial, 'w'), from, to };
  trial.wires.push(wire);
  const fault = connectionFault(trial, [wire]);
  if (fault) return fault;
  m.nodes = trial.nodes;
  m.wires = trial.wires;
  return wire;
}

// Dynamic sockets can go missing while a player is repairing a type error.
// Only rule out sockets that this kind of block could never have.
function hasSocket(n: Node, s: Socket) {
  if (s.kind === 'arg' || s.kind === 'index') {
    if (!Number.isInteger(s.index) || s.index < 0) return false;
    if (s.kind === 'index') return n.kind === 'match';
    return n.kind === 'const' || n.kind === 'self' || n.kind === 'build';
  }
  return fixedSockets(n).some(p => samePort(p, s));
}

function endpointFault(nodes: ReadonlyMap<NodeId, Node>, { from, to }: Wire): string | undefined {
  const source = nodes.get(from.node), target = nodes.get(to.node);
  if (!source || !target) return 'No such block';
  if (!outlets(source).some(p => samePort(p, from.port))) return 'No such output';
  if (isAbstracted(target, to.port)) return 'This input belongs to the function';
  if (!hasSocket(target, to.port)) return 'No such input';
  if (from.node === to.node && from.port.kind === 'out') return 'A block cannot feed itself';
}

// Follow the inputs a value needs, one outlet at a time. In particular, a
// zone's input needs its own type or gap, not the result of the entire zone.
export function connectionFault(m: Machine, added: readonly Wire[]): string | undefined {
  if (!added.length) return;
  const nodes = nodeMap(m);
  for (const w of added) {
    const fault = endpointFault(nodes, w);
    if (fault) return fault;
  }
  const deps = new Map<string, string[]>();
  const edge = (value: string, input: string) => (deps.get(value) ?? deps.set(value, []).get(value)!).push(input);
  const inputs = new Map<NodeId, Wire[]>();
  for (const w of m.wires) {
    if (endpointFault(nodes, w)) continue;
    edge(endKey(w.to), endKey(w.from));
    (inputs.get(w.to.node) ?? inputs.set(w.to.node, []).get(w.to.node)!).push(w);
  }
  const root = rootOf(m);
  for (const n of m.nodes) {
    const out = `${n.id}/out`;
    if (!isZone(n)) {
      for (const w of inputs.get(n.id) ?? []) edge(out, endKey(w.to));
      if (n.kind === 'self' && root) {
        edge(out, `${root.id}/resultType`);
        for (const p of root.ports) edge(out, `${root.id}/port:${p.id}`);
      }
      continue;
    }
    if (n.kind === 'arm') {
      edge(`${n.match}/out`, `${n.id}/result`);
      for (const p of n.ports) for (const w of inputs.get(n.match) ?? []) edge(`${n.id}/port:${p.id}`, endKey(w.to));
      continue;
    }
    edge(out, `${n.id}/result`);
    let prior: string | undefined;
    for (const p of n.ports) {
      const port = `${n.id}/port:${p.id}`;
      edge(out, port);
      edge(port, `${n.id}/${typedPort(n, p.id) ? 'type' : 'gap'}:${p.id}`);
      // A type can use earlier inputs, never a later one (even indirectly).
      if (prior) edge(port, prior);
      prior = port;
    }
  }
  for (const w of added) {
    const goal = endKey(w.to), todo = [endKey(w.from)], seen = new Set<string>();
    while (todo.length) {
      const next = todo.pop()!;
      if (next === goal) return 'This pipe would create a cycle';
      if (seen.has(next)) continue;
      seen.add(next);
      for (const dep of deps.get(next) ?? []) todo.push(dep);
    }
  }
}

export const canBlueprint = (n: Node): n is Extract<Node, { blueprint?: unknown }> =>
  n.kind === 'const' || n.kind === 'self' || n.kind === 'build' || n.kind === 'arrow' || n.kind === 'lambda' || n.kind === 'match';

export const canCap = (n: Node, s: Socket) => canBlueprint(n) && (n.kind === 'lambda'
  ? s.kind === 'gap' && n.ports.some(p => p.id === s.port)
  : hasSocket(n, s) && ['arg', 'fn', 'index', 'scrutinee', 'motive', 'domain', 'codomain'].includes(s.kind));

function cap(m: Machine, n: Extract<Node, { blueprint?: unknown }>, socket: Socket) {
  const abstract = n.blueprint!.abstract;
  const name = n.kind === 'lambda' && socket.kind === 'gap' ? n.ports.find((p) => p.id === socket.port)?.name : undefined;
  abstract.push({ socket, name: name ?? freshName(m, undefined, abstract.map((a) => a.name)) });
}

export function toggleBlueprint(m: Machine, id: NodeId, analysis: BoardAnalysis): string | undefined {
  const n = m.nodes.find((x) => x.id === id);
  if (!n || !canBlueprint(n)) return 'This block cannot be made a blueprint';
  if (isLocked(n)) return 'The target is fixed';
  if (n.blueprint) {
    if (n.kind === 'lambda') {
      const typeWire = (w: Wire) => w.to.node === id && w.to.port.kind === 'type' && isAbstracted(n, { kind: 'gap', port: w.to.port.port });
      if (m.wires.some((w) => w.locked && typeWire(w))) return 'This pipe is part of the target';
      m.wires = m.wires.filter((w) => !typeWire(w));
    }
    delete n.blueprint;
    return;
  }
  n.blueprint = { abstract: [] };
  // An empty input of a known type becomes the function's, unless another
  // input's type refers to it: wiring or capping that one settles it.
  const referred = (s: Socket) => analysis.mentions.some((x) => x.node === id && x.on.some((p) => samePort(p, s)));
  const sockets = analysis.sockets.get(id) ?? [];
  for (const { socket, wire, filled, inferable, missing, expected } of sockets) {
    const open = !inferable || (missing && !!expected && !analysis.metas.hasMeta(expected) && !referred(socket));
    if (!wire && !filled && open && socket.kind !== 'index' && (n.kind === 'lambda' || expected) && canCap(n, socket)) cap(m, n, socket);
  }
  if (n.blueprint.abstract.length) return;
  // A function takes something. With every input fed, it takes over the wired
  // values, or the wired types when there are no values.
  const fed = sockets.filter((s) => s.wire && s.socket.kind !== 'fn' && canCap(n, s.socket));
  const values = fed.filter((s) => !s.expected || analysis.metas.whnf(s.expected).tag !== 'sort');
  const taken = (values.length ? values : fed).map((s) => s.socket);
  const cut = (w: Wire) => w.to.node === id && taken.some((s) => samePort(w.to.port, s));
  const refused = !taken.length ? 'This block has no input a blueprint could take'
    : m.wires.some((w) => w.locked && cut(w)) ? 'This pipe is part of the target' : undefined;
  if (refused) { delete n.blueprint; return refused; }
  m.wires = m.wires.filter((w) => !cut(w));
  for (const socket of taken) cap(m, n, socket);
}

// A blueprint stays on even when its last socket is uncapped.
export function toggleCap(m: Machine, id: NodeId, socket: Socket): string | undefined {
  const n = m.nodes.find((x) => x.id === id);
  if (!n || !canBlueprint(n) || !n.blueprint || !canCap(n, socket)) return 'This input cannot be capped';
  if (isLocked(n)) return 'The target is fixed';
  const at = n.blueprint.abstract.findIndex((a) => samePort(a.socket, socket));
  const affected = (w: Wire) => w.to.node === id && (samePort(w.to.port, socket) ||
    (socket.kind === 'gap' && w.to.port.kind === 'type' && w.to.port.port === socket.port));
  if (m.wires.some((w) => w.locked && affected(w))) return 'This pipe is part of the target';
  if (n.kind !== 'lambda' && at < 0 && m.wires.some(affected)) return 'A piped input cannot be capped';
  // A λ swaps a gap for a type socket.
  if (n.kind === 'lambda') m.wires = m.wires.filter((w) => !affected(w));
  if (at >= 0) n.blueprint.abstract.splice(at, 1);
  else cap(m, n, socket);
}

export function addPort(m: Machine, zone: NodeId): ZonePort | string {
  const z = m.nodes.find((x) => x.id === zone);
  if (!z || !isZone(z) || z.kind === 'arm') return 'Only a zone takes new inputs';
  if (isLocked(z)) return 'The target is fixed';
  // The new input takes the letter after the zone's last one.
  const last = z.ports.at(-1)?.name ?? '';
  const p = newPort(m, /^[a-y]$/.test(last) ? ({ n: 'm', m: 'k' }[last] ?? String.fromCharCode(last.charCodeAt(0) + 1)) : undefined);
  z.ports.push(p);
  if (z.kind === 'lambda' && z.blueprint) cap(m, z, { kind: 'gap', port: p.id });
  return p;
}

const touchesPort = (w: Wire, zone: NodeId, port: PortId) =>
  (w.from.node === zone && 'port' in w.from.port && w.from.port.port === port) ||
  (w.to.node === zone && 'port' in w.to.port && w.to.port.port === port);

export function portDeleteRefusal(m: Machine, zone: NodeId, port: PortId): string | undefined {
  const z = m.nodes.find((x) => x.id === zone);
  if (!z || !isZone(z) || z.kind === 'arm' || isLocked(z) || !z.ports.some((p) => p.id === port)) return 'This input cannot be removed';
  if (m.wires.some((w) => w.locked && touchesPort(w, zone, port))) return 'This pipe is part of the target';
}

export function removePort(m: Machine, zone: NodeId, port: PortId): string | undefined {
  const refused = portDeleteRefusal(m, zone, port);
  if (refused) return refused;
  const z = m.nodes.find((x) => x.id === zone) as Zone;
  z.ports = z.ports.filter((p) => p.id !== port);
  m.wires = m.wires.filter((w) => !touchesPort(w, zone, port));
  if (z.kind === 'lambda' && z.blueprint) z.blueprint.abstract = z.blueprint.abstract.filter((a) => !('port' in a.socket && a.socket.port === port));
  return undefined;
}

export function renamePort(m: Machine, zone: NodeId, port: PortId, name: string): string | undefined {
  const z = m.nodes.find((x) => x.id === zone) as Zone | undefined;
  if (!z || !isZone(z) || z.kind === 'arm' || isLocked(z)) return 'This input cannot be renamed';
  if (!/^[A-Za-z_][A-Za-z0-9_']*$/.test(name)) return 'A name is letters, digits and underscores';
  const p = z.ports.find((d) => d.id === port);
  if (!p) return 'No such input';
  p.name = name;
  if (z.kind === 'lambda') {
    const binder = z.blueprint?.abstract.find((a) => samePort(a.socket, { kind: 'gap', port }));
    if (binder) binder.name = name;
  }
  return undefined;
}

// Gives each Match an arm per possible constructor. Preserve work in an arm
// if a wire change rules it out; it will be usable again if the indices change.
// `names` gives an arm's input names by constructor, ahead of the declaration's.
export function syncArms(core: Core, m: Machine, elab: BoardAnalysis, names?: ReadonlyMap<string, string[]>): boolean {
  let changed = false;
  for (const match of m.nodes.filter((n) => n.kind === 'match')) {
    const wire = m.wires.find((w) => endKey(w.to) === endKey({ node: match.id, port: { kind: 'scrutinee' } }));
    if (!wire) continue;
    const info = elab.outlets.get(wire.from.node)?.find((o) => samePort(o.outlet, wire.from.port));
    if (!info?.type) continue;
    let family;
    try {
      const head = spine(core.whnf(elab.metas.instantiate(info.type) as Term))[0];
      const entry = head.tag === 'const' ? core.declaration(head.name) : undefined;
      if (entry?.kind === 'inductive') family = entry;
    } catch { continue; }
    if (!family) continue;
    const impossible = elab.impossibleArms.get(match.id);
    const arms = () => m.nodes.filter((n): n is Node & { kind: 'arm' } => n.kind === 'arm' && n.match === match.id);
    for (const a of arms()) {
      if (isLocked(a)) continue;
      if (!family.constructors.has(a.ctor)) {
        for (const g of subtree(m, a.id)) removeNodeRaw(m, g);
        changed = true;
      } else if (impossible?.has(a.ctor) && subtree(m, a.id).size === 1 &&
        !m.wires.some((w) => w.from.node === a.id || w.to.node === a.id)) {
        removeNodeRaw(m, a.id);
        changed = true;
      }
    }
    for (const ctor of family.constructors.values()) {
      if (impossible?.has(ctor.name) || arms().some((a) => a.ctor === ctor.name)) continue;
      let type: Term = ctor.type;
      for (let i = 0; i < family.parameters && type.tag === 'pi'; i++) type = type.body;
      const ports: ZonePort[] = [];
      const taken = usedNames(m);
      const base = Number(fresh(m, 'd').slice(1));
      for (let i = 0; i < ctor.fields && type.tag === 'pi'; i++, type = type.body) {
        const name = freshName(m, names?.get(ctor.name)?.[i] ?? type.v.hint, taken);
        taken.add(name);
        ports.push({ id: `d${base + i}`, name });
      }
      const id = fresh(m, 'n');
      m.nodes.push({ kind: 'arm', id, match: match.id, ctor: ctor.name, ports });
      changed = true;
    }
  }
  return changed;
}

function removeNodeRaw(m: Machine, id: NodeId) {
  m.nodes = m.nodes.filter((x) => x.id !== id);
  m.wires = m.wires.filter((w) => w.from.node !== id && w.to.node !== id);
}

export { portKey, rootOf };
