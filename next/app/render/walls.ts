// Zone walls, terraces, the blueprint enclosure, Build's plot and the Match's bands.
import { castShadow, n, rect, SOUTH } from './kit.ts';
import { fitBox } from './text.ts';
import type { Palette } from './theme.ts';

export interface Frame { x: number; y: number; w: number; h: number }
const NP = ' pointer-events="none"';

// A horizontal wall: plain grey, a highlight on top, and on a wall that faces
// into the hall a darker south face along its lower edge.
function wallH(x: number, y: number, w: number, h: number, P: Palette, face: boolean): string {
  const depth = Math.min(SOUTH, h / 2);
  const lip = y + h - (face ? depth : Math.min(7, depth));
  let out = rect(x, y, w, h, P.wall[0], NP) + rect(x + 1, y + 1.5, w - 2, 2, P.wall[1], NP)
    + rect(x, lip, w, y + h - lip, P.wall[2], NP) + rect(x, lip - 2, w, 2, P.wall[1], NP);
  const panels = Math.max(1, Math.round(w / 162));
  for (let i = 1; i < panels; i++) {
    const joint = x + Math.round(i * w / panels);
    out += rect(joint, y + 1, 1.5, h - 2, P.wall[2], NP) + rect(joint + 1.5, y + 2, 1, lip - y - 2, P.wall[1], NP)
      + rect(joint - 1, lip, 3, y + h - lip, P.out, ` opacity=".4"${NP}`);
  }
  return out;
}

// A zone: tiled floor, a thick top wall where the inputs enter, side walls,
// and a bottom wall the result leaves through.
export function zoneWalls(f: Frame, deck: number, P: Palette, topH: number, bottomH: number, side: number, attrs: string, selected: boolean, error: boolean): string {
  const stroke = error ? P.err : selected ? P.select : P.out;
  const { x, y, w, h } = f;
  return `<g ${attrs}>`
    + castShadow(f, P) + rect(x, y, w, h, `url(#tiles${Math.min(2, deck)})`)
    + castShadow({ x: x + side, y, w: w - 2 * side - 4, h: topH }, P)
    + castShadow({ x, y: y + topH, w: side, h: h - topH - bottomH }, P)
    + wallH(x, y, w, topH, P, true)
    + rect(x, y + topH, side, h - topH - bottomH, P.wall[0], NP) + rect(x + side - 3, y + topH, 3, h - topH - bottomH, P.wall[2], NP)
    + rect(x + w - side, y + topH, side, h - topH - bottomH, P.wall[0], NP) + rect(x + w - side, y + topH, 2, h - topH - bottomH, P.wall[1], NP)
    + sideJoints(x, y + topH, w, h - topH - bottomH, side, P)
    + wallH(x, y + h - bottomH, w, bottomH, P, false) + rect(x + side, y + h - bottomH, w - 2 * side, 2, P.out, NP)
    + `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="none" stroke="${stroke}" stroke-width="${selected || error ? 4 : 2.5}"${NP}/>`
    + `</g>`;
}

function sideJoints(x: number, y: number, w: number, h: number, side: number, P: Palette): string {
  const panels = Math.max(1, Math.round(h / 162));
  let out = '';
  for (let i = 1; i < panels; i++) {
    const joint = y + Math.round(i * h / panels);
    for (const sx of [x, x + w - side]) out += rect(sx + 1, joint, side - 2, 2, P.wall[2], NP) + rect(sx + 1, joint + 2, side - 2, 1, P.wall[1], NP);
  }
  return out;
}

// A terrace: a raised step of a higher deck, a lighter floor with a step face
// along its lower and right edges, where the lower deck's inputs enter.
export function terrace(f: Frame, deck: number, P: Palette, tiled: boolean): string {
  const { x, y, w, h } = f;
  const shade = Math.min(2, deck);
  return `<g>${castShadow(f, P)}</g>` + rect(x, y, w, h, tiled ? `url(#tiles${shade})` : P.floor[shade], NP)
    + rect(x, y + h - 12, w, 12, P.cliff[0], NP) + rect(x, y + h - 12, w, 1.5, P.out, NP) + rect(x, y + h - 5, w, 3, P.cliff[1], NP)
    + rect(x + w, y, 2, h, P.out, NP) + rect(x + w + 2, y, 5, h, P.cliff[0], NP);
}

// A single blue enclosure separates a blueprint from the surrounding floor.
export const ENCLOSURE = 14;
export function enclosure(f: Frame, P: Palette): string {
  const t = ENCLOSURE, x = f.x - t, y = f.y - t, w = f.w + 2 * t, h = f.h + 2 * t;
  return castShadow({ x, y, w, h }, P)
    + `<path d="M${n(x)},${n(y)} h${n(w)} v${n(h)} h${n(-w)} Z M${n(f.x)},${n(f.y)} v${n(f.h)} h${n(f.w)} v${n(-f.h)} Z" fill="${P.blue}" fill-rule="evenodd" stroke="${P.out}" stroke-width="2"${NP}/>`
    + rect(x + 2, y + 2, w - 4, 2, P.blueHi, NP) + rect(x + 2, y + 4, 2, h - 7, P.blueHi, NP)
    + rect(x + 1, y + h - 4, w - 2, 3, P.shadow, NP)
    + [x + t / 2, x + w - t / 2].flatMap(cx => [y + t / 2, y + h - t / 2].map(cy => `<circle cx="${cx}" cy="${cy}" r="2.5" fill="${P.out}"${NP}/>`)).join('');
}

// The end of a blueprint zone's result: a blue stopper in the enclosure, so
// the result is seen to stop at the wall and not to leave.
export const stopper = (x: number, y: number, P: Palette) => rect(x - 12, y, 24, ENCLOSURE - 2, P.out, NP) + rect(x - 10, y + 2, 20, ENCLOSURE - 6, P.blue, NP);

// Build's site is painted onto the floor; only its stakes and sign stand up.
export function buildPlot(f: Frame, P: Palette, error: boolean): string {
  const { x, y, w, h } = f;
  const rail = (ry: number) => rect(x + 5, ry, w - 10, 4, P.wall[2], NP) + rect(x + 5, ry, w - 10, 1, P.mach[1], NP);
  return rect(x, y, w, h, 'url(#build-ground)', error ? ` stroke="${P.err}" stroke-width="3"` : '') + rail(y + 3) + rail(y + h - 9);
}

export function buildStakes(f: Frame, P: Palette, scale: number, vacant: boolean, outlet?: Frame): string {
  const { x, y, w, h } = f;
  const post = (px: number, py: number) => rect(px + 2, py + 4, 11, 12, P.shadow, NP)
    + rect(px, py, 10, 13, P.out, NP) + rect(px + 1, py + 1, 8, 7, P.mach[1], NP)
    + rect(px + 1, py + 8, 8, 4, P.mach[2], NP) + rect(px + 3, py + 3, 4, 3, P.out, NP);
  const signW = vacant ? Math.min(w - 26, Math.max(70, 54 / scale)) : 52;
  const signH = vacant ? Math.min(h - 12, Math.max(22, 19 / scale)) : 18;
  const sign = { x: x + 12, y: y + h - signH, w: signW, h: signH };
  if (outlet && outlet.x < sign.x + sign.w + 3) sign.y = outlet.y - sign.h - 3;
  return post(x, y) + post(x + w - 10, y) + post(x, y + h - 13) + post(x + w - 10, y + h - 13)
    + rect(sign.x + 8, sign.y + 14, 4, 8, P.out, NP) + rect(sign.x + sign.w - 12, sign.y + 14, 4, 8, P.out, NP)
    + rect(sign.x, sign.y, sign.w, sign.h, P.plate[0], ` stroke="${P.out}" stroke-width="1.5"${NP}`)
    + fitBox('Build', { ...sign, x: sign.x + 3, w: sign.w - 6 }, { scale, fill: P.plate[1], face: 'sans', anchor: 'middle', maxSize: 14.5, fillH: 0.9 });
}

// A Match: a dispatch band on top and a collect band below, recessed slabs
// with ribs. The scrutinee enters a covered sorter; channels run from it to
// the top of every arm, and from every arm's bottom to the outlet.
export function matchBands(f: Frame, band: number, collect: number, P: Palette, sorter: { x: number; y: number }, arms: Frame[], out: { x: number; y: number } | undefined): string {
  const { x, y, w, h } = f;
  const slab = (sy: number, sh: number) => {
    let s = rect(x + 2, sy, w - 4, sh, P.wall[2], NP) + rect(x + 2, sy, w - 4, 2, P.out, NP);
    for (let rx = x + 14; rx < x + w - 8; rx += 48) s += rect(rx, sy + 4, 2, sh - 8, P.shadow, NP) + rect(rx + 2, sy + 4, 1, sh - 8, P.wall[0], NP);
    return s;
  };
  let out_ = slab(y + 2, band - 4) + slab(y + h - collect, collect - 2);
  const chan = (d: string) => `<path d="${d}" fill="none" stroke="${P.out}" stroke-width="9" stroke-linejoin="round"${NP}/><path d="${d}" fill="none" stroke="${P.mach[0]}" stroke-width="5.5" stroke-linejoin="round"${NP}/>`;
  out_ += chan(`M${n(sorter.x)},${n(y)} V${n(sorter.y + 20)}`);
  const cy = y + band - 14, oy = y + h - collect / 2;
  for (const a of arms) {
    const ax = a.x + a.w / 2;
    out_ += chan(`M${n(sorter.x)},${n(cy)} H${n(ax)} V${n(a.y + 4)}`);
    if (out) out_ += chan(`M${n(ax)},${n(a.y + a.h - 4)} V${n(oy)} H${n(out.x)} V${n(out.y)}`);
  }
  out_ += rect(sorter.x - 20, sorter.y, 40, 26, P.out, NP) + rect(sorter.x - 18, sorter.y + 2, 36, 22, P.mach[0], NP) + rect(sorter.x - 18, sorter.y + 2, 36, 2, P.mach[1], NP) + rect(sorter.x - 18, sorter.y + 18, 36, 6, P.mach[2], NP);
  // A pair of guide rollers carries the feed into the dispatch channel.
  for (const dx of [-8, 8]) {
    out_ += `<circle cx="${sorter.x + dx}" cy="${sorter.y + 10}" r="6" fill="${P.mach[1]}" stroke="${P.out}" stroke-width="2"${NP}/>`
      + rect(sorter.x + dx - 2, sorter.y + 8, 4, 4, P.mach[2], NP);
  }
  return out_;
}
