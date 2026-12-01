// Keep the statement and everything that can feed the result. Wires read
// backwards; a Match also reads every arm, and a node needs its enclosing
// zones for scope. Keep every inbound wire, including conflicting ones.
export function resultGraph(graph, root) {
  if (!root) return graph;
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const upstream = new Map();
  const edge = (to, from) => {
    if (!upstream.has(to)) upstream.set(to, []);
    upstream.get(to).push(from);
  };
  for (const w of graph.wires) edge(w.to.node, w.from.node);
  for (const n of graph.nodes) {
    if (n.kind === 'arm') {
      edge(n.match, n.id);
      edge(n.id, n.match);
    } else if (n.zone !== undefined) edge(n.id, n.zone);
  }
  const needed = new Set([root.id]);
  for (const id of needed) for (const from of upstream.get(id) ?? []) {
    if (nodes.has(from)) needed.add(from);
  }
  if (needed.size === graph.nodes.length) return graph;
  return { ...graph, nodes: graph.nodes.filter((n) => needed.has(n.id)), wires: graph.wires.filter((w) => needed.has(w.to.node)) };
}
