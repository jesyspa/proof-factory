export function resultGraph<G extends {
  nodes: readonly { id: string; kind: string; zone?: string; match?: string }[];
  wires: readonly { from: { node: string }; to: { node: string } }[];
}>(graph: G, root: { id: string } | undefined): G;
