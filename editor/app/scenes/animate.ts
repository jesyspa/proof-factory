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

// The steps of a run: one per wire on the floor, after everything its source
// waits for. None runs on an `idle` wire.
export function stepRuns(scene: Scene, idle: ReadonlySet<string> = new Set()): { wire: WireView; step: number; last: boolean }[] {
  const root = scene.nodes[0].id;
  const wires = scene.wires.filter((w) => w.info.layer === 0 && w.info.carries !== 'type' && !idle.has(w.wire.id));
  // What has to arrive before a wire's source hands anything out: an arm and a
  // λ's inputs wait on what enters them, a Match on its arms too.
  const awaited = ({ node, port }: WireView['wire']['from']) => {
    const view = scene.byId.get(node);
    if (view?.kind === 'arm') return wires.filter((w) => w.wire.to.node === view.holder && w.wire.to.port.kind === 'scrutinee');
    return wires.filter(({ wire: { to } }) => to.node === node ? view?.kind !== 'lambda' || port.kind !== 'port' || to.port.kind === 'gap'
      : view?.kind === 'match' && to.port.kind === 'result' && scene.byId.get(to.node)?.holder === node);
  };
  const stepOf = (from: WireView['wire']['from'], seen: ReadonlySet<NodeId>): number => from.node === root || seen.has(from.node) ? 0
    : Math.max(0, ...awaited(from).map((w) => 1 + stepOf(w.wire.from, new Set([...seen, from.node]))));
  return wires.map((wire) => ({ wire, step: stepOf(wire.wire.from, new Set()), last: wire.wire.to.node === root && wire.wire.to.port.kind === 'result' }));
}

// Each wire on the floor lights up in its step, one after another, and the
// last one outlines the output.
function steps(scene: Scene, P: Palette, idle?: ReadonlySet<string>) {
  return stepRuns(scene, idle).map(({ wire, step, last }) => {
    const delay = START + step * RUN;
    const d = 'M' + wire.path.map((p) => `${n(p.x)} ${n(p.y)}`).join('L');
    let s = `<path class="scene-lit" d="${d}" fill="none" stroke="${P.belt}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" style="${timed(delay)}"/>`;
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
  // The values on what the seal covers go with it: on its wires, and on the
  // ports behind it.
  const covered = (key: string) => {
    if (folded.has(key)) return true;
    const [node, port] = key.split('|');
    return port !== undefined && within(node) && !(port === 'out' && zones.some((z) => z.id === node));
  };
  return { markup, folded, covered };
}

// Each value pops up as its wire lights; one on a wire that takes no step is
// there from the start.
export function valueRuns(scene: Scene, values: ReadonlyMap<string, string>, P: Palette, idle?: ReadonlySet<string>) {
  const steps = new Map(stepRuns(scene, idle).map(({ wire, step }) => [wire.wire.id, step]));
  const room = valueRoom(scene), ports = portValueTags(scene, values, P, room);
  return ports + scene.wires.map((w) => {
    const value = values.get(w.wire.id), step = steps.get(w.wire.id);
    if (value === undefined) return '';
    const tag = valueTag(w, scene, value, P, room);
    return step === undefined ? tag : `<g class="scene-value" style="${timed(START + (step + .5) * RUN, .4)}">${tag}</g>`;
  }).join('');
}

export const overlay = (play: NonNullable<SceneBoard['play']>, scene: Scene, P: Palette, idle?: ReadonlySet<string>) =>
  play === 'seal' ? seal(scene, P) : { markup: steps(scene, P, idle), folded: new Set<string>(), covered: () => false };
