// Edits to a machine: the operations the editor offers, each a function on a
// Machine that either changes it or says why not. Nothing here draws.
import type { Core } from '../core/checker.mjs';
import { spine } from '../core/terms.mjs';
import type { Term } from '../core/terms.mjs';
import type { BoardAnalysis } from './elaborate.ts';
import { endKey, isAbstracted, isZone, parentZone, portKey, rootOf, samePort } from './graph.ts';
import type { End, Machine, Node, NodeId, Outlet, PortId, Socket, Wire, Zone, ZonePort } from './graph.ts';
import type { Implementation } from '../campaign/container-implementations.mjs';

export type Template =
  | { kind: 'const'; name: string }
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

export const usedNames = (m: Machine): Set<string> => new Set(m.nodes.flatMap((n) => (isZone(n) ? n.ports.map((d) => d.name) : [])));

// A name not yet in use among the machine's inputs, from `hint` or the letters.
export function freshName(m: Machine, hint?: string, extra: Iterable<string> = []): string {
  const used = new Set([...usedNames(m), ...extra]);
  const ok = hint && hint !== 'unused' && hint !== '_' && hint !== 'h';
  if (ok && !used.has(hint)) return hint;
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
    case 'const': m.nodes.push({ kind: 'const', id, zone, name: t.name }); break;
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

// The zones and arms inside node `id`, at any depth, and `id` itself.
export function subtree(m: Machine, id: NodeId): Set<NodeId> {
  const nodes = nodeMap(m);
  const out = new Set<NodeId>();
  for (const n of m.nodes) {
    const seen = new Set<NodeId>();
    for (let z: NodeId | undefined = n.id; z !== undefined && !seen.has(z); z = nodes.get(z) ? parentZone(nodes, nodes.get(z)!) : undefined) {
      if (z === id) { out.add(n.id); break; }
      seen.add(z);
    }
    if (n.kind === 'arm' && out.has(n.match)) out.add(n.id);
  }
  out.add(id);
  return out;
}

export const isLocked = (n: Node | undefined) => !!n && 'locked' in n && !!n.locked;

export function nodeDeleteRefusal(m: Machine, id: NodeId): string | undefined {
  const n = m.nodes.find((x) => x.id === id);
  if (!n) return 'No such block';
  if (n.kind === 'machine') return 'The machine cannot be removed';
  if (n.kind === 'arm') return 'Delete the Match to remove its arms';
  const gone = subtree(m, id);
  if (m.nodes.some((x) => gone.has(x.id) && isLocked(x)) ||
    m.wires.some((w) => w.locked && (gone.has(w.from.node) || gone.has(w.to.node)))) return 'The statement is fixed';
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
  if (isLocked(n)) return 'The statement is fixed';
  if (n.zone === zone) return undefined;
  if (subtree(m, id).has(zone)) return 'A block cannot go inside itself';
  n.zone = zone;
  return undefined;
}

export function removeWire(m: Machine, id: string): string | undefined {
  const w = m.wires.find((x) => x.id === id);
  if (!w) return 'No such wire';
  if (w.locked) return 'This wire is part of the statement';
  m.wires = m.wires.filter((x) => x !== w);
  return undefined;
}

// Wires an outlet to a socket, replacing what was wired there. Returns the
// wire, or the reason the edit is refused.
export function addWire(m: Machine, from: End<Outlet>, to: End<Socket>): Wire | string {
  const nodes = nodeMap(m);
  const target = nodes.get(to.node), source = nodes.get(from.node);
  if (!target || !source) return 'No such block';
  if (m.wires.some((w) => w.locked && endKey(w.to) === endKey(to))) return 'This wire is part of the statement';
  if (isLocked(target) && !(target.kind === 'machine' && to.port.kind === 'result')) return 'The statement is fixed';
  if (isAbstracted(target, to.port)) return 'The blueprint caps this input';
  if (from.node === to.node && from.port.kind === 'out') return 'A block cannot feed itself';
  m.wires = m.wires.filter((w) => endKey(w.to) !== endKey(to));
  const wire: Wire = { id: fresh(m, 'w'), from, to };
  m.wires.push(wire);
  return wire;
}

export const canBlueprint = (n: Node): n is Extract<Node, { blueprint?: unknown }> =>
  n.kind === 'const' || n.kind === 'self' || n.kind === 'build' || n.kind === 'arrow' || n.kind === 'lambda' || n.kind === 'match';

export const canCap = (n: Node, s: Socket) => canBlueprint(n) && (n.kind === 'lambda' ? s.kind === 'gap' :
  ['arg', 'fn', 'index', 'scrutinee', 'motive', 'domain', 'codomain'].includes(s.kind));

function cap(m: Machine, n: Extract<Node, { blueprint?: unknown }>, socket: Socket) {
  const abstract = n.blueprint!.abstract;
  const name = n.kind === 'lambda' && socket.kind === 'gap' ? n.ports.find((p) => p.id === socket.port)?.name : undefined;
  abstract.push({ socket, name: name ?? freshName(m, undefined, abstract.map((a) => a.name)) });
}

export function toggleBlueprint(m: Machine, id: NodeId, analysis: BoardAnalysis): string | undefined {
  const n = m.nodes.find((x) => x.id === id);
  if (!n || !canBlueprint(n)) return 'This block has no blueprint';
  if (isLocked(n)) return 'The statement is fixed';
  if (n.blueprint) {
    if (n.kind === 'lambda') {
      const typeWire = (w: Wire) => w.to.node === id && w.to.port.kind === 'type' && isAbstracted(n, { kind: 'gap', port: w.to.port.port });
      if (m.wires.some((w) => w.locked && typeWire(w))) return 'This wire is part of the statement';
      m.wires = m.wires.filter((w) => !typeWire(w));
    }
    delete n.blueprint;
    return;
  }
  n.blueprint = { abstract: [] };
  for (const { socket, wire, filled, inferable, expected } of analysis.sockets.get(id) ?? []) {
    if (!wire && !filled && !inferable && socket.kind !== 'index' && (n.kind === 'lambda' || expected) && canCap(n, socket)) cap(m, n, socket);
  }
}

// A blueprint stays on even when its last socket is uncapped.
export function toggleCap(m: Machine, id: NodeId, socket: Socket): string | undefined {
  const n = m.nodes.find((x) => x.id === id);
  if (!n || !canBlueprint(n) || !n.blueprint || !canCap(n, socket)) return 'This input cannot be capped';
  if (isLocked(n)) return 'The statement is fixed';
  const at = n.blueprint.abstract.findIndex((a) => samePort(a.socket, socket));
  const affected = (w: Wire) => w.to.node === id && (samePort(w.to.port, socket) ||
    (socket.kind === 'gap' && w.to.port.kind === 'type' && w.to.port.port === socket.port));
  if (m.wires.some((w) => w.locked && affected(w))) return 'This wire is part of the statement';
  // A λ swaps a gap for a type socket; other blocks keep their socket and wire.
  if (n.kind === 'lambda') m.wires = m.wires.filter((w) => !affected(w));
  if (at >= 0) n.blueprint.abstract.splice(at, 1);
  else cap(m, n, socket);
}

export function addPort(m: Machine, zone: NodeId): ZonePort | string {
  const z = m.nodes.find((x) => x.id === zone);
  if (!z || !isZone(z) || z.kind === 'arm') return 'Only a λ or Π zone takes new inputs';
  if (isLocked(z)) return 'The statement is fixed';
  const p = newPort(m);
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
  if (m.wires.some((w) => w.locked && touchesPort(w, zone, port))) return 'This wire is part of the statement';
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

// Gives each Match an arm per constructor of its scrutinee's family, and
// drops the arms of constructors it does not have. Returns whether anything
// changed, so the caller can elaborate again.
export function syncArms(core: Core, m: Machine, elab: BoardAnalysis): boolean {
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
    const arms = () => m.nodes.filter((n): n is Node & { kind: 'arm' } => n.kind === 'arm' && n.match === match.id);
    for (const a of arms()) {
      if (!family.constructors.has(a.ctor) && !isLocked(a)) { for (const g of subtree(m, a.id)) removeNodeRaw(m, g); changed = true; }
    }
    for (const ctor of family.constructors.values()) {
      if (arms().some((a) => a.ctor === ctor.name)) continue;
      let type: Term = ctor.type;
      for (let i = 0; i < family.parameters && type.tag === 'pi'; i++) type = type.body;
      const ports: ZonePort[] = [];
      const taken = usedNames(m);
      const base = Number(fresh(m, 'd').slice(1));
      for (let i = 0; i < ctor.fields && type.tag === 'pi'; i++, type = type.body) {
        const hint = type.v.hint;
        const name = hint && hint !== 'unused' && hint !== '_' && !taken.has(hint) ? hint : freshName(m, undefined, taken);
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
