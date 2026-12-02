// Zone walls, terraces, the blueprint enclosure, Build's plot and the Match's bands.
import { n, rect } from './kit.ts';
import { fitBox } from './text.ts';
import type { Palette } from './theme.ts';

export interface Frame { x: number; y: number; w: number; h: number }
const NP = ' pointer-events="none"';

// A horizontal wall: plain grey, a highlight on top, and on a wall that faces
// into the hall a darker south face along its lower edge.
function wallH(x: number, y: number, w: number, h: number, P: Palette, face: boolean): string {
  return rect(x, y, w, h, P.wall[0], NP) + rect(x, y + 1.5, w, 2, P.wall[1], NP)
    + (face ? rect(x, y + h - 8, w, 6, P.wall[2], NP) + rect(x, y + h - 2, w, 2, P.out, NP) : '');
}

// A zone: tiled floor, a thick top wall where the inputs enter, side walls,
// and a bottom wall the result leaves through.
export function zoneWalls(f: Frame, deck: number, P: Palette, topH: number, bottomH: number, side: number, attrs: string, selected: boolean, error: boolean): string {
  const stroke = error ? P.err : selected ? P.select : P.out;
  const { x, y, w, h } = f;
  return `<g ${attrs}>`
    + rect(x, y, w, h, `url(#tiles${Math.min(2, deck)})`)
    + wallH(x, y, w, topH, P, true)
    + rect(x, y + topH, side, h - topH - bottomH, P.wall[0], NP) + rect(x + side - 3, y + topH, 3, h - topH - bottomH, P.wall[2], NP)
    + rect(x + w - side, y + topH, side, h - topH - bottomH, P.wall[0], NP) + rect(x + w - side, y + topH, 2, h - topH - bottomH, P.wall[1], NP)
    + wallH(x, y + h - bottomH, w, bottomH, P, false) + rect(x + side, y + h - bottomH, w - 2 * side, 2, P.out, NP)
    + `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="none" stroke="${stroke}" stroke-width="${selected || error ? 4 : 2.5}"${NP}/>`
    + `</g>`;
}

// A terrace: a raised step of a higher deck, a lighter floor with a step face
// along its lower and right edges, where the lower deck's inputs enter.
export function terrace(f: Frame, deck: number, P: Palette, tiled: boolean): string {
  const { x, y, w, h } = f;
  const shade = Math.min(2, deck);
  return rect(x, y, w, h, tiled ? `url(#tiles${shade})` : P.floor[shade], NP)
    + rect(x, y + h - 12, w, 12, P.cliff[0], NP) + rect(x, y + h - 12, w, 1.5, P.out, NP) + rect(x, y + h - 5, w, 3, P.cliff[1], NP) + rect(x, y + h, w, 4, P.shadow, NP)
    + rect(x + w, y, 2, h, P.out, NP) + rect(x + w + 2, y, 5, h, P.cliff[0], NP) + rect(x + w + 7, y, 4, h, P.shadow, NP);
}

// A blueprint is an enclosure: an extra blue hatched wall around the zone or
// block, with posts at its corners, that cuts the inside off from the floor.
export const ENCLOSURE = 14;
export function enclosure(f: Frame, P: Palette): string {
  const t = ENCLOSURE, x = f.x - t, y = f.y - t, w = f.w + 2 * t, h = f.h + 2 * t;
  const post = (px: number, py: number) => rect(px - 3, py - 3, t + 6, t + 6, P.out, NP) + rect(px - 1, py - 1, t + 2, t + 2, P.blue, NP) + rect(px + 2, py + 2, t - 4, t - 4, P.blueHi, NP);
  return `<path d="M${n(x)},${n(y)} h${n(w)} v${n(h)} h${n(-w)} Z M${n(f.x)},${n(f.y)} v${n(f.h)} h${n(f.w)} v${n(-f.h)} Z" fill="url(#hatch)" fill-rule="evenodd" stroke="${P.out}" stroke-width="2.5"${NP}/>`
    + `<rect x="${n(x - 4)}" y="${n(y - 4)}" width="${n(w + 8)}" height="${n(h + 8)}" fill="none" stroke="${P.blue}" stroke-width="2" stroke-dasharray="10 6"${NP}/>`
    + post(x, y) + post(x + w - t, y) + post(x, y + h - t) + post(x + w - t, y + h - t);
}

// The end of a blueprint zone's result: a blue stopper in the enclosure, so
// the result is seen to stop at the wall and not to leave.
export const stopper = (x: number, y: number, P: Palette) => rect(x - 12, y, 24, ENCLOSURE - 2, P.out, NP) + rect(x - 10, y + 2, 20, ENCLOSURE - 6, P.blue, NP);

// Build's site is painted onto the floor; only its stakes and sign stand up.
export function buildPlot(f: Frame, P: Palette, error: boolean): string {
  const { x, y, w, h } = f;
  return rect(x, y, w, h, 'url(#build-ground)', error ? ` stroke="${P.err}" stroke-width="3"` : '');
}

export function buildStakes(f: Frame, P: Palette, scale: number): string {
  const { x, y, w, h } = f;
  const post = (px: number, py: number) => rect(px + 2, py + 4, 11, 12, P.shadow, NP)
    + rect(px, py, 10, 13, P.out, NP) + rect(px + 1, py + 1, 8, 7, P.build, NP)
    + rect(px + 1, py + 8, 8, 4, P.plate[0], NP);
  const sign = { x: x + 12, y: y + h - 18, w: 52, h: 18 };
  return post(x, y) + post(x + w - 10, y) + post(x, y + h - 13) + post(x + w - 10, y + h - 13)
    + rect(sign.x + 8, y + h - 4, 4, 8, P.out, NP) + rect(sign.x + sign.w - 12, y + h - 4, 4, 8, P.out, NP)
    + rect(sign.x, sign.y, sign.w, sign.h, P.build, ` stroke="${P.out}" stroke-width="1.5"${NP}`)
    + fitBox('Build', { ...sign, x: sign.x + 3, w: sign.w - 6 }, { scale, fill: '#211b13', face: 'sans', anchor: 'middle', maxSize: 14.5, fillH: 0.9 });
}

// A Match: a dispatch band on top and a collect band below, recessed slabs
// with ribs. The scrutinee enters a covered sorter; channels run from it to
// the top of every arm, and from every arm's bottom to the outlet.
export function matchBands(f: Frame, band: number, collect: number, P: Palette, sorter: { x: number; y: number }, arms: Frame[], out: { x: number; y: number } | undefined): string {
  const { x, y, w, h } = f;
  const slab = (sy: number, sh: number) => {
    let s = rect(x + 2, sy, w - 4, sh, P.wall[2], NP) + rect(x + 2, sy, w - 4, 2, P.out, NP);
    for (let rx = x + 14; rx < x + w - 8; rx += 16) s += rect(rx, sy + 4, 1.5, sh - 8, P.shadow, NP);
    return s;
  };
  let out_ = slab(y + 2, band - 4) + slab(y + h - collect, collect - 2);
  const chan = (d: string) => `<path d="${d}" fill="none" stroke="${P.out}" stroke-width="9" stroke-linejoin="round"${NP}/><path d="${d}" fill="none" stroke="${P.belt[0]}" stroke-width="5.5" stroke-linejoin="round"${NP}/>`;
  const cy = y + band - 14, oy = y + h - collect / 2;
  for (const a of arms) {
    const ax = a.x + a.w / 2;
    out_ += chan(`M${n(sorter.x)},${n(cy)} H${n(ax)} V${n(a.y + 4)}`);
    if (out) out_ += chan(`M${n(ax)},${n(a.y + a.h - 4)} V${n(oy)} H${n(out.x)} V${n(out.y)}`);
  }
  out_ += rect(sorter.x - 20, sorter.y, 40, 26, P.out, NP) + rect(sorter.x - 18, sorter.y + 2, 36, 22, P.mach[0], NP) + rect(sorter.x - 18, sorter.y + 2, 36, 2, P.mach[1], NP) + rect(sorter.x - 18, sorter.y + 18, 36, 6, P.mach[2], NP);
  return out_;
}
