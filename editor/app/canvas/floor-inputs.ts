import { portKey } from '../../graph.ts';
import type { Machine, NodeId, Socket, Wire } from '../../graph.ts';

// Read a dependency tree in socket order, starting at its result. A Build
// takes its function on the left, before the subtrees feeding its arguments.
// A Match takes what its first arm captures on the left, over that arm's
// gutter, then its scrutinee, then what the other arms capture.
function socketOrder(p: Socket) {
  switch (p.kind) {
    case 'fn': case 'scrutinee': case 'domain': return 0;
    case 'arg': return 1 + p.index;
    case 'codomain': case 'motive': return 1;
    default: return 0;
  }
}

function usedInputs(root: NodeId, inputs: Set<string>, wires: readonly Wire[], loose: readonly NodeId[] = [], nodes: Machine['nodes'] = []) {
  const incoming = new Map<NodeId, Wire[]>();
  for (const w of wires) {
    if (w.to.port.kind === 'type' || w.to.port.kind === 'resultType' ||
      (w.to.node === root && w.to.port.kind !== 'result')) continue;
    if (!incoming.has(w.to.node)) incoming.set(w.to.node, []);
    incoming.get(w.to.node)!.push(w);
  }
  const seen = new Set<NodeId>(), order = new Set<string>();
  const visit = (id: NodeId) => {
    if (seen.has(id)) return;
    seen.add(id);
    const edges = incoming.get(id);
    edges?.sort((a, b) => socketOrder(a.to.port) - socketOrder(b.to.port));
    const [first, ...others] = nodes.flatMap(n => n.kind === 'arm' && n.match === id ? [n.id] : []);
    if (first !== undefined) visit(first);
    for (const { from } of edges ?? []) {
      if (from.port.kind !== 'port') visit(from.node);
      else if (from.node === root && inputs.has(portKey(from.port))) order.add(portKey(from.port));
    }
    others.forEach(visit);
  };
  visit(root);
  for (const id of loose) visit(id);
  return [...order];
}

// Inputs of one type are told apart by name alone, so they keep the order the
// statement gives them, whatever slots the wiring picks for that type.
function asDeclared(order: string[], keys: string[], type: (key: string) => string) {
  const declared = Map.groupBy(keys, type);
  return order.map(key => declared.get(type(key))!.shift()!);
}

export function floorInputOrder(root: NodeId, keys: string[], board: Pick<Machine, 'nodes' | 'wires'>, loose: readonly NodeId[], reference?: Pick<Machine, 'nodes' | 'wires'>, type: (key: string) => string = key => key) {
  if (keys.length < 2) return keys;
  const inputs = new Set(keys);
  const starting = usedInputs(root, inputs, board.wires, loose, board.nodes);
  if (!reference) return asDeclared([...new Set([...starting, ...keys])], keys, type);
  const order = [...new Set([...usedInputs(root, inputs, reference.wires, [], reference.nodes), ...keys])];
  // The reference fills holes in the plan, but cannot override the work
  // already on the floor. Keep the reference slots for the remaining inputs.
  const wired = new Set(starting);
  let i = 0;
  return asDeclared(order.map(key => wired.has(key) ? starting[i++] : key), keys, type);
}
