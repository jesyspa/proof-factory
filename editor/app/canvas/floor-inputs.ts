import { portKey } from '../../graph.ts';
import type { NodeId, Socket, Wire } from '../../graph.ts';

// Read a dependency tree in socket order, starting at its result. A Build
// takes its function on the left, before the subtrees feeding its arguments.
function socketOrder(p: Socket) {
  switch (p.kind) {
    case 'fn': case 'scrutinee': case 'domain': return 0;
    case 'arg': return 1 + p.index;
    case 'codomain': case 'motive': return 1;
    default: return 0;
  }
}

function usedInputs(root: NodeId, inputs: Set<string>, wires: readonly Wire[], loose: readonly NodeId[] = []) {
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
    for (const { from } of edges ?? []) {
      if (from.port.kind !== 'port') visit(from.node);
      else if (from.node === root && inputs.has(portKey(from.port))) order.add(portKey(from.port));
    }
  };
  visit(root);
  for (const id of loose) visit(id);
  return [...order];
}

export function floorInputOrder(root: NodeId, keys: string[], wires: readonly Wire[], loose: readonly NodeId[], reference?: readonly Wire[]) {
  if (keys.length < 2) return keys;
  const inputs = new Set(keys);
  const starting = usedInputs(root, inputs, wires, loose);
  if (!reference) return [...new Set([...starting, ...keys])];
  const order = [...new Set([...usedInputs(root, inputs, reference), ...keys])];
  // The reference fills holes in the plan, but cannot override the work
  // already on the floor. Keep the reference slots for the remaining inputs.
  const wired = new Set(starting);
  let i = 0;
  return order.map(key => wired.has(key) ? starting[i++] : key);
}
