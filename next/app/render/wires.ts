// Wires, drawn along their routed orthogonal paths. A belt carries a value and
// shows its direction with chevrons; a pipe carries a type and is dashed.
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

// An orthogonal path with its corners rounded, and the point and heading at a
// fraction of its length.
export function polyline(pts: Pt[]): { d: string; at: (t: number) => { p: Pt; angle: number } } {
  const R = 10;
  let d = `M${n(pts[0].x)},${n(pts[0].y)}`;
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i], q = pts[i + 1];
    if (!q) { d += ` L${n(p.x)},${n(p.y)}`; break; }
    const a = pts[i - 1];
    const r = Math.min(R, Math.hypot(p.x - a.x, p.y - a.y) / 2, Math.hypot(q.x - p.x, q.y - p.y) / 2);
    const ux = Math.sign(p.x - a.x), uy = Math.sign(p.y - a.y), vx = Math.sign(q.x - p.x), vy = Math.sign(q.y - p.y);
    d += ` L${n(p.x - ux * r)},${n(p.y - uy * r)} Q${n(p.x)},${n(p.y)} ${n(p.x + vx * r)},${n(p.y + vy * r)}`;
  }
  const lens = pts.slice(1).map((p, i) => Math.hypot(p.x - pts[i].x, p.y - pts[i].y));
  const total = lens.reduce((a, b) => a + b, 0);
  const at = (t: number) => {
    let k = t * total;
    for (let i = 0; i < lens.length; i++) {
      if (k <= lens[i] || i === lens.length - 1) {
        const a = pts[i], b = pts[i + 1], f = lens[i] ? Math.min(1, k / lens[i]) : 0;
        return { p: { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }, angle: Math.atan2(b.y - a.y, b.x - a.x) };
      }
      k -= lens[i];
    }
    return { p: pts[0], angle: 0 };
  };
  return { d, at };
}

export interface WireStyle { scale: number; opacity: number; grey: boolean; interactive: boolean; selected: boolean; detail: boolean; floorShadow: boolean }

// A docked joint: a short straight tunnel with the type on its left.
function tunnel(w: WireView, P: Palette, s: WireStyle): string {
  const { d } = polyline(w.path);
  const colour = w.error ? P.err : s.grey ? P.grey : P.belt[1];
  const label = w.type ? fitText(w.type, Math.min(w.from.x, w.to.x) - 128, (w.from.y + w.to.y) / 2, 120, { size: 13, scale: s.scale, fill: w.error ? P.err : P.type }) : '';
  return `<g opacity="${s.opacity}" data-docked="${w.wire.id}"${s.interactive ? '' : ' pointer-events="none"'}>`
    + `<path d="${d}" fill="none" stroke="transparent" stroke-width="22" data-wire="${w.wire.id}"/>`
    + (s.selected ? `<path d="${d}" fill="none" stroke="${P.select}" stroke-width="18" stroke-linecap="round" pointer-events="none"/>` : '')
    + `<path d="${d}" fill="none" stroke="${P.out}" stroke-width="14" stroke-linecap="round" pointer-events="none"/>`
    + `<path d="${d}" fill="none" stroke="${colour}" stroke-width="9" stroke-linecap="round" pointer-events="none"/>${label}</g>`;
}

export function drawWire(w: WireView, P: Palette, s: WireStyle): string {
  if (w.wire.docked) return tunnel(w, P, s);
  const { d, at } = polyline(w.path);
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
    const len = w.path.slice(1).reduce((a, p, i) => a + Math.abs(p.x - w.path[i].x) + Math.abs(p.y - w.path[i].y), 0);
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
