// Shapes: square blocks for structure and constants, chamfered ones for
// constructors, plugs for sockets and outlets. Flat fills and hard edges.
import type { Palette } from './theme.ts';

const n = (v: number) => v.toFixed(1);

export const rect = (x: number, y: number, w: number, h: number, fill: string, extra = '') =>
  `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="${fill}"${extra}/>`;

// A box with its corners cut at 45 degrees by c.
export function chamfer(x: number, y: number, w: number, h: number, c: number, fill: string, stroke: string, extra = ''): string {
  const pts = [[x + c, y], [x + w - c, y], [x + w, y + c], [x + w, y + h - c], [x + w - c, y + h], [x + c, y + h], [x, y + h - c], [x, y + c]];
  return `<polygon points="${pts.map(([a, b]) => `${n(a)},${n(b)}`).join(' ')}" fill="${fill}" stroke="${stroke}" stroke-width="2.5"${extra}/>`;
}

export function box(x: number, y: number, w: number, h: number, fill: string, stroke: string, extra = ''): string {
  return `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="${fill}" stroke="${stroke}" stroke-width="2.5"${extra}/>`;
}

export type PlugState = 'open' | 'lit' | 'sealed' | 'error' | 'missing';

export const PLUG = 15;

// A socket: a square hole on the block's edge. Open takes a wire, lit has
// one, sealed is capped by a blueprint, error is a conflict.
export function socketPlug(x: number, y: number, state: PlugState, P: Palette, attrs: string): string {
  const fill = state === 'lit' ? P.tag[0] : state === 'sealed' ? P.blue : state === 'error' ? P.err : P.hole;
  const stroke = state === 'error' ? P.err : state === 'sealed' ? P.blueHi : P.out;
  const half = PLUG / 2;
  const inner = state === 'lit' ? rect(x - 3, y - 3, 6, 6, P.belt[0], ' pointer-events="none"') : state === 'missing' ? rect(x - 2, y - 2, 4, 4, P.build, ' pointer-events="none"') : '';
  return `<g ${attrs}>${rect(x - 14, y - 14, 28, 28, 'transparent')}${box(x - half, y - half, PLUG, PLUG, fill, stroke, ' pointer-events="none"')}${inner}</g>`;
}

// An outlet: a round plug a wire starts from.
export function outletPlug(x: number, y: number, P: Palette, attrs: string, active = false): string {
  return `<g ${attrs}>${rect(x - 14, y - 14, 28, 28, 'transparent')}<circle cx="${n(x)}" cy="${n(y)}" r="8" fill="${active ? P.select : P.belt[1]}" stroke="${P.out}" stroke-width="2.5" pointer-events="none"/><circle cx="${n(x)}" cy="${n(y)}" r="2.5" fill="${P.tag[0]}" pointer-events="none"/></g>`;
}

// Hatching for the extra wall of a blueprint.
export const defs = (P: Palette) => `<defs><pattern id="hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="8" height="8" fill="${P.blue}" opacity=".18"/><rect width="3" height="8" fill="${P.blue}" opacity=".75"/></pattern></defs>`;
