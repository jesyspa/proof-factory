// Blocks and zones, with detail added as their screen footprint grows:
// far: each block with its name filling it;
// closed: name plate, and every input's and the output's type on a tag in the
//   block's wall, no interior;
// open: the values automation fills, on studs;
// inside: the chamber of a port and the type carried through it.
import { deckVisible } from '../decks.ts';
import { floorsAbove } from '../floors.ts';
import { G } from '../layout.ts';
import { frontPort, pipeLanding, PORT, TYPE_FS } from '../ports.ts';
import type { NodeView, Row, Scene, WireView } from '../layout.ts';
import type { PortGeom } from '../ports.ts';
import type { Box } from './text.ts';
import { portKey } from '../../graph.ts';
import { plugKey } from '../interact/wire.ts';
import type { PortKind } from '../interact/wire.ts';
import type { Selection, View } from '../view.ts';
import { backPortSvg, castShadow, fade, frontPortSvg, hostOf, housing, n, plate, receiver, rect, SOUTH, stud } from './kit.ts';
import type { Carry, Slot } from './kit.ts';
import type { Palette } from './theme.ts';
import { esc as escapeText, fitBox, MIN_PX, textWidth, worldSize } from './text.ts';
import { buildPlot, buildStakes, enclosure, matchBands, stopper, terrace, zoneWalls } from './walls.ts';
import type { Tier } from '../camera.ts';

export interface RenderOpts {
  P: Palette;
  scale: number;
  focus: number | null; // the deck in focus, or null to show every deck
  selected: Selection | null;
  wiring: View['wiring'];
  interactive: boolean;
  signature: number;
  automation: number;
  inside: number;
}
// What the drawing needs to know about the scene's wires.
export interface Wiring {
  scene: Scene;
  into: Map<string, Carry>; // `node|socket key` to what the wire into it carries
  intoType: Map<string, string>; // `node|socket key` to the type of the value wired into it
  from: Map<string, Carry>; // `node|outlet key` to what the wires out of it carry
  children: Map<string, NodeView[]>;
  wireLift: (w: WireView) => number; // how many decks a wire runs above the floor it crosses
}

export const deckGrey = (deck: number, focus: number | null) => focus !== null && deck < focus;
const NP = ' pointer-events="none"';

const slotOf = (r: Row | undefined, locked: boolean): Slot =>
  r?.error && !r.missing ? 'error' : locked ? 'sent' : !r || r.capped ? 'fixed' : r.wired ? 'wired' : forced(r) ? 'fixed' : 'open';
const attr = (id: string, key: string, kind: PortKind) => `data-${kind}="${id}|${key}"`;
const portKeyOf = (r: Row) => (r.outlet?.kind === 'port' ? `port:${r.outlet.port}` : 'out');
// A filled-in socket the player did not wire: automation fixed it.
const forced = (r: Row) => !!r.filled && !r.wired && !r.missing && !r.capped && !r.error;
// A plug's hit area, so the pointer finds it.
const hit = (x: number, y: number, attrs: string, body: string, title = '') => `<g ${attrs}>${rect(x - 15, y - 15, 30, 30, 'transparent')}${title ? `<title>${title}</title>` : ''}${body}</g>`;
const chosen = (o: RenderOpts, node: string, key: string, kind: PortKind) => o.wiring === plugKey({ node, key, kind }) ||
  (kind === 'outlet' && o.selected?.kind === 'node' && o.selected.id === node && !!o.selected.outlet && portKey(o.selected.outlet) === key);

// The value port includes the plate and face. A separate painted type socket
// can take its own wire without stealing the adjacent value plate's hit area.
function portHit(g: PortGeom, at: { x: number; y: number }, attrs: string, body: string, o: RenderOpts, active: boolean, title = ''): string {
  const { top } = g;
  const h = top.h + (g.face?.h ?? 0);
  return valueHit({ ...top, h }, attrs, rect(at.x - 15, at.y - 15, 30, 30, 'transparent') + body, o, active, title || escapeText(g.text));
}

function valueHit(b: Box, attrs: string, body: string, o: RenderOpts, active: boolean, title: string) {
  const { x, y, w, h } = b;
  return `<g ${attrs} class="value-port"${active ? ' data-wire-active' : ''}>${title ? `<title>${title}</title>` : ''}${rect(x, y, w, h, 'transparent')}${body}`
    + rect(x, y, w, h, 'none', ` class="port-cue" stroke="${o.P.select}" stroke-width="3" vector-effect="non-scaling-stroke"${NP}`) + '</g>';
}
const typeHit = (g: PortGeom, attrs: string) => {
  const s = g.socket;
  return `<g ${attrs}>${rect(s.x - 1, s.y - 1, s.w + 2, s.h + 2, 'transparent')}</g>`;
};

function resultHit(g: PortGeom, id: string, body: string, o: RenderOpts, active: boolean, title: string): string {
  const b = pipeLanding(g), p = g.plate;
  return `<g ${attr(id, 'result', 'socket')} class="value-port"${active ? ' data-wire-active' : ''}>`
    + `<title>${title || escapeText(g.text)}</title>${body}`
    + rect(p.x, p.y, p.w, p.h, 'transparent') + rect(b.x, b.y, b.w, b.h, 'transparent')
    + rect(b.x, b.y, b.w, g.top.y - b.y, 'none', ` class="port-cue" stroke="${o.P.select}" stroke-width="2" vector-effect="non-scaling-stroke"${NP}`) + '</g>';
}

// ---- blocks ----

// A block's input: a hood north of its top edge with the type on its plate.
// At the open tier a socket automation fills also shows its value on a stud
// in the block's roof under it.
function blockInput(v: NodeView, r: Row, o: RenderOpts, tier: Tier, W: Wiring, roof: boolean): string {
  const { P } = o;
  const carry = W.into.get(`${v.id}|${r.key}`) ?? null;
  const error = !r.missing && r.error;
  let out = '';
  let target: Box | undefined;
  if (r.enter === 'right' && !r.port) return hit(r.at.x, r.at.y, attr(v.id, r.key, 'socket'),
    !r.wired && !r.capped ? receiver(r.at.x, r.at.y, P) : '', escapeText(r.type ?? ''));
  if (r.enter === 'right' && r.port) {
    out = backPortSvg(r.port, P, {
      host: hostOf(P.mach), carry, bad: !!error, scale: o.scale,
      plate: tier === 'far' ? 0 : o.signature, empty: !r.wired && !r.capped, sealed: r.capped, buildHood: v.kind === 'build',
    });
    return valueHit(r.port.top, `${attr(v.id, r.key, 'socket')} data-side-port`,
      rect(r.at.x - 20, r.at.y - 20, 40, 40, 'transparent') + out, o, chosen(o, v.id, r.key, 'socket'), error ? esc(error) : escapeText(r.type ?? r.port.text));
  } else {
    const t = r.text, g = r.port;
    if (tier === 'open' && t && forced(r)) out += fade(o.automation, stud(r.filled!, t, P, o.scale));
    if (g) {
      out += backPortSvg(g, P, {
        host: roof ? { ...hostOf(P.mach), top: P.roof[0], hi: P.roof[1] } : hostOf(P.mach), slot: 'fixed', carry, bad: !!error, quiet: forced(r), scale: o.scale,
        plate: tier === 'far' ? 0 : o.signature, sealed: r.capped, empty: !r.wired && !r.capped && !forced(r),
        actual: W.intoType.get(`${v.id}|${r.key}`), inside: o.inside,
      });
    }
  }
  const attrs = attr(v.id, r.key, 'socket');
  const title = error ? esc(error) : escapeText(r.type ?? r.port?.text ?? '');
  if (v.kind === 'build' && r.port && !target) {
    // Use the entire hood, including its type plate. Stop just below the
    // pipe's anchor, without extending sideways into a neighbouring hood.
    const { top } = r.port;
    target = { ...top, h: top.h + 8 };
  }
  return target ? valueHit(target, attrs, out, o, chosen(o, v.id, r.key, 'socket'), title) : hit(r.at.x, r.at.y, attrs, out, title);
}
const esc = (s: string) => s.replace(/[<&"]/g, '');

function blockOutput(v: NodeView, o: RenderOpts, tier: Tier, W: Wiring): string {
  const { P } = o;
  if (!v.out) return '';
  const { at } = v.out;
  const carry = W.from.get(`${v.id}|out`) ?? null;
  const active = chosen(o, v.id, 'out', 'outlet');
  if (v.out.exit === 'right') return blueprintOutlet(v, o, tier, W);
  const g = v.out.port ?? frontPort(at.x, at.y, v.out.type ?? '?', SOUTH_FACE);
  const out = frontPortSvg(g, at.y, P, { host: hostOf(P.mach), slot: 'fixed', carry, scale: o.scale, plate: tier === 'far' ? 0 : o.signature });
  return portHit(g, at, attr(v.id, 'out', 'outlet'), out, o, active);
}
const SOUTH_FACE = 11;

function blueprintOutlet(v: NodeView, o: RenderOpts, tier: Tier, W: Wiring): string {
  const { P } = o, { at, port } = v.out!;
  if (!port) return hit(at.x, at.y, attr(v.id, 'out', 'outlet'), '', escapeText(v.out!.type ?? ''));
  const body = frontPortSvg(port, port.face!.y + port.face!.h, P, {
    host: { top: P.blue, hi: P.blueHi, face: P.wall[2] }, carry: W.from.get(`${v.id}|out`) ?? null,
    scale: o.scale, plate: tier === 'far' ? 0 : o.signature,
  });
  return portHit(port, v.out!.side ?? at, `${attr(v.id, 'out', 'outlet')} data-side-port`, body, o, chosen(o, v.id, 'out', 'outlet'));
}

const builtName = (v: NodeView, W: Wiring) => {
  const w = W.scene.wires.find((x) => x.wire.to.node === v.id && x.wire.to.port.kind === 'fn');
  const src = w && W.scene.byId.get(w.wire.from.node);
  if (!w || !src) return '';
  const p = w.wire.from.port;
  if (p.kind === 'port' && 'ports' in src.node) return src.node.ports.find((q) => q.id === p.port)?.name ?? '';
  return src.kind === 'lambda' ? 'λ' : src.title;
};

// Shallow channels connect each visible inlet to the outlet on the roof.
function roofChannels(b: Box, v: NodeView, rows: Row[], P: Palette, face: number): string {
  const left = b.x + 13, right = b.x + b.w - 13;
  const top = b.y + 5, bottom = b.y + b.h - face - 3;
  const clamp = (x: number) => Math.min(right, Math.max(left, x));
  const run = (path: string) => `<path d="${path}" fill="none" stroke="${P.mach[2]}" stroke-width="9" stroke-linejoin="bevel"${NP}/>`
    + `<path d="${path}" fill="none" stroke="${P.mach[1]}" stroke-width="5" stroke-linejoin="bevel" transform="translate(-1 -1)"${NP}/>`;
  // The cover sits in a rebated rim with captive fasteners at the corners.
  const seam = rect(left - 2, top, right - left + 4, bottom - top, 'none', ` stroke="${P.mach[2]}" stroke-width="1.5"${NP}`)
    + [left + 3, right - 3].flatMap(cx => [top + 5, bottom - 5].map(cy => `<circle cx="${cx}" cy="${cy}" r="2.3" fill="${P.mach[2]}"${NP}/>`)).join('');
  if (!v.out || !rows.length || bottom - top < 14) return seam;
  const x = clamp(v.out.port?.x ?? v.out.at.x), mid = (top + bottom) / 2;
  // A gland and a piston on the last straight section enter the outlet casting.
  const shaft = bottom - mid;
  const radius = Math.min(16, x - b.x - 4, b.x + b.w - x - 4);
  const gland = shaft < 16 ? '' : rect(x - radius + 3, mid + 2, radius * 2 - 6, shaft - 3, P.mach[0] === P.grey ? P.grey : 'url(#gland)', ` stroke="${P.wall[2]}"${NP}`)
    + [mid + 2, bottom - 6].map(y => rect(x - radius, y, radius * 2, 5, P.mach[2], ` stroke="${P.wall[2]}"${NP}`) + rect(x - radius + 1, y + 1, radius * 2 - 2, 1.5, P.mach[1], NP)).join('');
  return seam + rows.filter(r => r.enter === 'down').map((r) => {
    const from = clamp(r.at.x), elbow = Math.min(7, Math.abs(x - from) / 2);
    const bend = from + Math.sign(x - from) * elbow;
    return run(`M${n(from)},${n(top)} V${n(mid - elbow)} L${n(bend)},${n(mid)} H${n(x)}`);
  }).join('') + run(`M${n(x)},${n(mid)} V${n(bottom)}`) + gland;
}

// A block: housing, name plate, inputs and output. Build is a plot with the
// built function standing in it.
export function drawBlock(v: NodeView, o: RenderOpts, tier: Tier, W: Wiring): string {
  const { P } = o;
  const attrs = `data-node="${v.id}"${o.interactive ? '' : NP}`;
  const sel = o.selected?.kind === 'node' && o.selected.id === v.id;
  const b = { x: v.x, y: v.y, w: v.w, h: v.h };
  const ch = v.kind === 'ctor' ? 12 : 0;
  const grey = deckGrey(v.deck, o.focus);
  const body = grey ? { ...P, mach: [P.grey, P.grey, P.greyEdge] as Palette['mach'], roof: [P.grey, P.grey] as Palette['roof'] } : P;
  const rows = v.rows.filter((r) => W.scene.mode === 'side' || deckVisible(r.deck, o.focus));
  const tall = W.scene.mode === 'terraces' && rows.some((r) => r.deck > v.deck);
  const F = SOUTH + (tall ? 7 : 0);
  let out = '';
  if (v.blueprint) out += enclosure(b, P);
  out += `<g ${attrs}${v.unused ? ' opacity=".65"' : ''}>`;
  // An empty Build is waiting for its function, not in error.
  const error = v.kind !== 'build' || rows.some((r) => r.key === 'fn' && r.wired) ? v.error : undefined;
  const stroke = error ? P.err : sel ? P.select : grey ? P.greyEdge : undefined;
  if (v.kind === 'build') {
    const hood = rows.find(r => r.enter === 'right')?.port;
    // On a very tight saved board the inlet has a bay within the old box.
    const inset = hood ? Math.max(0, hood.top.x + hood.top.w - b.x) : 0;
    const plot = { ...b, x: b.x + inset, w: b.w - inset };
    out += buildPlot(plot, body, !!error);
    if (sel) out += rect(b.x, b.y, b.w, b.h, 'none', ` stroke="${P.select}" stroke-width="2.5" vector-effect="non-scaling-stroke"${NP}`);
    const name = builtName(v, W);
    if (name) {
      // The built machine stands under the argument tags.
      const y0 = v.y + 14;
      const inner = { x: plot.x + 12, y: y0, w: plot.w - 24, h: v.y + v.h - 14 - y0 };
      const signY = inner.y + 2;
      // The inlet castings straddle the bed and reach under the built machine.
      for (const r of rows) {
        if (!r.port) continue;
        const p = r.port.top;
        const side = r.enter === 'right';
        const join = side ? { x: p.x + p.w - 2, y: Math.max(inner.y + 1, p.y + 4), w: inner.x - p.x - p.w + 6, h: 12 }
          : { x: r.port.x - 9, y: p.y + p.h - 2, w: 18, h: inner.y - p.y - p.h + 6 };
        if (join.w > 2 && join.h > 2) out += rect(join.x, join.y, join.w, join.h, body.mach[2], ` stroke="${P.out}" stroke-width="1.5"${NP}`)
          + rect(join.x + 2, join.y + 2, side ? join.w - 2 : 4, side ? 3 : join.h - 2, body.mach[1], NP);
      }
      out += housing(inner, body) + roofChannels(inner, v, rows, body, SOUTH)
        + plate(name, { x: inner.x + 6, y: signY, w: inner.w - 12, h: inner.y + inner.h - SOUTH - signY }, P, o.scale, { maxSize: tier === 'far' ? TYPE_FS + 2 : 20 });
    }
    out += buildStakes(plot, P, o.scale, !name, v.out?.exit === 'down' ? v.out.port?.top : undefined);
  } else {
    const top = rows.filter((r) => r.enter === 'down');
    out += housing(b, body, { ch, tall, ...(stroke ? { stroke, sw: 4 } : {}) }) + roofChannels(b, v, rows, body, F);
    const name = v.title;
    const topMargin = tier === 'far' ? 5 : 8;
    const outTop = v.out && v.out.exit === 'down' ? v.y + v.h - PORT.PLATE : undefined;
    const y0 = v.y + topMargin + (top.some(forced) ? (G.RH - 6) * o.automation : 0);
    const bottom = v.y + v.h - F - (tier === 'far' ? 3 : 6);
    const sideTop = v.out?.exit === 'right' && v.out.port && v.out.port.top.x < v.x + v.w ? v.out.port.top.y : undefined;
    const y1 = Math.min(bottom + ((outTop ?? bottom + 4) - 4 - bottom) * o.signature, sideTop !== undefined && sideTop - y0 >= 28 ? sideTop - 3 : bottom);
    // Budget the letters for the next band before reserving space for its tags,
    // so the name does not first grow large and then shrink as they appear.
    const closedH = (outTop !== undefined ? outTop - 4 : bottom) - v.y - topMargin;
    const openH = closedH - (top.some(forced) ? G.RH - 6 : 0);
    const maxSize = Math.min(tier === 'far' ? 26 : 20, closedH * 0.6, openH * 0.6);
    out += plate(name, { x: v.x + 10, y: y0, w: v.w - 20, h: y1 - y0 }, P, o.scale, { ch: ch && 8, maxSize, wrap: tier === 'far' });
  }
  if (error) out += `<title>${esc(error)}</title>`;
  out += '</g>';
  for (const r of rows) out += blockInput(v, r, o, tier, W, tall && r.deck > v.deck);
  out += blockOutput(v, o, tier, W);
  return out;
}

// ---- zones ----

// A zone or Match: floor, walls, terraces, and a Match's bands.
export function drawZone(v: NodeView, o: RenderOpts, W: Wiring): string {
  const { P } = o;
  const sel = o.selected?.kind === 'node' && o.selected.id === v.id;
  const attrs = `data-node="${v.id}"${o.interactive ? '' : NP}`;
  let out = '';
  if (v.blueprint) out += enclosure(v, P);
  if (v.kind === 'match') {
    const band = (v.interior?.y ?? v.y + G.HH) - v.y;
    out += `<g ${attrs}>${castShadow(v, P)}${rect(v.x, v.y, v.w, v.h, `url(#tiles${Math.min(2, v.deck)})`, ` stroke="${v.error ? P.err : sel ? P.select : P.out}" stroke-width="${sel || v.error ? 4 : 2.5}"`)}</g>`;
    const scr = v.rows.find((r) => r.key === 'scrutinee') ?? v.rows.at(-1);
    const arms = W.scene.nodes.filter((a) => a.kind === 'arm' && 'match' in a.node && a.node.match === v.id);
    out += matchBands(v, band, G.HH, P, { x: scr?.at.x ?? v.x + v.w / 2, y: v.y + band - 32 }, arms, v.out?.at);
    if (o.signature) out += fade(o.signature, plate('Match', { x: v.x + G.W, y: v.y + 6, w: Math.min(140, v.w - G.W - 10), h: G.HH - 12 }, P, o.scale, { maxSize: 22 }));
    return out + drawDeckFloors(v, o, W);
  }
  out += zoneWalls(v, v.deck, P, G.HH, G.BW, G.SW, attrs, sel, !!v.error);
  out += drawDeckFloors(v, o, W);
  const label = v.kind === 'arm' ? v.title : v.kind === 'lambda' ? 'λ' : v.kind === 'pi' ? 'Π' : '';
  const far = 1 - o.signature;
  if (label) {
    const b = { x: v.x + 12, y: v.y + 4 - 2 * far, w: Math.min(44, v.w - 60), h: 24 + (G.HH - 28) * far };
    if (v.kind === 'arm') Object.assign(b, caseTitleSlot(v, b, o));
    out += `<g${v.kind === 'arm' ? ` data-case-title="${v.id}"` : ''}>${plate(label, b, P, o.scale, { ch: v.kind === 'arm' ? 8 : 0, align: 'start', maxSize: 22 })}</g>`;
  }
  return out;
}

// Pattern ports are drawn above the header. Find a stretch of header that
// they do not occupy, including the expanded deck badges at overview scale.
function caseTitleSlot(v: NodeView, band: Box, o: RenderOpts): Pick<Box, 'x' | 'w'> {
  const end = v.x + v.w - 12;
  const blocks = v.rows.filter(r => r.hallRaised || deckVisible(r.deck, o.focus)).flatMap(r => {
    const badge = overviewInputBadge(r, o.scale);
    return [r.port?.top, r.inlet?.top, badge ?? r.nameBoard].filter((b): b is Box => !!b && b.y < band.y + band.h + 4 && b.y + b.h > band.y - 4);
  }).sort((a, b) => a.x - b.x);
  const desired = textWidth(v.title, worldSize(22, o.scale), 'bold') + 18;
  let x = band.x, best = { x, w: 0 };
  for (const b of [...blocks, { x: end, w: 0 }]) {
    const w = Math.min(end, b.x - 4) - x;
    if (w >= desired) return { x, w };
    if (w > best.w) best = { x, w };
    x = Math.max(x, b.x + b.w + 4);
  }
  return best;
}

function drawDeckFloors(v: NodeView, { P, focus }: RenderOpts, W: Wiring): string {
  if (W.scene.mode === 'side' && v.deck === 0) return v.terraces.map((f) =>
    `<g data-hall-step="${f.deck}">${terrace(f, f.deck, P, true)}</g>`).join('');
  return floorsAbove(v, W.children.get(v.id) ?? [], focus).map((f) =>
    `<g data-floor-deck="${f.deck}">${terrace(f, f.deck, P, deckVisible(f.deck, focus))}</g>`).join('');
}

function overviewInputBadge(r: Row, scale: number): Box | undefined {
  if (!r.nameBoard?.badge || scale >= 0.65 || !r.port) return;
  const { x, y, w } = r.port.top, h = Math.max(24, 18 / scale);
  return { x, y: y - h, w, h };
}

// A separate nameplate keeps the input identifiable without reading its type.
function inputName(r: Row, { P, scale }: RenderOpts): string {
  const b = r.nameBoard;
  if (!b) return '';
  const overview = overviewInputBadge(r, scale);
  if (overview) {
    const { x, y, w, h } = overview;
    const badge = `${r.label} · D${r.deck}`;
    const text = textWidth(badge, 14.3 / scale) <= w - 4 ? badge : `${r.label} ${r.deck}`;
    return rect(x, y, w, h, P.plate[0], NP) + fitBox(text, { x: x + 2, y, w: w - 4, h }, { scale, fill: P.plate[1], face: 'sans', anchor: 'middle', maxSize: 16, fillH: 1 });
  }
  const { y, badge } = b;
  // Fit the minimum-size lettering without extending into neighboring ports.
  const maxSize = TYPE_FS - 5;
  const port = !badge && b.h * scale >= MIN_PX && maxSize * scale < MIN_PX ? r.port : undefined;
  const nameW = port ? Math.min(port.top.w, Math.max(b.nameW, textWidth(r.label, worldSize(maxSize, scale), 'bold') + 12)) : b.nameW;
  const x = port ? Math.max(port.top.x, Math.min(port.top.x + port.top.w - nameW, port.x - nameW / 2)) : b.x;
  const show = badge * scale >= 19;
  const deck = badge * scale >= 55 ? `Deck ${r.deck}` : `D${r.deck}`;
  return rect(x, y, nameW + (show ? badge : 0), b.h, P.plate[0], NP)
    + fitBox(r.label, { x: x + 4, y, w: nameW - 8, h: b.h }, { scale, fill: P.plate[1], face: 'bold', anchor: 'middle', maxSize, fillH: 1.05 })
    + (show ? rect(x + nameW, y + 3, 1, b.h - 6, P.wall[1], NP)
      + fitBox(deck, { x: x + nameW + 2, y, w: badge - 4, h: b.h }, { scale, fill: P.plate[1], face: 'sans', anchor: 'middle', maxSize: 15, fillH: 1 }) : '');
}

// The Goal nameboard sits beyond the result plate, on the bottom wall.
function goalName(g: PortGeom, { P, scale }: RenderOpts): string {
  const h = 24, y = g.top.y + g.top.h;
  if (h * scale < MIN_PX) {
    const w = 50, x = g.x - w / 2;
    return `<path d="M${x},${y} h${w} v10 l${-w / 2},10 l${-w / 2},-10 Z" fill="${P.plate[0]}" stroke="${P.out}" stroke-width="2"${NP}/><path d="M${g.x - 8},${y + 6} l8,5 8,-5" fill="none" stroke="${P.tag[0]}" stroke-width="3"${NP}/>`;
  }
  const w = Math.ceil(textWidth('Goal', worldSize(16, scale), 'bold')) + 12;
  const x = g.x - w / 2;
  return rect(x, y, w, h, P.wall[2], ` stroke="${P.out}" stroke-width="1.5"${NP}`)
    + rect(x + 1, y + 1, w - 2, 2, P.wall[1], NP)
    + fitBox('Goal', { x: x + 4, y, w: w - 8, h }, { scale, fill: P.textOn, face: 'bold', anchor: 'middle', maxSize: 16, fillH: .92 });
}

// A zone's ports: each input a front port standing out of the top wall or a
// terrace step, its plate over the pipe and its type socket at the plate's
// left end; the result a hood north of the bottom wall. Drawn after the
// wires, so the hoods cover them.
export function drawZonePlugs(v: NodeView, o: RenderOpts, tier: Tier, W: Wiring): string {
  const { P } = o;
  let out = '';
  const right = (key: string) => v.right.find((r) => r.key === key);
  const wall = hostOf(P.wall);
  const plateAt = tier === 'far' ? 0 : o.signature;
  for (const r of v.rows) {
    if (!r.hallRaised && !deckVisible(r.deck, o.focus) && !(W.scene.mode === 'side' && v.kind === 'match')) continue;
    if (v.kind === 'match') {
      out += blockInput(v, r, o, tier, W, false);
      continue;
    }
    let g = '';
    if (r.socket?.kind === 'gap' && r.inlet) {
      const hood = backPortSvg(r.inlet, P, { host: wall, slot: 'fixed', carry: W.into.get(`${v.id}|${r.key}`) ?? null, bad: !!r.error && !r.missing, scale: o.scale, plate: plateAt, sealed: r.capped, empty: !r.wired && !r.capped, actual: W.intoType.get(`${v.id}|${r.key}`), inside: o.inside });
      g += portHit(r.inlet, r.at, attr(v.id, r.key, 'socket'), hood, o, chosen(o, v.id, r.key, 'socket'));
    }
    if (r.outAt && r.port) {
      const carry = W.from.get(`${v.id}|${portKeyOf(r)}`) ?? null;
      const tr = r.hallRaised && o.focus !== null ? undefined : right(`type:${r.outlet?.kind === 'port' ? r.outlet.port : ''}`);
      const body = frontPortSvg(r.port, r.outAt.y, P, { host: wall, slot: slotOf(tr, v.locked), carry, bad: !!r.error && !r.missing, scale: o.scale, plate: plateAt })
        + fade(r.nameBoard && (r.nameBoard.badge || r.nameBoard.h * o.scale >= MIN_PX) ? 1 : plateAt, inputName(r, o));
      g += portHit(r.port, r.outAt, attr(v.id, portKeyOf(r), 'outlet'), body, o, chosen(o, v.id, portKeyOf(r), 'outlet'), escapeText(`${r.label} : ${r.port.text}${r.nameBoard?.badge ? ` · Deck ${r.deck}` : ''}`));
      if (tr) g += typeHit(r.port, attr(v.id, tr.key, 'socket'));
    }
    out += g;
  }
  // The result: a hood north of the bottom wall.
  const res = right('result');
  if (res?.port && deckVisible(res.deck, o.focus)) {
    const rt = right('resultType');
    const carry = W.into.get(`${v.id}|result`) ?? null;
    const error = !res.missing && res.error;
    let g = backPortSvg(res.port, P, { host: wall, slot: slotOf(rt, v.locked), carry, bad: !!error, scale: o.scale, plate: plateAt, sealed: res.capped, empty: !res.wired && !res.capped, actual: W.intoType.get(`${v.id}|result`), inside: o.inside });
    if (v.kind === 'machine') g += goalName(res.port, o);
    if (v.blueprint) g += stopper(res.at.x, v.y + v.h, P);
    if (res.capped) out += g;
    else out += resultHit(res.port, v.id, g, o, chosen(o, v.id, 'result', 'socket'), error ? esc(error) : '');
    if (rt && deckVisible(rt.deck, o.focus)) out += typeHit(res.port, attr(v.id, 'resultType', 'socket'));
  }
  if (v.out && v.kind !== 'match') {
    const { at } = v.out, active = chosen(o, v.id, 'out', 'outlet');
    if (v.out.exit === 'right') out += blueprintOutlet(v, o, tier, W);
    else {
      const g = v.out.port ?? frontPort(at.x, at.y, v.out.type ?? '?', PORT.FACE);
      const body = frontPortSvg(g, at.y, P, { host: wall, slot: 'fixed', carry: W.from.get(`${v.id}|out`) ?? null, scale: o.scale, plate: plateAt });
      out += portHit(g, at, attr(v.id, 'out', 'outlet'), body, o, active);
    }
  } else if (v.out) {
    out += blockOutput(v, o, tier, W);
  }
  if ((v.kind === 'lambda' || v.kind === 'pi') && !v.locked && o.interactive && tier !== 'far') out += fade(o.signature, addInput(v, o));
  return out;
}

// A binder zone's button for another input, at the end of its top wall.
function addInput(v: NodeView, o: RenderOpts): string {
  const x = v.x + v.w - 28, y = v.y + G.HH / 2;
  return `<g data-addport="${v.id}" class="add-input"><title>Add an input</title>${rect(x - 14, y - 14, 28, 28, o.P.mach[0], ` stroke="${o.P.out}" stroke-width="2"`)}`
    + `<path d="M${x - 7},${y} H${x + 7} M${x},${y - 7} V${y + 7}" stroke="${o.P.text}" stroke-width="3"${NP}/></g>`;
}
