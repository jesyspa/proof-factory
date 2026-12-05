// Decks: the height of each block, socket and outlet. What is on deck n+1
// determines the types of what is on deck n. A block's deck is the player's
// choice; its sockets' decks are relative to it, and an input's deck is the
// highest its value is used on.
import { resultGraph } from '../../campaign/result-graph.mjs';
import type { BoardAnalysis } from '../elaborate.ts';
import { fixedSockets, isZone, outlets, portKey, rootOf } from '../graph.ts';
import type { Machine, Node, NodeId, Port, Wire } from '../graph.ts';

export const MAX_DECK = 3;

export const portDeckKey = (node: NodeId, port: Port) => `${node}/${portKey(port)}`;

// A block's chosen deck, by block.
export type ChosenDecks = Record<NodeId, number>;

export interface Decks {
  node: Map<NodeId, number>; // a block's base deck
  port: Map<string, number>; // a socket's or outlet's deck, by portDeckKey; the node's when absent
  max: number;
}

// A block whose deck the player chooses. The statement's blocks follow what they feed.
export const choosesDeck = (n: Node): n is Extract<Node, { zone: NodeId }> => 'zone' in n && !n.locked;

// The zone or Match a node stands in, whose deck it cannot go below.
const holder = (n: Node) => n.kind === 'machine' ? undefined : n.kind === 'arm' ? n.match : n.zone;

// A gap is on its parameter's deck, the parameter's type and the machine's
// result type one above what they type.
const alias = (node: NodeId, p: Port): [key: string, up: number] =>
  p.kind === 'type' || p.kind === 'gap' ? [portDeckKey(node, { kind: 'port', port: p.port }), p.kind === 'type' ? 1 : 0]
  : p.kind === 'resultType' ? [portDeckKey(node, { kind: 'result' }), 1]
  : [portDeckKey(node, p), 0];

// Every deck, given the chosen ones. A block without one stands on the deck of
// what it feeds, the lowest if there are several.
export function assignDecks(machine: Machine, elab: BoardAnalysis, chosen: Readonly<ChosenDecks> = {}): Decks {
  const node = new Map<NodeId, number>();
  const port = new Map<string, number>();
  const bump = (m: Map<string, number>, key: string, level: number) => {
    const next = Math.min(MAX_DECK, level);
    if ((m.get(key) ?? 0) >= next) return false;
    m.set(key, next);
    return true;
  };
  const decks: Decks = { node, port, max: 0 };
  const nodes = new Map(machine.nodes.map((n) => [n.id, n]));
  const fixed = (n: Node) => choosesDeck(n) && Object.hasOwn(chosen, n.id);
  for (const n of machine.nodes) if (fixed(n)) node.set(n.id, chosen[n.id]);
  // Decks only rise and are capped, so this ends.
  for (let changed = true; changed;) {
    changed = false;
    for (const n of machine.nodes) {
      const up = holder(n);
      if (up !== undefined) changed = bump(node, n.id, deckOf(decks, up)) || changed;
    }
    for (const m of elab.mentions) {
      const above = portDeck(decks, m.node, m.port) + 1;
      for (const on of m.on) changed = bump(port, alias(m.node, on)[0], above) || changed;
    }
    const feeds = new Map<NodeId, number>();
    for (const w of machine.wires) {
      const { from, to } = w;
      const target = portDeck(decks, to.node, to.port);
      if (from.port.kind === 'port') { changed = bump(port, portDeckKey(from.node, from.port), target) || changed; continue; }
      const n = nodes.get(from.node);
      if (!n || fixed(n) || (!choosesDeck(n) && !w.locked)) continue;
      feeds.set(n.id, Math.min(feeds.get(n.id) ?? Infinity, target));
    }
    for (const [id, deck] of feeds) changed = bump(node, id, deck) || changed;
  }
  // Record every port's deck, so readers need no fallback rule.
  for (const n of machine.nodes) {
    const base = deckOf(decks, n.id);
    node.set(n.id, base);
    if (isZone(n)) for (const p of n.ports) bump(port, portDeckKey(n.id, { kind: 'port', port: p.id }), base);
    for (const [k, v] of port) if (k.startsWith(`${n.id}/`)) port.set(k, Math.max(v, base));
  }
  decks.max = Math.max(0, ...node.values(), ...port.values());
  return decks;
}

// The decks a wire wrongly joins, or undefined. An input can be used on
// several decks; its wires go down from the highest.
export function wireFault(decks: Decks, { from, to }: Pick<Wire, 'from' | 'to'>): string | undefined {
  const a = portDeck(decks, from.node, from.port), b = portDeck(decks, to.node, to.port);
  if (a === b || (from.port.kind === 'port' && a > b)) return undefined;
  return `This wire's outlet is on layer ${a}, but its socket is on layer ${b}`;
}

// The display clamps heights, so a strict rise can look flat at the top.
// Track the constraints without the cap: a loop containing a strict rise
// cannot be placed on any decks. Return the rises that belong to such loops.
export function uphillLoops(machine: Machine, { mentions }: BoardAnalysis): Set<string> {
  const edges = new Map<string, Set<string>>();
  const rises: [string, string][] = [];
  const edge = (lo: string, hi: string, strict = false) => {
    if (!edges.has(lo)) edges.set(lo, new Set());
    edges.get(lo)!.add(hi);
    if (strict) rises.push([lo, hi]);
  };
  // The node's deck is the floor for all its ports and the height of its
  // outlet. A gap shares its parameter's deck; a type socket is above it.
  const base = (id: NodeId) => portDeckKey(id, { kind: 'out' });
  const key = (id: NodeId, p: Port) => p.kind === 'gap' ? alias(id, p)[0] : portDeckKey(id, p);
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
export function deckFaults(machine: Machine, decks: Decks, resultOnly: boolean) {
  const { wires } = resultOnly ? resultGraph(machine, rootOf(machine)) : machine;
  return wires.flatMap((w) => {
    const message = wireFault(decks, w);
    return message ? [{ at: { kind: 'wire' as const, wire: w.id }, message, code: 'deck' as const }] : [];
  });
}

// Moves blocks, with everything inside them, `delta` decks. Returns why not.
export function shiftDecks(machine: Machine, decks: Decks, chosen: ChosenDecks, ids: readonly NodeId[], delta: number): string | undefined {
  const nodes = new Map(machine.nodes.map((n) => [n.id, n]));
  const moving = new Set(ids);
  const inside = (n: Node): boolean => {
    const up = holder(n);
    return moving.has(n.id) || (up !== undefined && inside(nodes.get(up)!));
  };
  const moved = machine.nodes.filter(inside);
  for (const id of ids) {
    const n = nodes.get(id);
    if (!n || !('zone' in n)) return 'This block has no layer of its own';
    if (n.locked) return 'The statement is fixed';
    if (deckOf(decks, id) + delta < deckOf(decks, n.zone)) return 'This block is on the floor';
  }
  if (moved.some((n) => deckOf(decks, n.id) + delta > MAX_DECK)) return `Layer ${MAX_DECK} is the highest`;
  for (const n of moved) if (choosesDeck(n)) chosen[n.id] = deckOf(decks, n.id) + delta;
}

export const deckOf = (d: Decks, id: NodeId) => d.node.get(id) ?? 0;
export function portDeck(d: Decks, id: NodeId, p: Port) {
  const [key, up] = alias(id, p);
  return Math.min(MAX_DECK, Math.max((d.port.get(key) ?? 0), deckOf(d, id)) + up);
}
