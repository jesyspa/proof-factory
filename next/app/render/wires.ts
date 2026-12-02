// Wires along their routed orthogonal paths. Their texture says what they
// carry: a proof rides a pipe (smooth, with collars), data a belt (slats),
// a type a narrow cable. Belts and pipes show their direction with faint
// chevrons. Cables are raised; shadows fall farther from higher runs.
import { endKey } from '../../graph.ts';
import type { Pt, WireView } from '../layout.ts';
import { fade, n, pipeBarrel, plate, rect, shadowAttrs, WIDTH } from './kit.ts';
import { deckVisible } from '../decks.ts';
import type { Palette } from './theme.ts';
import { fitBox } from './text.ts';

const NP = ' pointer-events="none"';

// A bezier for the wire being drawn by the player.
export function curve(a: Pt, b: Pt): { d: string } {
  const dy = Math.max(46, Math.abs(b.y - a.y) / 2);
  return { d: `M${n(a.x)},${n(a.y)} C${n(a.x)},${n(a.y + dy)} ${n(b.x)},${n(b.y - dy)} ${n(b.x)},${n(b.y)}` };
}

const BEND_RADIUS = 12;
export const CROSSING_CLEARANCE = BEND_RADIUS + 12;
export const crossingClearance = (a: WireView, b: WireView) => a.carries === 'type' && b.carries === 'type' ? BEND_RADIUS + 5 : CROSSING_CLEARANCE;

// An orthogonal path with its corners rounded, and the point and heading at a
// distance along it.
export function polyline(pts: Pt[]): { d: string; total: number; at: (k: number) => { p: Pt; angle: number } } {
  let d = `M${n(pts[0].x)},${n(pts[0].y)}`;
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i], q = pts[i + 1];
    if (!q) { d += ` L${n(p.x)},${n(p.y)}`; break; }
    const a = pts[i - 1];
    const r = Math.min(BEND_RADIUS, Math.hypot(p.x - a.x, p.y - a.y) / 2, Math.hypot(q.x - p.x, q.y - p.y) / 2);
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
  scale: number; opacity: number; grey: boolean; interactive: boolean; selected: boolean;
  detail: number; // visibility of texture, posts and chevrons
  lift: number; // how many decks the run stands above the floor it crosses
}

const stroke = (d: string, colour: string, width: number, extra = '') => `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${n(width)}" stroke-linejoin="round"${extra}${NP}/>`;

// Posts and a shadow under a raised run, the shadow the further off the
// higher the run. Drawn outside a translucent deck's fade.
function raised(path: ReturnType<typeof polyline>, width: number, lift: number, P: Palette, posts: number, minPosts = 0): string {
  const dx = 4 + 4 * lift, dy = 7 + 7 * lift;
  const out = stroke(path.d, P.shadow, width + 3, shadowAttrs(dx, dy));
  if (!posts) return out;
  let feet = '';
  const count = Math.max(minPosts, Math.floor(path.total / 160));
  for (let i = 1; i <= count; i++) {
    const { p } = path.at((i * path.total) / (count + 1));
    feet += `<path d="M${n(p.x)},${n(p.y)} l${dx},${dy}" stroke="${P.out}" stroke-width="3"${NP}/>` + rect(p.x + dx - 3, p.y + dy - 2, 6, 4, P.out, NP);
  }
  return out + fade(posts, feet);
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

// Compression rings sit on the straight barrel rather than across its elbows.
function couplings(pts: Pt[], P: Palette): string {
  let out = '';
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], vertical = a.x === b.x;
    const count = Math.floor(Math.hypot(b.x - a.x, b.y - a.y) / 82);
    for (let j = 1; j <= count; j++) {
      const t = j / (count + 1), x = a.x + t * (b.x - a.x), y = a.y + t * (b.y - a.y);
      out += `<g transform="translate(${n(x)} ${n(y)})${vertical ? '' : ' rotate(90)'}"${NP}>`
        + rect(-6.5, -3, 13, 6, P.out) + rect(-5.5, -2, 11, 3.5, P.pipe[0]) + rect(-4, -2, 3, 3.5, P.pipe[1]) + '</g>';
    }
  }
  return out;
}

export const isSeam = (w: WireView) => w.docked;

// A perpendicular crossing gets a short overpass. The locally sourced run
// goes over an imported one; otherwise the horizontal run takes the bridge.
export function wireBridges(wires: WireView[], sourceDepth: (w: WireView) => number): { wire: WireView; at: Pt; span: number; vertical: boolean }[] {
  const horizontal: { wire: WireView; y: number; left: number; right: number }[] = [];
  const vertical: { wire: WireView; x: number; top: number; bottom: number }[] = [];
  for (const wire of wires) {
    if (wire.link || wire.docked) continue;
    for (let i = 1; i < wire.path.length; i++) {
      const a = wire.path[i - 1], b = wire.path[i];
      if (a.y === b.y && a.x !== b.x) horizontal.push({ wire, y: a.y, left: Math.min(a.x, b.x), right: Math.max(a.x, b.x) });
      if (a.x === b.x && a.y !== b.y) vertical.push({ wire, x: a.x, top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y) });
    }
  }
  const seen = new Set<string>();
  return horizontal.flatMap(h => vertical.flatMap(v => {
    if (h.wire.deck !== v.wire.deck || endKey(h.wire.wire.from) === endKey(v.wire.wire.from)) return [];
    const hRoom = Math.min(v.x - h.left, h.right - v.x), vRoom = Math.min(h.y - v.top, v.bottom - h.y);
    if (Math.min(hRoom, vRoom) < crossingClearance(h.wire, v.wire)) return [];
    const key = `${h.wire.deck}/${v.x}/${h.y}`;
    if (seen.has(key)) return [];
    seen.add(key);
    const vertical = sourceDepth(v.wire) > sourceDepth(h.wire);
    const span = Math.min(20, (vertical ? vRoom : hRoom) - BEND_RADIUS);
    return [{ wire: vertical ? v.wire : h.wire, at: { x: v.x, y: h.y }, span, vertical }];
  }));
}

export function drawBridge({ wire, at: { x, y }, span, vertical }: ReturnType<typeof wireBridges>[number], P: Palette, s: WireStyle): string {
  const w = WIDTH[wire.carries], edge = wire.error ? P.err : P.out;
  const fill = s.grey ? P.grey : wire.carries === 'proof' ? P.pipe[0] : wire.carries === 'data' ? P.belt[0] : P.type;
  const d = vertical ? `M${n(x)},${n(y - span)} v${n(2 * span)}` : `M${n(x - span)},${n(y)} h${n(2 * span)}`;
  const supports = span < 11 ? '' : [-span + 4, span - 4].map(offset => {
    const px = x + (vertical ? 0 : offset), py = y + (vertical ? offset : 0);
    return vertical
      ? `<path d="M${n(px + 1)},${n(py - 3)} l8,5 m-8,1 l8,5" stroke="${P.wall[2]}" stroke-width="3"${NP}/>` + rect(px + 8, py + 1, 3, 10, P.out, NP)
      : `<path d="M${n(px - 3)},${n(py + 1)} l2,10 m3,-10 l2,10" stroke="${P.wall[2]}" stroke-width="3"${NP}/>` + rect(px - 3, py + 10, 9, 3, P.out, NP);
  }).join('');
  // Two flanged ends distinguish a supported span from a branching junction.
  const collars = span < 11 ? '' : [-span + 3, span - 3].map(offset => {
    const px = x + (vertical ? 0 : offset), py = y + (vertical ? offset : 0);
    const cw = vertical ? w + 6 : 5, ch = vertical ? 5 : w + 6;
    return rect(px - cw / 2, py - ch / 2, cw, ch, edge, NP)
      + rect(px - cw / 2 + 1, py - ch / 2 + 1, cw - 2, ch - 2, P.wall[1], NP);
  }).join('');
  return `<g data-wire-bridge="${wire.wire.id}"${NP}>`
    + stroke(d, P.shadow, w + 7, shadowAttrs(vertical ? 5 : 1, 6)) + supports
    + (s.selected ? stroke(d, P.select, w + 8) : '') + stroke(d, edge, w + 3) + stroke(d, fill, w)
    + (wire.carries === 'proof' && !s.grey ? pipeBarrel(d, w, P) : '') + collars + '</g>';
}

// A docked joint: a short covered tunnel between the outlet and the socket,
// with a hood at each end.
function tunnel(w: WireView, P: Palette, s: WireStyle): string {
  const a = { x: 0, y: 0 }, b = { x: 0, y: Math.hypot(w.to.x - w.from.x, w.to.y - w.from.y) };
  const transform = `translate(${n(w.from.x)} ${n(w.from.y)})${w.wire.to.port.kind === 'fn' ? ' rotate(-90)' : ''}`;
  // The tunnel reaches a little into both faces it joins.
  const d = `M${n(a.x)},${n(a.y - 6)} L${n(a.x)},${n((a.y + b.y) / 2)} L${n(b.x)},${n((a.y + b.y) / 2)} L${n(b.x)},${n(b.y + 10)}`;
  const hood = (p: Pt) => rect(p.x - 21, p.y - 6, 42, 12, P.out, NP) + rect(p.x - 19, p.y - 4, 38, 8, P.wall[0], NP) + rect(p.x - 19, p.y - 4, 38, 2, P.wall[1], NP);
  const edge = w.error ? P.err : s.selected ? P.select : P.out;
  return `<g transform="${transform}" opacity="${s.opacity}" data-docked="${w.wire.id}"${s.interactive ? '' : NP}>`
    + `<path d="${d}" fill="none" stroke="transparent" stroke-width="30" data-wire="${w.wire.id}"/>`
    + stroke(d, edge, 32, ' stroke-linecap="butt"') + stroke(d, s.grey ? P.grey : P.wall[2], 28, ' stroke-linecap="butt"')
    + stroke(d, P.hole, 12, ' stroke-linecap="butt"') + hood({ x: a.x, y: a.y }) + hood({ x: b.x, y: b.y }) + '</g>';
}

export function drawCouplings(w: WireView, P: Palette, s: WireStyle, focus: number | null): string {
  const { label, ends } = w.blocked!;
  return ends.map(({ at: p, dir, deck }, i) => {
    if (!deckVisible(deck, focus)) return '';
    const badgeScale = Math.max(0.55, s.scale);
    const width = Math.max(12 + 9 * label.length, (9 + 8.5 * label.length) / badgeScale);
    const height = Math.max(18, 16 / badgeScale);
    const box = dir === 'down' ? { x: p.x - width / 2, y: i ? p.y - height - 3 : p.y + 3, w: width, h: height }
      : { x: i ? p.x - width - 3 : p.x + 3, y: p.y - height / 2, w: width, h: height };
    const attrs = s.interactive ? ` data-wire="${w.wire.id}"` : NP;
    return `<g data-wire-coupling="${i ? 'socket' : 'outlet'}"${attrs} aria-label="${label}"><title>${label}</title>`
      + rect(box.x - 1, box.y - 1, width + 2, height + 2, s.selected ? P.select : P.out)
      + rect(box.x, box.y, width, height, P.plate[0], NP)
      + fitBox(label, box, { scale: s.scale, fill: P.plate[1], face: 'bold', anchor: 'middle', maxSize: 14, fillH: 0.9 }) + '</g>';
  }).join('');
}

export function drawLink(w: WireView, P: Palette, s: WireStyle, focus: number | null, showSource: boolean): string {
  const { label, ends } = w.link!;
  return ends.map(({ at, tip, dir, deck }, i) => {
    if ((!i && !showSource) || !deckVisible(deck, focus)) return '';
    const path = i === 0 ? [at, tip] : [tip, at];
    const width = Math.max(34, (label.length * 9 + 17) / s.scale), height = Math.max(23, 23 / s.scale);
    const x = dir === 'down' ? tip.x - width / 2 : tip.x - (i ? width : 0);
    const y = dir === 'down' ? tip.y - (i ? height : 0) : tip.y - height / 2;
    return `<g data-link="${label}" data-link-end="${i ? 'socket' : 'outlet'}">${drawWire({ ...w, path }, P, { ...s, lift: 0 })}`
      + plate(label, { x, y, w: width, h: height }, P, s.scale) + '</g>';
  }).join('');
}

export function drawWire(w: WireView, P: Palette, s: WireStyle): string {
  if (isSeam(w)) return tunnel(w, P, s);
  const path = polyline(w.path);
  const { d } = path;
  const kind = w.carries;
  const width = WIDTH[kind];
  const edge = w.error ? P.err : P.out;
  let out = '';
  if (s.lift > 0 || kind === 'type') out += raised(path, width, s.lift, P, w.lift ? 1 : s.detail, w.lift ? 1 : 0);
  out += `<g opacity="${s.opacity}"${s.interactive ? '' : NP}>`;
  out += `<path d="${d}" fill="none" stroke="transparent" stroke-width="22" data-wire="${w.wire.id}"/>`;
  if (s.selected) out += stroke(d, P.select, width + 8, ' stroke-linecap="round"');
  if (kind === 'type') {
    out += stroke(d, edge, width + 3) + stroke(d, s.grey ? P.grey : P.type, width);
  } else {
    out += stroke(d, edge, width + 3);
    if (s.grey) out += stroke(d, P.grey, width);
    else if (kind === 'proof') {
      out += pipeBarrel(d, width, P);
      if (s.detail) out += fade(s.detail, couplings(w.path, P) + chevrons(path, width / 2, P.pipe[2], 0.8));
    } else {
      out += stroke(d, P.belt[1], width) + stroke(d, P.belt[2], width - 3);
      if (s.detail) out += fade(s.detail, stroke(d, P.belt[0], width - 3, ' stroke-dasharray="5 2"') + chevrons(path, width / 2, P.tag[0], 0.55));
    }
  }
  if (w.error) {
    const { p } = path.at(path.total / 2);
    out += `<g transform="translate(${n(p.x)} ${n(p.y)})"${NP}><rect x="-10" y="-10" width="20" height="20" fill="${P.err}" stroke="${P.out}" stroke-width="2"/><path d="M-4.5,-4.5 L4.5,4.5 M4.5,-4.5 L-4.5,4.5" stroke="#fff" stroke-width="2.5"/></g>`;
  }
  return `${out}</g>`;
}
