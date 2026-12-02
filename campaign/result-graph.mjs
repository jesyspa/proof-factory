// @ts-check
// Keep the statement and everything that can feed the result. Wires read
// backwards; a Match also reads every arm, and a node needs its enclosing
// zones for scope. Keep every inbound wire, including conflicting ones.
/**
 * @template {{
 *   nodes: readonly { id: string, kind: string, zone?: string, match?: string }[],
 *   wires: readonly { from: { node: string }, to: { node: string } }[],
 * }} G
 * @param {G} graph @param {{ id: string } | undefined} root @returns {G}
 */
export function resultGraph(graph, root) {
  if (!root) return graph;
  const nodes = new Set(graph.nodes.map((n) => n.id));
  /** @type {Map<string, string[]>} */
  const upstream = new Map();
  /** @param {string} to @param {string} from */
  const edge = (to, from) => {
    const list = upstream.get(to);
    if (list) list.push(from);
    else upstream.set(to, [from]);
  };
  for (const w of graph.wires) edge(w.to.node, w.from.node);
  for (const n of graph.nodes) {
    if (n.kind === 'arm') {
      if (n.match === undefined) continue;
      edge(n.match, n.id);
      edge(n.id, n.match);
    } else if (n.zone !== undefined) edge(n.id, n.zone);
  }
  const needed = new Set([root.id]);
  for (const id of needed) for (const from of upstream.get(id) ?? []) {
    if (nodes.has(from)) needed.add(from);
  }
  if (needed.size === graph.nodes.length) return graph;
  const nodesKept = graph.nodes.filter((n) => needed.has(n.id));
  const wiresKept = graph.wires.filter((w) => needed.has(w.to.node));
  // The filtered lists keep the element types of G's lists.
  return /** @type {G} */ ({ ...graph, nodes: nodesKept, wires: wiresKept });
}
