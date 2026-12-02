// Blocks and zones, with detail added as their screen footprint grows:
// far: each block with its name filling it;
// closed: name plate, and every input's and the output's type on a tag in the
//   block's wall, no interior;
// open: the values automation fills, on studs;
// inside: the chamber of a port and the type carried through it.
import { G, WT } from '../layout.ts';
import type { NodeView, Row, Scene, WireView } from '../layout.ts';
import { fade, housing, inlet, outletCut, plate, rect, sideMouth, stud, tag, wallMouth } from './kit.ts';
import type { Carry, PlugState, Slot } from './kit.ts';
import type { Palette } from './theme.ts';
import { buildPlot, enclosure, ENCLOSURE, matchBands, stopper, terrace, zoneWalls } from './walls.ts';
import { CLOSED_START, OPEN_START } from '../camera.ts';
import type { Tier } from '../camera.ts';

export interface Selection { kind: 'node' | 'wire'; id: string }
export interface RenderOpts {
  P: Palette;
  scale: number;
  focus: number | null; // the deck in focus, or null to show every deck
  selected: Selection | null;
  wiring: string | null; // the outlet a wire is being drawn from, as `node|key`
  blueprintTool: boolean;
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
  lift: (id: string) => number; // how many decks a node stands above its zone's floor
  wireLift: (w: WireView) => number; // how many decks a wire runs above the floor it crosses
}

export type DeckState = 'normal' | 'grey' | 'ghost';
// Deck n in focus: the decks below are opaque grey, the decks above
// translucent, so they read as standing over it. Null shows every deck alike.
export function deckState(deck: number, focus: number | null): DeckState {
  if (focus === null || deck === focus) return 'normal';
  return deck < focus ? 'grey' : 'ghost';
}
export const GHOST = '.5';
const NP = ' pointer-events="none"';

const socketState = (r: Row): PlugState => (r.error ? 'error' : r.capped ? 'sealed' : r.wired ? 'lit' : r.missing ? 'missing' : 'open');
const slotOf = (r: Row | undefined): Slot => (!r ? null : r.error ? 'error' : r.wired ? 'wired' : r.filled && !r.missing ? 'fixed' : 'open');
const attr = (id: string, key: string, kind: 'socket' | 'outlet' | 'bp') => `data-${kind}="${id}|${key}"`;
const portKeyOf = (r: Row) => (r.outlet?.kind === 'port' ? `port:${r.outlet.port}` : 'out');
// A filled-in socket the player did not wire: automation fixed it.
const forced = (r: Row) => !!r.filled && !r.wired && !r.missing && !r.capped && !r.error;
// A plug's hit area, so the pointer finds it.
const hit = (x: number, y: number, attrs: string, body: string, title = '') => `<g ${attrs}>${rect(x - 15, y - 15, 30, 30, 'transparent')}${title ? `<title>${title}</title>` : ''}${body}</g>`;
const ring = (x: number, y: number, P: Palette) => `<rect x="${x - 13}" y="${y - 13}" width="26" height="26" fill="none" stroke="${P.select}" stroke-width="3"${NP}/>`;

function bpToggle(v: NodeView, r: Row, x: number, y: number, o: RenderOpts): string {
  if (!o.blueprintTool || !r.socket || v.locked || !o.interactive) return '';
  return `<g ${attr(v.id, r.key, 'bp')} class="bp">${rect(x - 14, y - 14, 28, 28, 'transparent')}<path d="M${x},${y - 9} L${x + 9},${y} L${x},${y + 9} L${x - 9},${y} Z" fill="${r.capped ? o.P.blue : o.P.tag[0]}" stroke="${o.P.blue}" stroke-width="2.5"${NP}/></g>`;
}

// ---- blocks ----

// A block's input: its inlet in the top edge, its type tag in the wall on
// its left. At the open tier a socket automation fills also shows its value
// on a stud in its row, with a sleeve down from the inlet.
function blockInput(v: NodeView, r: Row, o: RenderOpts, tier: Tier, W: Wiring, roof: boolean): string {
  const { P } = o;
  const carry = W.into.get(`${v.id}|${r.key}`) ?? null;
  let out = '';
  if (r.enter === 'right') {
    // Build's intake: an amber collar in its left side.
    out += sideMouth(r.at.x, r.at.y, P, r.error ? P.err : P.build);
    if (o.inside) out += fade(o.inside, tag(W.intoType.get(`${v.id}|${r.key}`) ?? r.type ?? '…', { x: r.at.x + 10, y: r.at.y - 10, w: Math.min(v.w / 2, 148), h: 20 }, P, o.scale, { inside: o.inside }));
  } else {
    const t = r.text;
    if (tier === 'open' && t && forced(r)) {
      const cy = t.y + t.h / 2;
      out += fade(o.automation, rect(r.at.x - 7, r.at.y + 16, 14, cy - r.at.y - 16 + 6, P.mach[2], ` stroke="${P.out}" stroke-width="1.5"${NP}`)
        + rect(t.x + t.w, cy - 3, r.at.x - 7 - t.x - t.w, 6, P.out, NP) + stud(r.filled!, t, P, o.scale));
    }
    const g = r.tag ?? (t && { x: t.x, y: t.y, w: t.w, h: t.h });
    if (g && tier !== 'far') {
      const cy = g.y + g.h / 2;
      let assembly = '';
      if (r.tag) assembly += rect(g.x + g.w, cy - 3, r.at.x - 9 - g.x - g.w, 6, P.out, NP);
      else assembly += rect(r.at.x - 7, r.at.y + 16, 14, cy - r.at.y - 16 + 6, P.mach[2], ` stroke="${P.out}" stroke-width="1.5"${NP}`) + rect(g.x + g.w, cy - 3, r.at.x - 7 - g.x - g.w, 6, P.out, NP);
      assembly += tag(r.type ?? '…', g, P, o.scale, { bad: !!r.error, quiet: forced(r), inside: o.inside });
      out += fade(o.signature, assembly);
      out += bpToggle(v, r, g.x + g.w - 12, cy, o);
    }
    out += inlet(r.at.x, r.at.y, socketState(r), carry, P, roof, o.inside);
    const actual = W.intoType.get(`${v.id}|${r.key}`);
    if (o.inside && t && actual && actual !== r.type && r.tag) out += fade(o.inside, tag(actual, t, P, o.scale, { inside: o.inside, bad: !!r.error }));
  }
  return hit(r.at.x, r.at.y, attr(v.id, r.key, 'socket'), out, r.error ? esc(r.error) : '');
}
const esc = (s: string) => s.replace(/[<&"]/g, '');

function blockOutput(v: NodeView, o: RenderOpts, tier: Tier, W: Wiring, F: number): string {
  const { P } = o;
  if (!v.out) return '';
  const { at } = v.out;
  const carry = W.from.get(`${v.id}|out`) ?? null;
  const active = o.wiring === `${v.id}|out`;
  const t = v.out.tag;
  let out = '';
  if (t && tier !== 'far') {
    const cy = t.y + t.h / 2;
    out += fade(o.signature, rect(t.x + t.w, cy - 3, at.x - 9 - t.x - t.w, 6, P.out, NP) + tag(v.out.type ?? '…', t, P, o.scale, { inside: o.inside }));
  }
  if (!t && o.inside && (v.kind === 'build' || v.out.exit === 'right')) {
    const w = Math.min(148, at.x - v.x - 18);
    const box = { x: at.x - 13 - w, y: at.y - (v.out.exit === 'right' ? 12 : 26), w, h: 24 };
    out += fade(o.inside, tag(v.out.type ?? '…', box, P, o.scale, { inside: o.inside }));
  }
  if (v.out.exit === 'right') return out + hit(at.x, at.y, attr(v.id, 'out', 'outlet'), sideMouth(at.x + ENCLOSURE, at.y, P, P.blue) + (active ? ring(at.x, at.y, P) : ''));
  if (!t && tier !== 'far' && v.kind !== 'build') {
    // A Match's outlet: its tag on the row over the collect band.
    const k = v.rows.filter((r) => r.enter === 'down').length;
    const b = { x: v.x + 10, y: v.y + G.HH + k * G.RH + 3, w: at.x - 14 - v.x - 10, h: G.RH - 6 };
    const cy = b.y + b.h / 2;
    out += rect(at.x - 7, cy - 6, 14, at.y - F - cy + 6, P.mach[2], ` stroke="${P.out}" stroke-width="1.5"${NP}`) + rect(b.x + b.w, cy - 3, 8, 6, P.out, NP);
    out += fade(o.signature, tag(v.out.type ?? '…', b, P, o.scale, { inside: o.inside }));
  }
  out += outletCut(at.x, at.y, carry, P, F);
  return out + hit(at.x, at.y, attr(v.id, 'out', 'outlet'), active ? ring(at.x, at.y, P) : '');
}

const builtName = (v: NodeView, W: Wiring) => {
  const w = W.scene.wires.find((x) => x.wire.to.node === v.id && x.wire.to.port.kind === 'fn');
  const src = w && W.scene.byId.get(w.wire.from.node);
  if (!w || !src) return '';
  const p = w.wire.from.port;
  if (p.kind === 'port' && 'ports' in src.node) return src.node.ports.find((q) => q.id === p.port)?.name ?? '';
  return src.kind === 'lambda' ? 'λ' : src.title;
};

// A block: housing, name plate, inputs and output. Build is a plot with the
// built function standing in it.
export function drawBlock(v: NodeView, o: RenderOpts, tier: Tier, W: Wiring): string {
  const { P } = o;
  const state = deckState(v.deck, o.focus);
  const attrs = `data-node="${v.id}"${o.interactive ? '' : NP}`;
  const sel = o.selected?.kind === 'node' && o.selected.id === v.id;
  const b = { x: v.x, y: v.y, w: v.w, h: v.h };
  const ch = v.kind === 'ctor' ? 12 : 0;
  if (state === 'grey') return `<g ${attrs}>${housing(b, { ...P, mach: [P.grey, P.grey, P.greyEdge], roof: [P.grey, P.grey] }, { ch, stroke: P.greyEdge })}</g>`;
  const lift = W.lift(v.id);
  const tall = v.rows.some((r) => r.deck > v.deck);
  const F = tall ? 18 : 11;
  let out = '';
  // A block above the floor it stands over casts a shadow on it, drawn
  // outside a translucent deck's fade and only where the block does not cover it.
  let shade = '';
  if (lift > 0) {
    const dx = 6 + 4 * lift, dy = 9 + 5 * lift;
    shade = `<path d="M${v.x + dx},${v.y + dy} h${v.w} v${v.h} h${-v.w} Z M${v.x},${v.y} v${v.h} h${v.w} v${-v.h} Z" fill="${P.shadow}" fill-rule="evenodd"${NP}/>`;
  }
  if (v.blueprint) out += enclosure(b, P);
  out += `<g ${attrs}${v.unused ? ' opacity=".65"' : ''}>`;
  const stroke = v.error ? P.err : sel ? P.select : undefined;
  if (v.kind === 'build') {
    out += buildPlot(b, P, sel, !!v.error);
    const name = builtName(v, W);
    if (name) {
      // The built machine stands under the argument tags.
      const y0 = v.y + (v.rows.some((r) => r.tag) ? 3 + WT + 6 : 14);
      const inset = 24 - 12 * o.signature - 4 * o.automation;
      const inner = { x: v.x + inset, y: y0, w: v.w - 2 * inset, h: v.y + v.h - 14 - y0 };
      out += housing(inner, P) + plate(name, { x: inner.x + 6, y: inner.y + 2, w: inner.w - 12, h: inner.h - 14 }, P, o.scale);
    }
  } else {
    const top = v.rows.filter((r) => r.enter === 'down');
    out += housing(b, P, { ch, tall, ...(stroke ? { stroke, sw: 4 } : {}) });
    const name = v.title;
    const topMargin = top.length ? 3 + WT + 6 : 8;
    const y0 = v.y + 8 + (topMargin - 8) * o.signature + (top.some(forced) ? (G.RH - 6) * o.automation : 0);
    const bottom = v.y + v.h - F - 6;
    const y1 = bottom + ((v.out?.tag?.y ?? bottom + 4) - 4 - bottom) * o.signature;
    // Budget the letters for the next band before reserving space for its tags,
    // so the name does not first grow large and then shrink as they appear.
    const closedH = (v.out?.tag ? v.out.tag.y - 4 : bottom) - v.y - topMargin;
    const openH = closedH - (top.some(forced) ? G.RH - 6 : 0);
    const maxPx = Math.max(14.3, Math.min(26, closedH * 0.6 * Math.max(CLOSED_START, o.scale), openH * 0.6 * Math.max(OPEN_START, o.scale)));
    out += plate(name, { x: v.x + 10, y: y0, w: v.w - 20, h: y1 - y0 }, P, o.scale, { ch: ch && 8, maxPx });
  }
  if (v.error) out += `<title>${esc(v.error)}</title>`;
  out += '</g>';
  for (const r of v.rows) out += blockInput(v, r, o, tier, W, tall && r.deck > v.deck);
  out += blockOutput(v, o, tier, W, v.kind === 'build' ? 4 : F);
  return shade + (state === 'ghost' ? `<g opacity="${GHOST}">${out}</g>` : out);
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
    out += `<g ${attrs}>${rect(v.x, v.y, v.w, v.h, P.floor[0], ` stroke="${v.error ? P.err : sel ? P.select : P.out}" stroke-width="${sel || v.error ? 4 : 2.5}"`)}</g>`;
    const scr = v.rows.find((r) => r.key === 'scrutinee') ?? v.rows.at(-1);
    const arms = W.scene.nodes.filter((a) => a.kind === 'arm' && 'match' in a.node && a.node.match === v.id);
    out += matchBands(v, band, G.HH, P, { x: scr?.at.x ?? v.x + v.w / 2, y: v.y + band - 32 }, arms, v.out?.at);
    if (o.signature) out += fade(o.signature, plate('Match', { x: v.x + G.W, y: v.y + 6, w: Math.min(140, v.w - G.W - 10), h: G.HH - 12 }, P, o.scale, { maxPx: 22 }));
    return out;
  }
  out += zoneWalls(v, v.deck, P, G.HH, G.BW, G.SW, attrs, sel, !!v.error);
  for (const t of v.terraces) {
    const state = deckState(t.deck, o.focus);
    out += `<g${state === 'ghost' ? ` opacity="${GHOST}"` : ''}>${terrace(t, t.deck, P)}</g>`;
  }
  const label = v.kind === 'arm' ? v.title : v.kind === 'lambda' ? 'λ' : v.kind === 'pi' ? 'Π' : '';
  // At the far tier the plate takes the whole top wall, so its name still reads.
  const far = 1 - o.signature;
  if (label) out += plate(label, { x: v.x + 12, y: v.y + 4 - 2 * far, w: Math.min(label.length > 1 ? 180 + (v.w - 204) * far : 44, v.w - 60), h: 24 + (G.HH - 28) * far }, P, o.scale, { ch: v.kind === 'arm' ? 8 : 0, align: 'start', maxPx: 22 });
  return out;
}

// A zone's ports: each input a mouth in the top wall or a terrace step, with
// its type tag on the left whose slot takes the type; the result a mouth in
// the bottom wall. Drawn after the wires, so their lips cover the wires.
export function drawZonePlugs(v: NodeView, o: RenderOpts, tier: Tier, W: Wiring): string {
  const { P } = o;
  let out = '';
  const wrap = (deck: number, g: string) => {
    const s = deckState(deck, o.focus);
    return s === 'ghost' ? `<g opacity="${GHOST}">${g}</g>` : g;
  };
  const right = (key: string) => v.right.find((r) => r.key === key);
  for (const r of v.rows) {
    if (v.kind === 'match') {
      out += wrap(r.deck, blockInput(v, r, o, tier, W, false));
      continue;
    }
    let g = '';
    if (r.socket?.kind === 'gap') g += hit(r.at.x, r.at.y, attr(v.id, r.key, 'socket'), inlet(r.at.x, r.at.y, socketState(r), W.into.get(`${v.id}|${r.key}`) ?? null, { ...P, mach: P.wall }));
    if (r.outAt) {
      const carry = W.from.get(`${v.id}|${portKeyOf(r)}`) ?? null;
      g += wallMouth(r.outAt.x, r.outAt.y, P, carry, !!carry);
      const tr = right(`type:${r.outlet?.kind === 'port' ? r.outlet.port : ''}`);
      const box = r.text ? { x: r.text.x - 14, y: r.outAt.y - 15, w: r.text.w + 12, h: 30 } : { x: r.outAt.x - G.OPEN / 2 - G.TAG, y: r.outAt.y - 15, w: G.TAG - 6, h: 30 };
      let t = rect(box.x + box.w, r.outAt.y - 3, G.OPEN / 2 - 4, 6, P.out, NP);
      if (tier !== 'far') t += fade(o.signature, tag(r.type ?? '…', box, P, o.scale, { slot: tr ? slotOf(tr) : null, bad: !!r.error, inside: o.inside }));
      else if (tr) t += rect(box.x, box.y, 12, box.h, P.hole, NP);
      g += t + (tr ? hit(tr.at.x, tr.at.y, attr(v.id, tr.key, 'socket'), '') : '');
      g += hit(r.outAt.x, r.outAt.y, attr(v.id, portKeyOf(r), 'outlet'), o.wiring === `${v.id}|${portKeyOf(r)}` ? ring(r.outAt.x, r.outAt.y, P) : '');
      if (v.kind === 'lambda' && r.outlet?.kind === 'port' && tier !== 'far') {
        const port = r.outlet.port;
        g += bpToggle(v, { ...r, key: `gap:${port}`, socket: { kind: 'gap', port }, capped: !!tr }, box.x + box.w - 12, r.outAt.y, o);
      }
    }
    out += wrap(r.deck, g);
  }
  // The result, in the bottom wall, its type tag on its left.
  const res = right('result');
  if (res) {
    const rt = right('resultType');
    const box = res.text ? { x: res.text.x - 14, y: res.at.y, w: res.text.w + 12, h: G.BW } : { x: res.at.x - G.OPEN / 2 - G.TAG, y: res.at.y, w: G.TAG - 6, h: G.BW };
    let g = inlet(res.at.x, res.at.y, socketState(res), W.into.get(`${v.id}|result`) ?? null, { ...P, mach: P.wall }, false, o.inside);
    if (tier !== 'far') g += fade(o.signature, tag(res.type ?? '…', box, P, o.scale, { slot: rt ? slotOf(rt) : null, bad: !!res.error, inside: o.inside }));
    if (v.blueprint) g += stopper(res.at.x, v.y + v.h, P);
    out += wrap(res.deck, hit(res.at.x, res.at.y, attr(v.id, 'result', 'socket'), g, res.error ? esc(res.error) : ''));
    if (rt) out += wrap(rt.deck, hit(rt.at.x, rt.at.y + G.BW / 2, attr(v.id, 'resultType', 'socket'), ''));
  }
  if (v.out && v.kind !== 'match') {
    const { at } = v.out, active = o.wiring === `${v.id}|out`;
    const body = v.out.exit === 'right' ? sideMouth(at.x + ENCLOSURE / 2, at.y, P, P.blue) : wallMouth(at.x, at.y, P, W.from.get(`${v.id}|out`) ?? null, W.from.has(`${v.id}|out`));
    if (o.inside && v.out.type) {
      const w = Math.min(148, at.x - v.x - 18);
      out += fade(o.inside, tag(v.out.type, { x: at.x - 13 - w, y: at.y - 26, w, h: 24 }, P, o.scale, { inside: o.inside }));
    }
    out += hit(at.x, at.y, attr(v.id, 'out', 'outlet'), body + (active ? ring(at.x, at.y, P) : ''));
  } else if (v.out) {
    out += blockOutput({ ...v, kind: 'build' }, o, tier, W, 4);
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
