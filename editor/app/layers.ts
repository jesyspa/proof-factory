// Layers: the height of each block, socket and outlet. What is on layer n+1
// determines the types of what is on layer n. A block's layer is the player's
// choice; its sockets' layers are relative to it, and an input's layer is the
// highest its value is used on.
import { resultGraph } from '../../campaign/result-graph.mjs';
import type { BoardAnalysis } from '../elaborate.ts';
import { fixedSockets, isZone, outlets, portKey, rootOf } from '../graph.ts';
import type { Machine, Node, NodeId, Port, Wire } from '../graph.ts';

export const MAX_LAYER = 3;

export const portLayerKey = (node: NodeId, port: Port) => `${node}/${portKey(port)}`;

// A block's chosen layer, by block.
export type ChosenLayers = Record<NodeId, number>;

export interface Layers {
  node: Map<NodeId, number>; // a block's base layer
  port: Map<string, number>; // a socket's or outlet's layer, by portLayerKey; the node's when absent
  max: number;
  mistyped: Set<string>; // type sockets an input feeds a value, by portLayerKey
}

// A block whose layer the player chooses. The statement's blocks follow what they feed.
export const choosesLayer = (n: Node): n is Extract<Node, { zone: NodeId }> => 'zone' in n && !n.locked;

// The zone or Match a node stands in, whose layer it cannot go below.
const holder = (n: Node) => n.kind === 'machine' ? undefined : n.kind === 'arm' ? n.match : n.zone;

// A gap is on its parameter's layer, the parameter's type and the machine's
// result type one above what they type.
const alias = (node: NodeId, p: Port): [key: string, up: number] =>
  p.kind === 'type' || p.kind === 'gap' ? [portLayerKey(node, { kind: 'port', port: p.port }), p.kind === 'type' ? 1 : 0]
  : p.kind === 'resultType' ? [portLayerKey(node, { kind: 'result' }), 1]
  : [portLayerKey(node, p), 0];

// Every layer, given the chosen ones. A block without one stands on the layer of
// what it feeds, the lowest if there are several.
export function assignLayers(machine: Machine, elab: BoardAnalysis, chosen: Readonly<ChosenLayers> = {}): Layers {
  const node = new Map<NodeId, number>();
  const port = new Map<string, number>();
  const bump = (m: Map<string, number>, key: string, level: number) => {
    const next = Math.min(MAX_LAYER, level);
    if ((m.get(key) ?? 0) >= next) return false;
    m.set(key, next);
    return true;
  };
  // A value wired into a type socket raises no input: the zone would gain a layer
  // for a mistake.
  const faulted = new Set(elab.errors.flatMap((e) => e.at.kind === 'wire' && /^This input takes a (type|proposition),/.test(e.message) ? [e.at.wire] : []));
  const mistyped = new Set(machine.wires.filter((w) => w.from.port.kind === 'port' && faulted.has(w.id))
    .map((w) => portLayerKey(w.to.node, w.to.port)));
  const layers: Layers = { node, port, max: 0, mistyped };
  const nodes = new Map(machine.nodes.map((n) => [n.id, n]));
  const fixed = (n: Node) => choosesLayer(n) && Object.hasOwn(chosen, n.id);
  for (const n of machine.nodes) if (fixed(n)) node.set(n.id, chosen[n.id]);
  // Layers only rise and are capped, so this ends.
  for (let changed = true; changed;) {
    changed = false;
    for (const n of machine.nodes) {
      const up = holder(n);
      if (up !== undefined) changed = bump(node, n.id, layerOf(layers, up)) || changed;
    }
    for (const m of elab.mentions) {
      const above = portLayer(layers, m.node, m.port) + 1;
      for (const on of m.on) changed = bump(port, alias(m.node, on)[0], above) || changed;
    }
    const feeds = new Map<NodeId, number>();
    for (const w of machine.wires) {
      const { from, to } = w;
      const target = portLayer(layers, to.node, to.port);
      if (from.port.kind === 'port') {
        if (!mistyped.has(portLayerKey(to.node, to.port))) changed = bump(port, portLayerKey(from.node, from.port), target) || changed;
        continue;
      }
      const n = nodes.get(from.node);
      if (!n || fixed(n) || (!choosesLayer(n) && !w.locked)) continue;
      feeds.set(n.id, Math.min(feeds.get(n.id) ?? Infinity, target));
    }
    for (const [id, layer] of feeds) changed = bump(node, id, layer) || changed;
  }
  // Record every port's layer, so readers need no fallback rule.
  for (const n of machine.nodes) {
    const base = layerOf(layers, n.id);
    node.set(n.id, base);
    if (isZone(n)) for (const p of n.ports) bump(port, portLayerKey(n.id, { kind: 'port', port: p.id }), base);
    for (const [k, v] of port) if (k.startsWith(`${n.id}/`)) port.set(k, Math.max(v, base));
  }
  layers.max = Math.max(0, ...node.values(), ...port.values());
  return layers;
}

// The layers a wire wrongly joins, or undefined. An input can be used on
// several layers; its wires go down from the highest.
export function wireFault(layers: Layers, { from, to }: Pick<Wire, 'from' | 'to'>): string | undefined {
  const a = portLayer(layers, from.node, from.port), b = portLayer(layers, to.node, to.port);
  if (a === b || (from.port.kind === 'port' && (a > b || layers.mistyped.has(portLayerKey(to.node, to.port))))) return undefined;
  return `This wire's output is on layer ${a}, but its input is on layer ${b}`;
}

// The display clamps heights, so a strict rise can look flat at the top.
// Track the constraints without the cap: a loop containing a strict rise
// cannot be placed on any layers. Return the rises that belong to such loops.
export function uphillLoops(machine: Machine, { mentions }: BoardAnalysis): Set<string> {
  const edges = new Map<string, Set<string>>();
  const rises: [string, string][] = [];
  const edge = (lo: string, hi: string, strict = false) => {
    if (!edges.has(lo)) edges.set(lo, new Set());
    edges.get(lo)!.add(hi);
    if (strict) rises.push([lo, hi]);
  };
  // The node's layer is the floor for all its ports and the height of its
  // outlet. A gap shares its parameter's layer; a type socket is above it.
  const base = (id: NodeId) => portLayerKey(id, { kind: 'out' });
  const key = (id: NodeId, p: Port) => p.kind === 'gap' ? alias(id, p)[0] : portLayerKey(id, p);
  const floor = (id: NodeId, p: Port) => {
    if (p.kind !== 'out') edge(base(id), key(id, p));
    const [below, up] = alias(id, p);
    if (up) edge(below, key(id, p), true);
  };
  for (const n of machine.nodes) {
    const up = holder(n);
    if (up !== undefined) edge(base(up), base(n.id));
    for (const p of [...fixedSockets(n), ...outlets(n)]) floor(n.id, p);
  }
  for (const { from, to } of machine.wires) {
    floor(to.node, to.port);
    const a = key(from.node, from.port), b = key(to.node, to.port);
    edge(b, a);
    if (from.port.kind === 'out') edge(a, b);
  }
  for (const { node, port, on } of mentions) {
    floor(node, port);
    for (const p of on) {
      floor(node, p);
      edge(key(node, port), key(node, p), true);
    }
  }
  const loops = new Set<string>();
  for (const [lo, hi] of rises) {
    const todo = [hi], seen = new Set<string>();
    while (todo.length) {
      const p = todo.pop()!;
      if (p === lo) { loops.add(JSON.stringify([lo, hi])); break; }
      if (seen.has(p)) continue;
      seen.add(p);
      for (const next of edges.get(p) ?? []) todo.push(next);
    }
  }
  return loops;
}

// The wires at fault. Loose work cannot spoil a machine that checks.
export function layerFaults(machine: Machine, layers: Layers, resultOnly: boolean) {
  const { wires } = resultOnly ? resultGraph(machine, rootOf(machine)) : machine;
  return wires.flatMap((w) => {
    const message = wireFault(layers, w);
    return message ? [{ at: { kind: 'wire' as const, wire: w.id }, message, code: 'layer' as const }] : [];
  });
}

// Moves blocks, with everything inside them, `delta` layers. Returns why not.
export function shiftLayers(machine: Machine, layers: Layers, chosen: ChosenLayers, ids: readonly NodeId[], delta: number): string | undefined {
  const nodes = new Map(machine.nodes.map((n) => [n.id, n]));
  const moving = new Set(ids);
  const inside = (n: Node): boolean => {
    const up = holder(n);
    return moving.has(n.id) || (up !== undefined && inside(nodes.get(up)!));
  };
  const moved = machine.nodes.filter(inside);
  for (const id of ids) {
    const n = nodes.get(id);
    if (!n || !('zone' in n)) return 'This machine has no layer of its own';
    if (n.locked) return 'The target is fixed';
    if (layerOf(layers, id) + delta < layerOf(layers, n.zone)) return 'This machine cannot go lower';
  }
  if (moved.some((n) => layerOf(layers, n.id) + delta > MAX_LAYER)) return `Layer ${MAX_LAYER} is the highest`;
  for (const n of moved) if (choosesLayer(n)) chosen[n.id] = layerOf(layers, n.id) + delta;
}

export const layerOf = (d: Layers, id: NodeId) => d.node.get(id) ?? 0;
export function portLayer(d: Layers, id: NodeId, p: Port) {
  const [key, up] = alias(id, p);
  return Math.min(MAX_LAYER, Math.max((d.port.get(key) ?? 0), layerOf(d, id)) + up);
}
