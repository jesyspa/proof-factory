// The range filters interaction, not geometry. The renderer still gets the
// full scene so it can show obscured layers in place.
import type { NodeId } from '../../graph.ts';
import type { Part, Scene, WireView } from './scene.ts';

export interface Range { lower: number; upper: number }
export const shows = (range: Range, layer: number) => layer >= range.lower && layer <= range.upper;

// Every part, plug and wire stands on its own layer and is obscured by that
// alone, never by what it is drawn over or attached to. A part on a hidden
// layer stays in the scene for the plugs on it that are shown.
export function visibleScene(full: Scene, range: Range): Scene {
  const nodes: Part[] = [];
  const byId = new Map<NodeId, Part>();
  for (const part of full.nodes) {
    const plugs = part.plugs.filter(q => shows(range, q.layer));
    if (part.holder !== undefined && !shows(range, part.layer) && !plugs.length) continue;
    const visible = plugs.length === part.plugs.length ? part : { ...part, plugs };
    nodes.push(visible);
    byId.set(part.id, visible);
  }
  return { ...full, nodes, byId, range, full, wires: full.wires.filter(w => shows(range, w.info.layer)) };
}

export const shadeOf = (range: Range, layer: number) => layer > range.upper ? 'above' : layer < range.lower ? 'below' : '';
export const partShade = (scene: Scene, part: Part) => shadeOf(scene.range, part.layer);
export const wireShade = (scene: Scene, w: WireView) => shadeOf(scene.range, w.info.layer);
