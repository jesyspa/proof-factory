// Zone walls and the blueprint enclosure.
import { rect } from './kit.ts';
import type { Palette } from './theme.ts';

export interface Frame { x: number; y: number; w: number; h: number }

// A zone's walls: a dark outline, a thick top wall where the inputs enter, a
// thick bottom wall the result leaves through, the floor inside.
export function zoneWalls(f: Frame, floor: string, P: Palette, topH: number, bottomH: number, attrs: string, selected: boolean, error: boolean): string {
  const stroke = error ? P.err : selected ? P.select : P.out;
  return `<g ${attrs}>`
    + `<rect x="${f.x}" y="${f.y}" width="${f.w}" height="${f.h}" fill="${floor}" stroke="${stroke}" stroke-width="${selected || error ? 4 : 3}"/>`
    + rect(f.x, f.y, f.w, topH, P.wall[0], ` stroke="${P.out}" stroke-width="2"`)
    + rect(f.x + 1, f.y + 1, f.w - 2, 4, P.wall[1])
    + rect(f.x, f.y + f.h - bottomH, f.w, bottomH, P.wall[0], ` stroke="${P.out}" stroke-width="2"`)
    + `</g>`;
}

// A blueprint is an enclosure: a hatched extra wall around the block.
export function enclosure(f: Frame, P: Palette): string {
  const t = 9;
  return `<rect x="${f.x - t}" y="${f.y - t}" width="${f.w + 2 * t}" height="${f.h + 2 * t}" fill="url(#hatch)" stroke="${P.blue}" stroke-width="2.5" pointer-events="none"/>`;
}

// The terrace face a port on a higher deck steps in from.
export function terraceStep(x: number, y: number, w: number, h: number, P: Palette): string {
  return rect(x, y, w, h, P.wall[2], ` stroke="${P.out}" stroke-width="1.5" pointer-events="none"`);
}
