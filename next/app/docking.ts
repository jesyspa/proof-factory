// Docking: a seam is the same edge as a wire, flagged `docked`, so
// elaboration and the Lean export do not change. A docked pair sits side by
// side and the wire between them is a short tunnel.
import { parentZone } from '../graph.ts';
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

// The blocks docked below `id`: its chain, through docked wires, id first.
export function chainBelow(m: Machine, id: NodeId): NodeId[] {
  const out = [id];
  for (let i = 0; i < out.length; i++) for (const w of m.wires) if (w.docked && w.from.node === out[i] && !out.includes(w.to.node)) out.push(w.to.node);
  return out;
}
