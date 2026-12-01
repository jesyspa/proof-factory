// Decks: the level each block and input sits on. A value that determines the
// type of something on deck n sits on deck n+1 or higher. The decks are the
// only thing this decides; where a block sits on the floor does not depend on
// its deck.
import type { Elaboration } from '../elaborate.ts';
import { portKey } from '../graph.ts';
import type { Machine, NodeId, Port, Socket } from '../graph.ts';

export const MAX_DECK = 3;

export const portDeckKey = (node: NodeId, port: Port) => `${node}/${portKey(port)}`;

// Sockets that take a type or a type-level value.
const TYPE_SOCKETS = new Set<Socket['kind']>(['type', 'resultType', 'domain', 'codomain', 'motive', 'index']);

export interface Decks {
  node: Map<NodeId, number>;
  port: Map<string, number>;
  max: number;
}

export function assignDecks(machine: Machine, elab: Elaboration): Decks {
  const port = new Map<string, number>();
  const node = new Map<NodeId, number>();
  const bump = (m: Map<string, number>, key: string, level: number) => {
    const next = Math.min(MAX_DECK, level);
    if ((m.get(key) ?? 0) >= next) return false;
    m.set(key, next);
    return true;
  };
  // Repeat until nothing rises; levels only rise and are capped, so it ends.
  for (let changed = true, rounds = 0; changed && rounds < 20; rounds++) {
    changed = false;
    for (const m of elab.mentions) {
      const base = port.get(portDeckKey(m.node, m.port)) ?? 0;
      for (const on of m.on) changed = bump(port, portDeckKey(m.node, on), base + 1) || changed;
    }
    for (const w of machine.wires) {
      const target = node.get(w.to.node) ?? 0;
      const typeLevel = TYPE_SOCKETS.has(w.to.port.kind) ? target + 1 : target;
      const key = portDeckKey(w.from.node, w.from.port);
      const sourceNode = w.from.port.kind === 'port' ? undefined : w.from.node;
      if (sourceNode) changed = bump(node as unknown as Map<string, number>, sourceNode, typeLevel) || changed;
      else changed = bump(port, key, Math.max(typeLevel, port.get(key) ?? 0)) || changed;
    }
  }
  let max = 0;
  for (const v of [...node.values(), ...port.values()]) max = Math.max(max, v);
  return { node, port, max };
}

// The deck a block is drawn on when decks are in focus.
export const deckOf = (d: Decks, id: NodeId) => d.node.get(id) ?? 0;
