// Decks: the level each block, socket and input sits on. Everything that has
// a type has that type on the deck above it: a value that determines the type
// of something on deck n sits on deck n+1 or higher.
import type { BoardAnalysis } from '../elaborate.ts';
import { isZone, portKey, samePort } from '../graph.ts';
import type { Machine, NodeId, Port, Socket } from '../graph.ts';

export const MAX_DECK = 3;
export type DeckMode = 'side' | 'terraces';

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

export function assignDecks(machine: Machine, elab: BoardAnalysis): Decks {
  const node = new Map<NodeId, number>();
  const port = new Map<string, number>();
  const bump = (m: Map<string, number>, key: string, level: number) => {
    const next = Math.min(MAX_DECK, level);
    if ((m.get(key) ?? 0) >= next) return false;
    m.set(key, next);
    return true;
  };
  const portDeck = (n: NodeId, p: Port) => Math.max(node.get(n) ?? 0, port.get(alias(n, p)) ?? 0);
  // Signature dependencies describe the inside of a block. Feeding an
  // ordinary argument (including a dependent index value) does not turn
  // its source into type machinery. Supplying an actual type does.
  const ordinaryInput = (id: NodeId, p: Socket) => p.kind === 'arg' &&
    elab.sockets.get(id)?.find((s) => samePort(s.socket, p))?.expected?.tag !== 'sort';
  const declared = new Set(machine.nodes.filter((n) => n.kind === 'const').map((n) => n.id));
  const mentions = elab.mentions.filter(({ node: id, port: p }) => {
    // Constant mentions come from the declaration, not from inference at
    // this use. A missing argument does not erase a declared dependency.
    if (declared.has(id)) return true;
    const type = p.kind === 'port' || p.kind === 'out'
      ? elab.outlets.get(id)?.find((o) => samePort(o.outlet, p))?.type
      : elab.sockets.get(id)?.find((s) => samePort(s.socket, p))?.expected;
    // An unknown type can carry earlier binders as metavariable arguments.
    // Those describe what it could depend on, not what it actually uses.
    return type !== undefined && !elab.metas.hasMeta(type);
  });
  // Levels only rise and are capped, so this ends.
  for (let changed = true; changed;) {
    changed = false;
    for (const n of machine.nodes) {
      // A block inside a zone stands at least on the zone's deck; an arm on its Match's.
      const up = n.kind === 'machine' ? undefined : n.kind === 'arm' ? n.match : n.zone;
      if (up !== undefined) changed = bump(node, n.id, node.get(up) ?? 0) || changed;
      if (isZone(n)) for (const p of n.ports) changed = bump(port, portDeckKey(n.id, { kind: 'port', port: p.id }), node.get(n.id) ?? 0) || changed;
    }
    for (const m of mentions) {
      const base = portDeck(m.node, m.port);
      for (const on of m.on) changed = bump(port, alias(m.node, on), base + 1) || changed;
    }
    const uses = new Map<string, number>();
    for (const { from, to } of machine.wires) {
      const base = node.get(to.node) ?? 0;
      const target = isTypingSocket(to.port) ? portDeck(to.node, to.port) + 1 : ordinaryInput(to.node, to.port) ? base : portDeck(to.node, to.port);
      // A shared term lives at its lowest use; a branch to a type socket
      // must not pull the whole producer chain off the value deck.
      const key = portDeckKey(from.node, from.port);
      uses.set(key, Math.min(uses.get(key) ?? Infinity, target));
    }
    for (const { from } of machine.wires) {
      const key = portDeckKey(from.node, from.port), target = uses.get(key)!;
      if (from.port.kind === 'out') changed = bump(node, from.node, target) || changed;
      else changed = bump(port, key, target) || changed;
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

// Open on the player's work, preferring the lower deck on ties.
export function openingDeck(machine: Machine, decks: Decks): number {
  const counts = Array<number>(decks.max + 1).fill(0);
  for (const n of machine.nodes) if (!n.locked && n.kind !== 'machine' && n.kind !== 'arm') counts[deckOf(decks, n.id)]++;
  return counts.indexOf(Math.max(...counts));
}

export const deckVisible = (deck: number, focus: number | null) => focus === null || deck <= focus;
export const deckOf = (d: Decks, id: NodeId) => d.node.get(id) ?? 0;
export const portDeck = (d: Decks, id: NodeId, p: Port) => Math.max(deckOf(d, id), d.port.get(alias(id, p)) ?? 0);
