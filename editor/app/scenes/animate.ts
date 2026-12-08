// What a beat's `play` draws over its board. No DOM here: the editor's
// styles do the moving.
import type { SceneBoard } from '../../../campaign/schema.mjs';
import type { NodeId } from '../../graph.ts';
import { K } from '../canvas/geometry.ts';
import { drawSheet, label, portValueTags, SANS, valueRoom, valueTag } from '../canvas/render.ts';
import type { Scene, WireView } from '../canvas/scene.ts';
import type { Palette } from '../canvas/theme.ts';

const RUN = 1.1, START = .4; // seconds

const n = (v: number) => +v.toFixed(1);
const timed = (delay: number, run = RUN) => `--delay:${n(delay)}s;--run:${run}s`;

// The crates' journeys: one along each wire on the floor, leaving a block once
// everything has reached it.
export function crateRuns(scene: Scene): { wire: WireView; step: number; last: boolean }[] {
  const root = scene.nodes[0].id;
  const wires = scene.wires.filter((w) => w.info.layer === 0 && w.info.carries !== 'type');
  const stepOf = (from: NodeId, seen: ReadonlySet<NodeId>): number => from === root || seen.has(from) ? 0
    : Math.max(0, ...wires.filter((w) => w.wire.to.node === from).map((w) => 1 + stepOf(w.wire.from.node, new Set([...seen, from]))));
  return wires.map((wire) => ({ wire, step: stepOf(wire.wire.from.node, new Set()), last: wire.wire.to.node === root && wire.wire.to.port.kind === 'result' }));
}

function crates(scene: Scene, P: Palette) {
  const crate = `<rect x="-11" y="-8" width="22" height="16" rx="2" fill="${P.ctor}" stroke="${P.ctorEdge}" stroke-width="1.8"/>` +
    `<path d="M-11 -3H11M-4 -8V8M4 -8V8" stroke="${P.ctorEdge}" opacity=".6"/>`;
  return crateRuns(scene).map(({ wire, step, last }) => {
    const delay = START + step * RUN;
    const d = 'M' + wire.path.map((p) => `${n(p.x)} ${n(p.y)}`).join('L');
    let s = `<g class="scene-crate${last ? '' : ' passing'}" style="offset-path:path('${d}');${timed(delay)}">${crate}</g>`;
    const order = last && scene.nodes[0].plugs.find((q) => q.tag?.result)?.pill;
    if (order) s = `<rect class="scene-arrived" style="${timed(delay + RUN, .4)}" x="${n(order.x - 4)}" y="${n(order.y - 4)}" width="${n(order.w + 8)}" height="${n(order.h + 8)}" rx="5" fill="none" stroke="${P.belt}" stroke-width="3"/>${s}`;
    return s;
  }).join('');
}

// Each λ zone on the floor closes into a block where its output leaves,
// taking the wires into it along. A blueprint keeps a sheet under the block.
function seal(scene: Scene, P: Palette) {
  const root = scene.nodes[0].id;
  const zones = scene.nodes.filter((v) => v.kind === 'lambda' && v.holder === root);
  const within = (id: NodeId | undefined): boolean => id !== undefined && (zones.some((z) => z.id === id) || within(scene.byId.get(id)?.holder));
  const folded = new Set(scene.wires.filter((w) => within(w.wire.to.node)).map((w) => w.wire.id));
  const markup = zones.map((zone) => {
    const out = zone.plugs.find((q) => q.outlet?.kind === 'out')!;
    const area = zone.sheet ?? zone;
    const top = Math.min(area.y, ...zone.plugs.flatMap((q) => q.pill ? [q.pill.y] : []));
    const w = K.BW + 24, h = 2 * K.BH;
    const x = zone.sheet ? out.pill!.x - K.SHEET - w : out.at.x - w / 2;
    const y = zone.sheet ? out.at.y - h / 2 : zone.y + zone.h - h;
    const sheet = zone.sheet ? drawSheet({ ...zone, sheet: { x: x - K.SHEET, y: y - K.SHEET, w: w + 2 * K.SHEET, h: h + 2 * K.SHEET } }, { P, selected: null }) : '';
    return `<g class="scene-seal" data-sealed="${n(x)} ${n(y)} ${n(w)} ${h}" style="${timed(START + .5, .8)}">` +
      `<rect x="${n(area.x - 3)}" y="${n(top - 3)}" width="${n(area.w + 6)}" height="${n(area.y + area.h - top + 5)}" fill="${P.floor[0]}"/>` +
      sheet + `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${h}" rx="3" fill="${P.lambda}" stroke="${P.lambdaEdge}" stroke-width="2.5"/>` +
      label(zone.title, x + w / 2, y + h / 2, w, { fill: P.text, font: SANS, size: 13, weight: 750, anchor: 'middle' }) + '</g>';
  }).join('');
  return { markup, folded };
}

// Each value appears as its crate passes the middle of the wire; one on a wire
// no crate runs along is there from the start.
export function valueRuns(scene: Scene, values: ReadonlyMap<string, string>, P: Palette) {
  const steps = new Map(crateRuns(scene).map(({ wire, step }) => [wire.wire.id, step]));
  const room = valueRoom(scene), ports = portValueTags(scene, values, P, room);
  return ports + scene.wires.map((w) => {
    const value = values.get(w.wire.id), step = steps.get(w.wire.id);
    if (value === undefined) return '';
    const tag = valueTag(w, scene, value, P, room);
    return step === undefined ? tag : `<g class="scene-arrived" style="${timed(START + (step + .5) * RUN, .3)}">${tag}</g>`;
  }).join('');
}

export const overlay = (play: NonNullable<SceneBoard['play']>, scene: Scene, P: Palette) =>
  play === 'seal' ? seal(scene, P) : { markup: crates(scene, P), folded: new Set<string>() };
