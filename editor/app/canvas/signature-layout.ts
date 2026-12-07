import type { Pt, Rect } from '../board.ts';
import { textW } from './geometry.ts';
import { remember, routeAround, wireWidth } from './routing.ts';
import type { Track } from './routing.ts';

export interface Expression {
  text: string;
  uses: number[];
  ports: number[]; // where this expression supplies a type; the last port is the result
}

interface Lead { at: Pt; side: 'top' | 'bottom' | 'left' }
export interface ChartWire { path: Pt[]; kind: 'type' | 'data' }
const EDGE = 8, GAP = 22, CHIP = 25;
export const CHART_HEIGHT = 90;
// The tags' feet and the walls' layer sections cover the top of the chart.
// Sources and every turn stay below it.
export const TOP = 9;
const chipWidth = (e: Expression) => Math.max(34, textW(e.text) + 18, e.uses.length * 14 + 10);
export const chartWidth = (expressions: Expression[]) =>
  2 * EDGE + expressions.reduce((w, e) => w + chipWidth(e) + GAP, 0);

export function layoutSignature(expressions: Expression[], direct: [from: number, to: number][], inputX: number[], socketX: number[], width: number, height: number, resultY?: number) {
  const values: Lead[] = inputX.map(x => ({ at: { x, y: TOP }, side: 'bottom' }));
  const types: Lead[] = socketX.map((x, i) => i === inputX.length
    ? resultY === undefined ? { at: { x, y: height }, side: 'top' } : { at: { x: width, y: resultY }, side: 'left' } : { at: { x, y: TOP }, side: 'bottom' });
  const positions = expressions.map(e => {
    const w = chipWidth(e);
    const middle = e.ports.map(i => socketX[i]).reduce((a, b) => a + b, 0) / e.ports.length;
    return { e, box: { x: middle - w / 2, y: (height - CHIP) / 2 + TOP, w, h: CHIP } };
  }).sort((a, b) => a.box.x + a.box.w / 2 - b.box.x - b.box.w / 2);
  for (let i = 0, left = EDGE; i < positions.length; i++) {
    const { box } = positions[i];
    const even = (i + 1) * width / (positions.length + 1) - box.w / 2;
    box.x = Math.max((box.x + even) / 2, left);
    left = box.x + box.w + GAP;
  }
  for (let i = positions.length - 1, right = width - EDGE; i >= 0; i--) {
    const { box } = positions[i];
    box.x = Math.min(box.x, right - box.w);
    right = box.x - GAP;
  }
  const boundary = (y: number): Rect => ({ x: 0, y, w: width, h: 0 });
  const tracks: Track[] = [], wires: ChartWire[] = [];
  const connect = (a: Lead, b: Lead, kind: ChartWire['kind'], block?: Rect) => {
    const stroke = wireWidth(kind);
    const obstacles = positions.map(({ box }) => ({ box, terminal: box === block ? kind === 'type' ? a : b : undefined }));
    // These small blocks on the rim enforce a straight lead before the first turn.
    for (const q of [a, b]) {
      if (q.at.y === TOP || q.at.y === height) obstacles.push({ box: { x: q.at.x - 2, w: 4, y: q.at.y === TOP ? TOP : height - 12, h: 12 }, terminal: q });
      else if (q.at.x === width) obstacles.push({ box: { x: width - 12, w: 12, y: q.at.y - 2, h: 4 }, terminal: q });
    }
    obstacles.push({ box: boundary(TOP), terminal: undefined }, { box: boundary(height), terminal: undefined });
    const path = routeAround(a, b, stroke, obstacles, tracks, { x: 0, y: TOP, w: width, h: height - TOP });
    if (!path || path.some(p => p.x < 0 || p.x > width || p.y < TOP || p.y > height)) return false;
    // A type socket's wire carries on up to the wall, where its terminal takes over.
    wires.push({ path: kind === 'type' && b.at.y === TOP ? [...path.slice(0, -1), { x: b.at.x, y: 0 }] : path, kind });
    tracks.push(...remember(path, stroke, a));
    return true;
  };
  const blocks = positions.map(({ e, box }) => ({
    box, text: e.text, uses: e.uses, ports: e.ports,
    inputs: e.uses.map((_, i): Lead => ({ at: { x: box.x + (i + 1) * box.w / (e.uses.length + 1), y: box.y }, side: 'top' })),
    output: { at: { x: box.x + box.w / 2, y: box.y + box.h }, side: 'bottom' } satisfies Lead,
  }));
  for (const block of blocks) for (const i of block.ports)
    if (!connect(block.output, types[i], 'type', block.box)) return;
  for (const [from, to] of direct) if (!connect(values[from], types[to], 'type')) return;
  for (const { box, uses, inputs } of blocks) for (const [i, arg] of uses.entries())
    if (!connect(values[arg], inputs[i], 'data', box)) return;
  return { blocks, wires, values: values.filter((_, i) => direct.some(([from]) => from === i) || expressions.some(e => e.uses.includes(i))) };
}
