import { fittingBox, landingBox, TYPE_FS } from '../ports.ts';
import type { Fitting } from '../ports.ts';
import { fade, rect, stub } from './kit.ts';
import type { Carry, Slot } from './kit.ts';
import { esc, fitBox } from './text.ts';
import type { Box } from './text.ts';
import type { Palette } from './theme.ts';

const NP = ' pointer-events="none"';
export const hostOf = ([top, hi, face]: readonly string[]) => ({ top, hi, face });
export const hitBox = (b: Box) => rect(b.x, b.y, b.w, b.h, 'transparent', ' data-plug-hit');

export function fittingHit(g: Fitting, attrs: string, art: string, title: string, name?: Box) {
  const b = fittingBox(g);
  return `<g ${attrs}><title>${esc(title)}</title>${hitBox(b)}${!g.face ? hitBox(landingBox(g)) : ''}${name ? hitBox(name) : ''}${art}</g>`;
}

export type MouthState = 'open' | 'neutral' | 'sealed' | 'error';

export function fittingSvg(g: Fitting, P: Palette, o: {
  host: ReturnType<typeof hostOf>; type: string; scale: number; signature: number;
  mouth: MouthState; carry?: Carry; slot?: Slot; quiet?: boolean;
}) {
  const { top: b, face: f, plate: p, socket: s } = g;
  const { mouth } = o;
  const bad = mouth === 'error', sealed = mouth === 'sealed', open = mouth === 'open';
  const x = g.at.x, edge = bad ? P.err : sealed ? P.blueHi : P.out;
  let out = '';
  if (f) {
    out += rect(f.x, f.y, f.w, f.h, o.host.face, ` stroke="${edge}" stroke-width="1.5"${NP}`)
      + rect(x - 11, f.y + 2, 22, f.h - 2, P.hole, NP);
    if (open) out += rect(x - 11, f.y + 2, 22, 2.5, P.open, NP);
    if (o.carry) out += stub(x, f.y + 4, g.at.y + 1, o.carry, P, bad);
  } else if (open) {
    const d = `M${x - 9},${b.y - 1} v-13 h18 v13 M${x - 4},${b.y - 9} l4,4 4,-4`;
    out += `<path d="${d}" fill="none" stroke="${P.out}" stroke-width="4.5"${NP}/>`
      + `<path d="${d}" fill="none" stroke="${P.open}" stroke-width="2.5"${NP}/>`;
  }
  out += rect(b.x, b.y, b.w, b.h, o.host.top, ` stroke="${edge}" stroke-width="${bad || sealed ? 2.5 : 1.5}"${NP}`)
    + rect(b.x + 1, b.y + 1, b.w - 2, 1.5, o.host.hi, NP);
  if (!f) out += rect(b.x + 1, b.y + b.h - 4, b.w - 2, 3, P.shadow, NP);
  if (sealed) out += rect(x - 9, b.y + 1, 18, 4, P.blue, NP);
  const slot = o.slot ?? 'fixed';
  out += rect(s.x, s.y, s.w, s.h, slot === 'fixed' ? o.host.hi : P.hole, ` stroke="${P.out}" stroke-width="1.5"${NP}`);
  if (slot === 'fixed') out += rect(s.x + 2, s.y + 2, s.w - 4, s.h - 5, o.host.top, NP);
  if (slot === 'wired' || slot === 'error') out += stub(s.x + s.w / 2, s.y, s.y + s.h / 2 + 2, 'type', P, slot === 'error');
  if (slot === 'open') out += rect(s.x + 3, s.y + s.h - 4, s.w - 6, 2, P.open, NP);
  const label = { x: p.x + 5, y: p.y - 1, w: p.w - 10, h: p.h + 1 };
  return out + fade(o.signature, `<g class="type-tag">${rect(p.x, p.y, p.w, p.h, P.tag[0], ` stroke="${edge}" stroke-width="1.5"${NP}${o.quiet ? ' opacity=".7"' : ''}`)}${fitBox(o.type, label, { scale: o.scale, fill: bad ? P.err : P.tag[1], face: 'sans', anchor: 'middle', maxPx: TYPE_FS * o.scale, fillH: 1.05 })}</g>`);
}
