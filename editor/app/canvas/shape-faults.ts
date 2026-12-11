// What the board tests ask of terraced zones.
import { K } from './geometry.ts';
import type { Scene } from './scene.ts';

// Where terraced zones lose their shape: a floor against the wall, a step whose
// contents, with those above, stand far from its left wall, a wire rising above
// the layer it starts on, or one crossing the floor to the output.
export function shapeFaults({ nodes, byId, wires }: Scene): string[] {
  const faults: string[] = [];
  for (const v of nodes) {
    if (!v.steps) continue;
    const floor = v.floor!;
    if (floor.x <= v.x || floor.x + floor.w >= v.x + v.w || floor.y + floor.h >= v.y + v.h) faults.push(`${v.id} floor has no gutter`);
    // A wire from above the floor to the output keeps to the gutter until beside it.
    const output = v.plugs.find(q => q.tag?.result)?.pill;
    for (const { wire: { from, to }, path } of output && v.kind === 'machine' ? wires : []) {
      if (to.node !== v.id || to.port.kind !== 'result' && to.port.kind !== 'resultType' || (byId.get(from.node)!.layer <= v.layer)) continue;
      const crosses = path.some((p, i) => i && Math.min(p.y, path[i - 1].y) < output!.y - K.PAD / 2 && Math.max(p.y, path[i - 1].y) > floor.y
        && Math.max(p.x, path[i - 1].x) > floor.x && Math.min(p.x, path[i - 1].x) < floor.x + floor.w);
      if (crosses) faults.push(`${from.node} -> ${to.node} crosses the floor to the output`);
    }
    const kids = nodes.filter(n => n.holder === v.id);
    const ports = v.plugs.filter(q => q.outlet?.kind === 'port');
    v.steps.forEach((step, i) => {
      const xs = [...kids.filter(n => n.layer - v.layer > i).map(n => n.x), ...ports.filter(q => q.layer - v.layer > i).map(q => q.pill!.x)];
      // A level can reserve a step for the player's first block on it.
      if (!xs.length && step.w > 0 && kids.some(k => k.plugs.some(q => q.missing && q.layer - v.layer > i))) return;
      if (Math.min(...xs) - v.x > K.BAND + 4 * K.PAD) faults.push(`${v.id} layer ${i + 1} stands right of its wall`);
    });
    for (const { wire: { from, to }, path } of wires) {
      let part = byId.get(from.node);
      while (part && part !== v && part.holder !== v.id) part = byId.get(part.holder!);
      const { port } = from;
      const start = part !== v ? part : port.kind === 'port' ? ports.find(q => q.outlet?.kind === 'port' && q.outlet.port === port.port) : undefined;
      if (!start) continue;
      const rise = start.layer! - v.layer;
      const top = rise ? v.steps[rise - 1]?.y : v.floor!.y;
      if (top !== undefined && path.some(p => p.y < top - 0.5)) faults.push(`${from.node} -> ${to.node} rises above its layer`);
    }
  }
  return faults;
}
