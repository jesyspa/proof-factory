// Zone walls and the blueprint enclosure.
import { rect } from './kit.ts';
import type { Palette } from './theme.ts';

export interface Frame { x: number; y: number; w: number; h: number }

// A zone's walls: a dark outline, a wall band at the top, the floor inside.
export function zoneWalls(f: Frame, floor: string, P: Palette, headerH: number, columnW: number, attrs: string, selected: boolean, error: boolean): string {
  const stroke = error ? P.err : selected ? P.select : P.out;
  return `<g ${attrs}>`
    + `<rect x="${f.x}" y="${f.y}" width="${f.w}" height="${f.h}" fill="${floor}" stroke="${stroke}" stroke-width="${selected || error ? 4 : 3}"/>`
    + rect(f.x, f.y, f.w, headerH, P.wall[0], ` stroke="${P.out}" stroke-width="2"`)
    + rect(f.x + 1, f.y + 1, f.w - 2, 4, P.wall[1])
    + rect(f.x, f.y + headerH, columnW, f.h - headerH, P.mach[2], ' opacity=".35"')
    + rect(f.x + columnW - 1.5, f.y + headerH, 3, f.h - headerH, P.out, ' opacity=".5"')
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
