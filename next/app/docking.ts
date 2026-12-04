// A seam draws an existing wire as a short tunnel between aligned plugs.
import { isAbstracted, parentZone, portKey } from '../graph.ts';
import type { NodeView, Pt, Scene } from './layout.ts';
import { G } from './layout.ts';
import type { Machine, NodeId, Wire, WireId } from '../graph.ts';
import type { Docks } from './board.ts';

const DOCKABLE = new Set(['arg', 'fn', 'domain', 'codomain', 'scrutinee', 'motive', 'index']);

// A value outlet joined to an input of a block in the same zone, on one deck.
export function canDock(m: Machine, docks: Readonly<Docks>, wire: Wire): boolean {
  const nodes = new Map(m.nodes.map((n) => [n.id, n]));
  const a = nodes.get(wire.from.node), b = nodes.get(wire.to.node);
  if (!a || !b || wire.locked || wire.from.port.kind !== 'out' || isAbstracted(b, wire.to.port)) return false;
  if (!DOCKABLE.has(wire.to.port.kind) || wire.to.port.kind === 'motive' || wire.to.port.kind === 'index') return false;
  if (a.kind === 'machine' || b.kind === 'machine' || b.kind === 'arm') return false;
  if (a.locked || b.locked || Boolean('blueprint' in a && a.blueprint) !== (wire.to.port.kind === 'fn')) return false;
  if (m.wires.some(w => w !== wire && docks[w.id] === true && (w.from.node === a.id || w.to.node === b.id))) return false;
  if (chainBelow(m, docks, b.id).includes(a.id)) return false;
  return parentZone(nodes, a) === parentZone(nodes, b) && a.id !== b.id;
}

export function setDocked(m: Machine, docks: Docks, id: WireId, on: boolean): string | undefined {
  const w = m.wires.find(x => x.id === id);
  if (!w) return 'No such wire';
  if (!on) { delete docks[id]; return undefined; }
  if (!canDock(m, docks, w)) return 'These blocks cannot dock';
  docks[id] = true;
  return undefined;
}

export function repairDocks(m: Machine, docks: Docks) {
  if (!Object.keys(docks).length) return;
  const wires = new Set(m.wires.map(w => w.id));
  for (const id of Object.keys(docks)) if (!wires.has(id)) delete docks[id];
  for (const w of m.wires) if (docks[w.id] === true && !canDock(m, docks, w)) delete docks[w.id];
}

export interface Snap { wire: Wire; correction: Pt }

// Search both exposed ends of the moving column. Distances are measured
// between the lips at their final tunnel spacing, not between block centres.
export function snapNear(m: Machine, docks: Readonly<Docks>, scene: Scene, chain: NodeId[], zone: NodeId, delta: Pt, radius: number): Snap | undefined {
  let best: Snap | undefined;
  const consider = (a: NodeView, b: NodeView, movingSource: boolean) => {
    if (!a.out) return;
    for (const r of b.rows) {
      if (!r.socket || !r.wireable || r.enter !== a.out.exit || a.out.deck !== r.deck) continue;
      const existing = m.wires.find(w => w.to.node === b.id && portKey(w.to.port) === r.key);
      if (existing?.locked || (existing && docks[existing.id] === true && existing.from.node !== a.id && !chain.includes(b.id))) continue;
      const wire: Wire = { id: '', from: { node: a.id, port: { kind: 'out' } }, to: { node: b.id, port: r.socket } };
      const sign = movingSource ? 1 : -1;
      const x = sign * (r.at.x - a.out.at.x - (r.enter === 'right' ? G.DOCK : 0)) - delta.x;
      const y = sign * (r.at.y - a.out.at.y - (r.enter === 'down' ? G.DOCK : 0)) - delta.y;
      const d = Math.hypot(x, y);
      if (d >= radius || !canDock(m, docks, wire)) continue;
      best = { wire, correction: { x, y } }; radius = d;
    }
  };
  for (const n of scene.nodes) if ('zone' in n.node && n.node.zone === zone && !chain.includes(n.id)) {
    consider(n, scene.byId.get(chain[0])!, false);
    consider(scene.byId.get(chain.at(-1)!)!, n, true);
  }
  return best;
}

// The blocks joined to `id` through docked wires, above and below, id first.
export function dockedWith(m: Machine, docks: Readonly<Docks>, id: NodeId): NodeId[] {
  const out = new Set([id]);
  for (const k of out) for (const w of m.wires) if (docks[w.id] === true && (w.from.node === k || w.to.node === k)) out.add(w.from.node).add(w.to.node);
  return [...out];
}

// The blocks docked below `id`: its chain, through docked wires, id first.
export function chainBelow(m: Machine, docks: Readonly<Docks>, id: NodeId): NodeId[] {
  const out = [id];
  for (let i = 0; i < out.length; i++) for (const w of m.wires) if (docks[w.id] === true && w.from.node === out[i] && !out.includes(w.to.node)) out.push(w.to.node);
  return out;
}
