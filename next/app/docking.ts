// Docking: a seam is the same edge as a wire, flagged `docked`, so
// elaboration and the Lean export do not change. The wire between aligned plugs becomes a short tunnel.
import { parentZone, portKey } from '../graph.ts';
import type { NodeView, Pt, Scene } from './layout.ts';
import { G } from './layout.ts';
import type { Machine, NodeId, Wire } from '../graph.ts';

const DOCKABLE = new Set(['arg', 'fn', 'domain', 'codomain', 'scrutinee', 'motive', 'index']);

// A value outlet joined to an input of a block in the same zone. Docking
// stays on one deck: a wire into a type socket joins decks, so it is out.
export function canDock(m: Machine, wire: Wire): boolean {
  const nodes = new Map(m.nodes.map((n) => [n.id, n]));
  const a = nodes.get(wire.from.node), b = nodes.get(wire.to.node);
  if (!a || !b || wire.locked || wire.from.port.kind !== 'out') return false;
  if (!DOCKABLE.has(wire.to.port.kind) || wire.to.port.kind === 'motive' || wire.to.port.kind === 'index') return false;
  if (a.kind === 'machine' || b.kind === 'machine' || b.kind === 'arm') return false;
  if (a.locked || b.locked || Boolean('blueprint' in a && a.blueprint) !== (wire.to.port.kind === 'fn')) return false;
  if (m.wires.some(w => w !== wire && w.docked && (w.from.node === a.id || w.to.node === b.id))) return false;
  if (chainBelow(m, b.id).includes(a.id)) return false;
  return parentZone(nodes, a) === parentZone(nodes, b) && a.id !== b.id;
}

export function setDocked(m: Machine, wireId: string, on: boolean): string | undefined {
  const w = m.wires.find((x) => x.id === wireId);
  if (!w) return 'No such wire';
  if (!on) { delete w.docked; return undefined; }
  if (!canDock(m, w)) return 'These blocks cannot dock';
  w.docked = true;
  return undefined;
}

// Drops the docked flag from a wire that can no longer be one.
export function repairDocks(m: Machine): boolean {
  let changed = false;
  for (const w of m.wires) if (w.docked && !canDock(m, w)) { delete w.docked; changed = true; }
  return changed;
}

export interface Snap { wire: Wire; correction: Pt }

// Search both exposed ends of the moving column. Distances are measured
// between the lips at their final tunnel spacing, not between block centres.
export function snapNear(m: Machine, scene: Scene, chain: NodeId[], zone: NodeId, delta: Pt, radius: number): Snap | undefined {
  let best: Snap | undefined;
  const consider = (a: NodeView, b: NodeView, movingSource: boolean) => {
    if (!a.out) return;
    for (const r of b.rows) {
      if (!r.socket || r.capped || r.enter !== a.out.exit || a.out.deck !== r.deck) continue;
      const existing = m.wires.find(w => w.to.node === b.id && portKey(w.to.port) === r.key);
      if (existing?.locked || (existing?.docked && existing.from.node !== a.id && !chain.includes(b.id))) continue;
      const wire: Wire = { id: '', from: { node: a.id, port: { kind: 'out' } }, to: { node: b.id, port: r.socket } };
      const sign = movingSource ? 1 : -1;
      const x = sign * (r.at.x - a.out.at.x - (r.enter === 'right' ? G.DOCK : 0)) - delta.x;
      const y = sign * (r.at.y - a.out.at.y - (r.enter === 'down' ? G.DOCK : 0)) - delta.y;
      const d = Math.hypot(x, y);
      if (d >= radius || !canDock(m, wire)) continue;
      best = { wire, correction: { x, y } }; radius = d;
    }
  };
  for (const n of scene.nodes) if ('zone' in n.node && n.node.zone === zone && !chain.includes(n.id)) {
    consider(n, scene.byId.get(chain[0])!, false);
    consider(scene.byId.get(chain.at(-1)!)!, n, true);
  }
  return best;
}

// The blocks docked below `id`: its chain, through docked wires, id first.
export function chainBelow(m: Machine, id: NodeId): NodeId[] {
  const out = [id];
  for (let i = 0; i < out.length; i++) for (const w of m.wires) if (w.docked && w.from.node === out[i] && !out.includes(w.to.node)) out.push(w.to.node);
  return out;
}
