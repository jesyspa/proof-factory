import type { Pt } from '../board.ts';
import { fittingBox, landingBox, socketTop, TYPE_FS } from '../ports.ts';
import type { Fitting } from '../ports.ts';
import { fade, rect, stub } from './kit.ts';
import type { Carry, Slot } from './kit.ts';
import { esc, fitBox } from './text.ts';
import type { Box } from './text.ts';
import type { Palette } from './theme.ts';

const NP = ' pointer-events="none"';
export const hostOf = ([top, hi, face]: readonly string[]) => ({ top, hi, face });
export const hitBox = (b: Box) => rect(b.x, b.y, b.w, b.h, 'transparent', ' data-plug-hit');

export function fittingHit(g: Fitting, attrs: string, art: string, title: string, name?: Box, intake = false) {
  return `<g ${attrs}><title>${esc(title)}</title>${hitBox(fittingBox(g))}${intake ? hitBox(landingBox(g)) : ''}${name ? hitBox(name) : ''}${art}</g>`;
}

export type MouthState = 'open' | 'neutral' | 'sealed' | 'error' | 'fixed';
export const typeHitBox = (g: Fitting): Box => ({ ...g.socket, y: g.socket.y - 7, h: g.socket.h + 7 });

// A flared receiver and a tapered nozzle mark opposite ends of a carrier.
// Their throat is at the same point used for snapping and routing.
export function mouthSvg(at: Pt, P: Palette, role: 'intake' | 'discharge', state: MouthState, collar: string,
  { side = false, small = false, carry }: { side?: boolean; small?: boolean; carry?: Carry } = {}) {
  if (state === 'fixed' || state === 'sealed') return '';
  const into = role === 'intake', edge = state === 'error' ? P.err : P.out;
  const d = into ? 'M-10,-11 L-5,0 V4 H5 V0 L10,-11' : 'M-7,-11 H7 V-5 L11,-2 V0 H-11 V-2 L-7,-5 Z';
  const fill = into ? P.hole : collar;
  const lip = into ? 'M-9,-10 H9' : 'M-9,-1 H9';
  const accent = state === 'error' ? P.err : into && state === 'open' ? P.open
    : carry === 'proof' ? P.pipe[0] : carry === 'data' ? P.belt[1] : carry === 'type' ? P.type : collar;
  return `<g transform="translate(${at.x} ${at.y})${side ? ' rotate(-90)' : ''}${small ? ' scale(.62)' : ''}"${NP}>`
    + `<path d="${d}" fill="${fill}" stroke="${edge}" stroke-width="2.5" stroke-linejoin="round"/>`
    + `<path d="${lip}" stroke="${accent}" stroke-width="2.5"/></g>`;
}

export const workingPlateExtra = (scale: number) => scale >= .35 ? Math.max(0, 15 / scale - 24) : 0;

export function fittingSvg(g: Fitting, P: Palette, o: {
  host: ReturnType<typeof hostOf>; type: string; scale: number; signature: number;
  role: 'intake' | 'discharge'; mouth: MouthState; carry?: Carry; slot?: Slot; quiet?: boolean; working?: boolean;
  paint?: (art: string) => string; paintSlot?: (art: string) => string;
}) {
  const { top: b, face: f, plate: p, socket: s } = g;
  const { mouth } = o;
  const bad = mouth === 'error', sealed = mouth === 'sealed';
  const x = g.at.x, edge = bad ? P.err : sealed ? P.blueHi : P.out;
  let out = f ? rect(f.x, f.y, f.w, f.h, o.host.face, ` stroke="${edge}" stroke-width="1.5"${NP}`) : '';
  out += rect(b.x, b.y, b.w, b.h, o.host.top, ` stroke="${edge}" stroke-width="${bad || sealed ? 2.5 : 1.5}"${NP}`)
    + rect(b.x + 1, b.y + 1, b.w - 2, 1.5, o.host.hi, NP);
  if (!f) out += rect(b.x + 1, b.y + b.h - 4, b.w - 2, 3, P.shadow, NP);
  const paint = o.paint ?? ((art: string) => art);
  out = paint(out);
  const slot = o.slot;
  if (slot === 'open' || slot === 'wired' || slot === 'error') {
    let art = rect(s.x, s.y, s.w, s.h, P.hole, ` stroke="${P.out}" stroke-width="1.5"${NP}`);
    if (slot !== 'open') art += stub(socketTop(g).x, s.y, s.y + s.h / 2 + 2, 'type', P, slot === 'error');
    art += mouthSvg(socketTop(g), P, 'intake', slot === 'wired' ? 'neutral' : slot, o.host.hi, { small: true, carry: slot === 'wired' ? 'type' : undefined });
    out += (o.paintSlot ?? paint)(art);
  }
  const cap = sealed ? rect(x - 10, b.y - 4, 20, 7, P.blue, ` stroke="${P.out}" stroke-width="1.5"${NP}`) : '';
  out += paint(cap + mouthSvg(g.at, P, o.role, mouth, o.host.hi, { carry: o.carry }));
  // A working plate can use the depth of the front beneath it. Keep the
  // upstream mouth clear, and leave tiny overviews to the focused view.
  const compact = o.working && o.scale >= .35 && o.signature < 1;
  const extra = compact ? workingPlateExtra(o.scale) : 0;
  const y = p.y - (o.role === 'discharge' ? extra : 0), h = p.h + extra;
  const label = { x: p.x + 2, y: y - 1, w: p.w - 4, h: h + 1 };
  const type = compact ? o.type.replace(/ → /g, '→') : o.type;
  return out + paint(fade(compact ? 1 : o.signature, `<g class="type-tag">${rect(p.x, y, p.w, h, P.tag[0], ` stroke="${edge}" stroke-width="1.5"${compact ? '' : NP}${o.quiet ? ' opacity=".7"' : ''}`)}${fitBox(type, label, { scale: o.scale, fill: bad ? P.err : P.tag[1], face: 'sans', anchor: 'middle', maxPx: TYPE_FS * o.scale, fillH: 1.05 })}</g>`));
}
