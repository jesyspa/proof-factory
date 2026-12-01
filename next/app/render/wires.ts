// Wires. A belt carries a value and shows its direction with chevrons; a
// pipe carries a type and is dashed.
import type { Pt, WireView } from '../layout.ts';
import { fitText } from './text.ts';
import type { Palette } from './theme.ts';

const TYPE_SOCKETS = new Set(['type', 'resultType', 'domain', 'codomain', 'motive', 'index']);
export const isPipe = (w: WireView) => TYPE_SOCKETS.has(w.wire.to.port.kind);

const n = (v: number) => v.toFixed(1);

export function curve(a: Pt, b: Pt): { d: string; at: (t: number) => { p: Pt; angle: number } } {
  const dx = Math.max(46, Math.abs(b.x - a.x) / 2);
  const c1 = { x: a.x + dx, y: a.y }, c2 = { x: b.x - dx, y: b.y };
  const at = (t: number) => {
    const u = 1 - t;
    const p = { x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x, y: u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y };
    const d = { x: 3 * u * u * (c1.x - a.x) + 6 * u * t * (c2.x - c1.x) + 3 * t * t * (b.x - c2.x), y: 3 * u * u * (c1.y - a.y) + 6 * u * t * (c2.y - c1.y) + 3 * t * t * (b.y - c2.y) };
    return { p, angle: Math.atan2(d.y, d.x) };
  };
  return { d: `M${n(a.x)},${n(a.y)} C${n(c1.x)},${n(c1.y)} ${n(c2.x)},${n(c2.y)} ${n(b.x)},${n(b.y)}`, at };
}

export interface WireStyle { scale: number; opacity: number; grey: boolean; interactive: boolean; selected: boolean; detail: boolean; floorShadow: boolean }

// A docked joint: a short straight tunnel with the type on its left.
function tunnel(w: WireView, P: Palette, s: WireStyle): string {
  const mid = (w.from.x + w.to.x) / 2;
  const d = `M${n(w.from.x)},${n(w.from.y)} L${n(mid)},${n(w.from.y)} L${n(mid)},${n(w.to.y)} L${n(w.to.x)},${n(w.to.y)}`;
  const colour = w.error ? P.err : s.grey ? P.grey : P.belt[1];
  const label = w.type ? fitText(w.type, w.from.x + 4, Math.min(w.from.y, w.to.y) - 14, 120, { size: 13, scale: s.scale, fill: w.error ? P.err : P.type }) : '';
  return `<g opacity="${s.opacity}" data-docked="${w.wire.id}"${s.interactive ? '' : ' pointer-events="none"'}>`
    + `<path d="${d}" fill="none" stroke="transparent" stroke-width="22" data-wire="${w.wire.id}"/>`
    + (s.selected ? `<path d="${d}" fill="none" stroke="${P.select}" stroke-width="18" stroke-linecap="round" pointer-events="none"/>` : '')
    + `<path d="${d}" fill="none" stroke="${P.out}" stroke-width="14" stroke-linecap="round" pointer-events="none"/>`
    + `<path d="${d}" fill="none" stroke="${colour}" stroke-width="9" stroke-linecap="round" pointer-events="none"/>${label}</g>`;
}

export function drawWire(w: WireView, P: Palette, s: WireStyle): string {
  if (w.wire.docked) return tunnel(w, P, s);
  const { d, at } = curve(w.from, w.to);
  const pipe = isPipe(w);
  const colour = w.error ? P.err : s.grey ? P.grey : pipe ? P.pipe[0] : P.belt[0];
  const width = pipe ? 4 : 6;
  const attrs = `data-wire="${w.wire.id}"`;
  let out = '';
  // A run on a higher deck casts its shadow on the floor below, so it reads
  // as passing over this floor, not as leaving it.
  if (s.floorShadow) out += `<path d="${d}" transform="translate(7 9)" fill="none" stroke="${P.shadow}" stroke-width="${width + 2}" stroke-linecap="round" pointer-events="none"/>`;
  out += `<g opacity="${s.opacity}"${s.interactive ? '' : ' pointer-events="none"'}>`;
  out += `<path d="${d}" fill="none" stroke="transparent" stroke-width="22" ${attrs}/>`;
  if (s.selected) out += `<path d="${d}" fill="none" stroke="${P.select}" stroke-width="${width + 6}" stroke-linecap="round" pointer-events="none"/>`;
  out += `<path d="${d}" fill="none" stroke="${P.out}" stroke-width="${width + 3}" stroke-linecap="round" pointer-events="none"/>`;
  out += `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linecap="round"${pipe ? ' stroke-dasharray="14 7"' : ''} pointer-events="none"/>`;
  if (s.detail && !pipe) {
    const len = Math.hypot(w.to.x - w.from.x, w.to.y - w.from.y);
    const marks = Math.max(1, Math.min(4, Math.floor(len / 140)));
    for (let i = 1; i <= marks; i++) {
      const { p, angle } = at(i / (marks + 1));
      out += `<path d="M-5,-5 L3,0 L-5,5" transform="translate(${n(p.x)} ${n(p.y)}) rotate(${n(angle * 180 / Math.PI)})" fill="none" stroke="${P.tag[0]}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" opacity=".8" pointer-events="none"/>`;
    }
  }
  if (w.error) {
    const { p } = at(0.5);
    out += `<g transform="translate(${n(p.x)} ${n(p.y)})" pointer-events="none"><circle r="10" fill="${P.err}" stroke="${P.out}" stroke-width="2"/><path d="M-4,-4 L4,4 M4,-4 L-4,4" stroke="#fff" stroke-width="2.5"/></g>`;
  }
  return `${out}</g>`;
}
