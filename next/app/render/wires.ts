// Wires along their routed orthogonal paths. Their texture says what they
// carry: a proof rides a pipe (smooth, with collars), data a belt (slats),
// a type a thin dashed line. Belts and pipes show their direction with faint
// chevrons. A run above the floor stands on posts and casts a shadow there.
import type { Pt, WireView } from '../layout.ts';
import { fade, n, post, rect, WIDTH } from './kit.ts';
import { rise } from '../project.ts';
import type { Palette } from './theme.ts';
import type { DeckPaint } from './height.ts';

const NP = ' pointer-events="none"';

// A bezier for the wire being drawn by the player.
export function curve(a: Pt, b: Pt): { d: string } {
  const dy = Math.max(46, Math.abs(b.y - a.y) / 2);
  return { d: `M${n(a.x)},${n(a.y)} C${n(a.x)},${n(a.y + dy)} ${n(b.x)},${n(b.y - dy)} ${n(b.x)},${n(b.y)}` };
}

// An orthogonal path with its corners rounded, and the point and heading at a
// distance along it.
export function polyline(pts: Pt[]): { d: string; total: number; at: (k: number) => { p: Pt; angle: number } } {
  const R = 12;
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
  const at = (k: number) => {
    for (let i = 0; i < lens.length; i++) {
      if (k <= lens[i] || i === lens.length - 1) {
        const a = pts[i], b = pts[i + 1], f = lens[i] ? Math.min(1, k / lens[i]) : 0;
        return { p: { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }, angle: Math.atan2(b.y - a.y, b.x - a.x) };
      }
      k -= lens[i];
    }
    return { p: pts[0], angle: 0 };
  };
  return { d, total, at };
}

export interface WireStyle {
  interactive: boolean; selected: boolean;
  detail: number; // visibility of texture and chevrons
  runs: Run[]; // its runs above the floor
  paint: DeckPaint;
}

// A straight run some decks above the floor, and where its posts stand.
export interface Run { a: Pt; b: Pt; lift: number; posts: Pt[] }

const stroke = (d: string, colour: string, width: number, extra = '') => `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${n(width)}" stroke-linejoin="round"${extra}${NP}/>`;

// The shadows of raised runs on the floor, down to `bottom`.
export function wireShadow(runs: Run[], { carries: kind, deck }: WireView, bottom: number, P: Palette, paint: DeckPaint): string {
  let out = '';
  for (const { a, b, lift } of runs) {
    const y0 = Math.min(bottom, a.y + rise(lift)), y1 = Math.min(bottom, b.y + rise(lift));
    if (y0 < bottom || y1 < bottom) out += paint.at(deck - lift, `<path d="M${n(a.x + 8)},${n(y0)} L${n(b.x + 8)},${n(y1)}" stroke="${P.shadow}" stroke-width="${kind === 'type' ? 3 : WIDTH[kind] + 3}"${NP}/>`);
  }
  return out;
}

// Faint chevrons along the run, pointing downstream.
function chevrons(path: ReturnType<typeof polyline>, half: number, colour: string, opacity: number): string {
  const marks = Math.max(1, Math.floor(path.total / 70));
  let out = '';
  for (let i = 1; i <= marks; i++) {
    const k = (i * path.total) / (marks + 1);
    if (k < 18 || path.total - k < 18) continue;
    const { p, angle } = path.at(k);
    const s = half - 1.5;
    out += `<path d="M${n(-s * 0.7)},${n(-s)} L${n(s * 0.5)},0 L${n(-s * 0.7)},${n(s)}" transform="translate(${n(p.x)} ${n(p.y)}) rotate(${n(angle * 180 / Math.PI)})" fill="none" stroke="${colour}" stroke-width="2" stroke-linecap="square" opacity="${opacity}"${NP}/>`;
  }
  return out;
}

export const isSeam = (w: WireView) => w.docked;

// A docked joint: a short covered tunnel between the outlet and the socket,
// with a hood at each end.
function tunnel(w: WireView, P: Palette, s: WireStyle): string {
  const a = { x: 0, y: 0 }, b = { x: 0, y: Math.hypot(w.to.x - w.from.x, w.to.y - w.from.y) };
  const transform = `translate(${n(w.from.x)} ${n(w.from.y)})${w.wire.to.port.kind === 'fn' ? ' rotate(-90)' : ''}`;
  // The tunnel reaches a little into both faces it joins.
  const d = `M${n(a.x)},${n(a.y - 6)} L${n(a.x)},${n((a.y + b.y) / 2)} L${n(b.x)},${n((a.y + b.y) / 2)} L${n(b.x)},${n(b.y + 10)}`;
  const hood = (p: Pt) => rect(p.x - 21, p.y - 6, 42, 12, P.out, NP) + rect(p.x - 19, p.y - 4, 38, 8, P.wall[0], NP) + rect(p.x - 19, p.y - 4, 38, 2, P.wall[1], NP);
  const edge = w.error ? P.err : s.selected ? P.select : P.out;
  return `<g transform="${transform}" data-docked="${w.wire.id}"${s.interactive ? '' : NP}>`
    + `<path d="${d}" fill="none" stroke="transparent" stroke-width="30" data-wire="${w.wire.id}"/>`
    + s.paint.at(w.deck, stroke(d, edge, 32, ' stroke-linecap="butt"') + stroke(d, P.wall[2], 28, ' stroke-linecap="butt"')
    + stroke(d, P.hole, 12, ' stroke-linecap="butt"') + hood({ x: a.x, y: a.y }) + hood({ x: b.x, y: b.y })) + '</g>';
}

export function drawWire(w: WireView, P: Palette, s: WireStyle): string {
  if (isSeam(w)) return tunnel(w, P, s);
  const path = polyline(w.path);
  const { d } = path;
  const kind = w.carries;
  const width = WIDTH[kind];
  const edge = w.error ? P.err : P.out;
  let out = '';
  for (const { lift, posts } of s.runs) for (const p of posts) {
    out += s.paint.bands(w.deck, lift, p.y, { ...p, w: 0, h: rise(lift) }, post(p.x, p.y, p.y + rise(lift), P, kind === 'type' ? 3 : 5));
  }
  out += `<g class="carrier"${s.interactive ? '' : NP}>`;
  out += `<path d="${d}" fill="none" stroke="transparent" stroke-width="${w.wall ? 16 : 22}" data-wire="${w.wire.id}"/>`;
  out += stroke(d, P.select, width + (w.wall && kind === 'type' ? 11 : 8), ` stroke-linecap="round"${s.selected ? '' : ' class="wire-trace"'}`);
  let art = '';
  if (kind === 'type') {
    if (w.wall) art += stroke(d, P.out, 8, ' stroke-linecap="round"') + stroke(d, P.floor[1], 5);
    art += stroke(d, w.error ? P.err : P.type, width, ' stroke-dasharray="8 5"');
  } else {
    art += stroke(d, edge, width + 3);
    if (kind === 'proof') {
      art += stroke(d, P.pipe[0], width);
      if (s.detail) art += fade(s.detail, stroke(d, P.pipe[1], 2.5) + stroke(d, P.pipe[2], width, ' stroke-dasharray="2.5 30"') + chevrons(path, width / 2, P.pipe[2], 0.8));
    } else {
      art += stroke(d, P.belt[0], width);
      if (s.detail) art += fade(s.detail, stroke(d, P.belt[1], width - 3, ' stroke-dasharray="2 4"') + chevrons(path, width / 2, P.tag[0], 0.55));
    }
  }
  if (w.drop && kind !== 'type') {
    // A collar where it turns down.
    const y = w.to.y - rise(w.drop) - 8;
    art += rect(w.to.x - width / 2 - 4, y, width + 8, 7, edge, NP) + rect(w.to.x - width / 2 - 2, y + 1.5, width + 4, 4, P.wall[0], NP);
  }
  if (w.drop) {
    const xs = w.path.map(p => p.x), ys = w.path.map(p => p.y);
    const x = Math.min(...xs), y = Math.min(...ys);
    const box = { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
    const axis = w.wire.to.port.kind === 'fn' ? 'x' : 'y';
    out += s.paint.bands(w.deck, w.drop, w.to[axis] - rise(w.drop), box, art,
      { axis, cross: axis === 'y' ? w.to.x : w.to.y, radius: width / 2 + 5 });
  } else out += s.paint.at(w.deck, art);
  if (w.error) {
    const { p } = path.at(path.total / 2);
    out += `<g transform="translate(${n(p.x)} ${n(p.y)})"${NP}><rect x="-10" y="-10" width="20" height="20" fill="${P.err}" stroke="${P.out}" stroke-width="2"/><path d="M-4.5,-4.5 L4.5,4.5 M4.5,-4.5 L-4.5,4.5" stroke="#fff" stroke-width="2.5"/></g>`;
  }
  return `${out}</g>`;
}
