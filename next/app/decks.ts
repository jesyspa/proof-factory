// Decks: the level each block, socket and input sits on. Everything that has
// a type has that type on the deck above it: a value that determines the type
// of something on deck n sits on deck n+1 or higher. Decks stack over the same
// floor; layout.ts places a block on deck 1 or higher over what it feeds.
import type { Elaboration } from '../elaborate.ts';
import { isZone, portKey } from '../graph.ts';
import type { Machine, NodeId, Port, Socket } from '../graph.ts';

export const MAX_DECK = 3;

export const portDeckKey = (node: NodeId, port: Port) => `${node}/${portKey(port)}`;

// Sockets whose value determines the type of something on the socket's deck:
// a port's type, the result type, a Match's motive and indices. An arrow's
// domain and codomain are parts of a type on the arrow's own deck.
const TYPING = new Set<Socket['kind']>(['type', 'resultType', 'motive', 'index']);
export const isTypingSocket = (s: Socket) => TYPING.has(s.kind);

export interface Decks {
  node: Map<NodeId, number>; // a block's base deck
  port: Map<string, number>; // a socket's or outlet's deck, by portDeckKey; the node's when absent
  max: number;
}

// A zone's `type:p` and `gap:p` sockets sit on the deck of port p.
const alias = (node: NodeId, p: Port) => (p.kind === 'type' || p.kind === 'gap' ? portDeckKey(node, { kind: 'port', port: p.port }) : portDeckKey(node, p));

export function assignDecks(machine: Machine, elab: Elaboration): Decks {
  const node = new Map<NodeId, number>();
  const port = new Map<string, number>();
  const bump = (m: Map<string, number>, key: string, level: number) => {
    const next = Math.min(MAX_DECK, level);
    if ((m.get(key) ?? 0) >= next) return false;
    m.set(key, next);
    return true;
  };
  const portDeck = (n: NodeId, p: Port) => Math.max(node.get(n) ?? 0, port.get(alias(n, p)) ?? 0);
  // Levels only rise and are capped, so this ends.
  for (let changed = true, rounds = 0; changed && rounds < 40; rounds++) {
    changed = false;
    for (const n of machine.nodes) {
      // A block inside a zone stands at least on the zone's deck; an arm on its Match's.
      const up = n.kind === 'machine' ? undefined : n.kind === 'arm' ? n.match : n.zone;
      if (up !== undefined) changed = bump(node, n.id, node.get(up) ?? 0) || changed;
      if (isZone(n)) for (const p of n.ports) changed = bump(port, portDeckKey(n.id, { kind: 'port', port: p.id }), node.get(n.id) ?? 0) || changed;
    }
    for (const m of elab.mentions) {
      const base = portDeck(m.node, m.port);
      for (const on of m.on) changed = bump(port, alias(m.node, on), base + 1) || changed;
    }
    for (const w of machine.wires) {
      const target = portDeck(w.to.node, w.to.port) + (isTypingSocket(w.to.port) ? 1 : 0);
      if (w.from.port.kind === 'out') changed = bump(node, w.from.node, target) || changed;
      else changed = bump(port, portDeckKey(w.from.node, w.from.port), target) || changed;
    }
  }
  // Record every port's deck, so readers need no fallback rule.
  for (const n of machine.nodes) {
    const base = node.get(n.id) ?? 0;
    node.set(n.id, base);
    for (const [k, v] of port) if (k.startsWith(`${n.id}/`)) port.set(k, Math.max(v, base));
  }
  let max = 0;
  for (const v of [...node.values(), ...port.values()]) max = Math.max(max, v);
  return { node, port, max };
}

export const deckOf = (d: Decks, id: NodeId) => d.node.get(id) ?? 0;
export const portDeck = (d: Decks, id: NodeId, p: Port) => Math.max(deckOf(d, id), d.port.get(alias(id, p)) ?? 0);
