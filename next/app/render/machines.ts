import { G } from '../layout.ts';
import type { NodeView, Row, Scene } from '../layout.ts';
import { rise } from '../project.ts';
import { fade, part, plate, posts, rect, stud } from './kit.ts';
import type { Carry, Slot } from './kit.ts';
import { fittingHit, fittingSvg, hitBox, hostOf, mouthSvg, typeHitBox, workingPlateExtra } from './fittings.ts';
import { fittingBox } from '../ports.ts';
import { esc, fitBox, textWidth } from './text.ts';
import type { Palette } from './theme.ts';
import type { DeckPaint } from './height.ts';
import { enclosure, matchBands, stopper, terrace, zoneWalls } from './walls.ts';
import { CLOSED_START, OPEN_START } from '../camera.ts';
import type { Selection } from '../view.ts';

export interface RenderOpts {
  P: Palette;
  paint: DeckPaint;
  scale: number;
  selected: Selection | null;
  interactive: boolean;
  signature: number;
  automation: number;
  inside: number;
  highlightInput?: boolean;
}

export interface Wiring {
  scene: Scene;
  into: Map<string, Carry>;
  intoType: Map<string, string>;
  from: Map<string, Carry>;
}

const NP = ' pointer-events="none"';
const slotOf = (r?: Row): Slot => !r ? null : r.error && !r.missing ? 'error' : r.wired ? 'wired' : r.wireable ? 'open' : 'fixed';
const attr = (id: string, key: string, kind: 'socket' | 'outlet') => `data-${kind}="${id}|${key}"`;
const forced = (r: Row) => !!r.filled && !r.wired && !r.missing && !r.capped && !r.error;
const hit = (x: number, y: number, attrs: string, body: string) => `<g ${attrs}>${hitBox({ x: x - 12, y: y - 12, w: 24, h: 24 })}${body}</g>`;

const nameBox = (x: number, y: number, label: string, scale: number) => {
  const fs = Math.max(23, 14.5 / scale);
  const w = Math.min(Math.max(132, 42 / scale), Math.max(34, textWidth(label, fs, 'bold') + 12));
  return { x: x - w / 2, y, w, h: Math.max(25, fs) };
};
const portName = (label: string, b: ReturnType<typeof nameBox>, { P, scale }: RenderOpts) =>
  rect(b.x, b.y, b.w, b.h, P.plate[0], NP)
  + fitBox(label, { ...b, x: b.x + 3, w: b.w - 6 }, { scale, fill: P.plate[1], face: 'bold', anchor: 'middle', maxPx: 23, fillH: 1.05 });

function blockInput(v: NodeView, r: Row, o: RenderOpts, W: Wiring, typeRow?: Row, name?: string): string {
  const { P, paint } = o, g = r.fitting;
  const at = (art: string) => paint.at(r.deck, art);
  const attrs = attr(v.id, r.key, 'socket');
  const side = r.enter === 'right';
  if (!g) return side ? hit(r.at.x, r.at.y, attrs, at(mouthSvg(r.at, P, 'intake', 'neutral', P.build, { side }))) : '';
  const type = (o.inside > .5 && W.intoType.get(`${v.id}|${r.key}`)) || r.type || '…';
  const host = side ? hostOf([P.mach[0], P.build, P.mach[2]]) : hostOf(v.isZone ? P.wall : r.deck > v.deck ? [...P.roof, P.mach[2]] : P.mach);
  const quiet = forced(r);
  const key = `${v.id}|${r.key}`;
  const mouth = r.capped ? 'sealed' : r.error && !r.missing ? 'error' : r.wired || quiet ? 'neutral' : r.wireable ? 'open' : 'fixed';
  const working = r.wireable && !quiet || v.kind === 'machine' && r.key === 'result';
  let art = fittingSvg(g, P, { host, type, scale: o.scale, signature: o.signature, slot: slotOf(typeRow), mouth, quiet, working, role: 'intake', carry: W.into.get(key), paint: at, paintSlot: a => paint.at(typeRow?.deck ?? r.deck, a) });
  if (r.text && quiet) art += at(fade(o.automation, stud(r.filled!, r.text, P, o.scale)));
  const b = name ? nameBox(g.at.x, g.top.y + g.top.h + workingPlateExtra(o.scale) + 2, name, o.scale) : undefined;
  if (b) art += at(portName(name!, b, o));
  const title = r.error && !r.missing ? r.error : type;
  if (r.wireable) return fittingHit(g, attrs, art, title, b, true);
  const cap = r.capped && !v.locked ? ` data-cap="${key}"` : '';
  const box = fittingBox(g);
  return `<g data-no-plug${cap}><title>${esc(title)}</title>${rect(box.x, box.y, box.w, box.h, 'transparent')}${art}</g>`;
}

function blockOutput(v: NodeView, o: RenderOpts, W: Wiring): string {
  if (!v.out) return '';
  const { P, paint } = o, { fitting: g, at, deck } = v.out;
  const side = v.out.exit === 'right';
  const attrs = attr(v.id, 'out', 'outlet');
  if (!g) return hit(at.x, at.y, attrs, paint.at(deck, mouthSvg(at, P, 'discharge', 'neutral', P.blueHi, { side })));
  const host = side ? hostOf([P.blue, P.blueHi, P.wall[2]]) : hostOf(v.isZone ? P.wall : P.mach);
  const type = v.out.type ?? '…';
  const carry = W.from.get(`${v.id}|out`);
  return fittingHit(g, attrs, paint.at(deck, fittingSvg(g, P, { host, type, scale: o.scale, signature: o.signature, carry, working: !v.locked, role: 'discharge', mouth: 'neutral' })), type);
}

const builtName = (v: NodeView, W: Wiring) => {
  if (v.node.kind !== 'build' || !v.rows.some(r => r.key === 'fn' && r.wired)) return '';
  const fn = W.scene.wires.find(w => w.wire.to.node === v.id && w.wire.to.port.kind === 'fn');
  const src = fn && W.scene.byId.get(fn.wire.from.node);
  if (!fn || !src) return '';
  const from = fn.wire.from.port;
  if (from.kind === 'port') return src.rows.find(r => r.outlet?.kind === 'port' && r.outlet.port === from.port)?.label ?? '';
  return src.kind === 'lambda' ? 'λ' : src.title;
};

export function shadow(v: NodeView, { P, paint }: RenderOpts): string {
  const back = v.y + v.top + v.front, up = v.lift > 0 ? 8 : 6;
  return paint.at(v.deck - v.lift, rect(v.x + up, back + rise(v.lift) + (v.lift > 0 ? 0 : 6), v.w, v.y + v.h - back - 2, P.shadow, NP));
}
const standing = (v: NodeView, { P, paint }: RenderOpts) => v.lift > 0
  ? posts(v, v.y + v.top + v.front, rise(v.lift), P, { paint, deck: v.deck, down: v.lift }) : '';

export function drawBlock(v: NodeView, o: RenderOpts, W: Wiring): string {
  const { P, paint } = o;
  const attrs = `data-node="${v.id}"${o.interactive ? '' : NP}`;
  const sel = o.selected?.kind === 'node' && o.selected.id === v.id;
  const ch = v.kind === 'ctor' ? 12 : 0;
  let out = standing(v, o);
  if (v.blueprint) out += paint.at(v.deck, enclosure({ x: v.x, y: v.y + v.top, w: v.w, h: v.h - v.top }, P));
  out += `<g ${attrs}${v.unused ? ' opacity=".65"' : ''}>`;
  const stroke = v.error ? P.err : sel ? P.select : v.kind === 'build' ? P.build : undefined;
  const base = v.solids[0], depth = base.h - v.front;
  for (const q of v.solids) out += paint.bands(v.deck + q.level, q.level, q.y + q.h - rise(q.level), q,
    part(q, depth, P, { ch, tall: q.level > 0, ...(stroke ? { stroke, sw: 4 } : {}) }));
  const name = v.kind === 'build' ? builtName(v, W) || 'Build' : v.title;
  if (v.plate) {
    const p = v.plate;
    const filled = v.rows.some(r => r.text && forced(r) && r.at.x >= p.x && r.at.x < p.x + p.w) ? G.RH - 6 : 0;
    const outDepth = v.out?.exit === 'down' ? 26 * (1 - o.signature) : 26;
    const dy = filled * o.automation;
    const maxPx = Math.max(14.3, Math.min(26, p.h * 0.6 * Math.max(CLOSED_START, o.scale), (p.h - filled) * 0.6 * Math.max(OPEN_START, o.scale)));
    let box = { ...p, y: p.y + dy, h: p.h + outDepth - dy };
    if (!v.rows.length && v.out?.exit === 'down' && v.out.fitting) {
      const bottom = v.out.fitting.top.y - 2;
      const h = Math.max(15 / o.scale, bottom - base.y - 2);
      box = { ...p, y: bottom - h, h };
    }
    out += paint.at(v.deck, plate(name, box, P, o.scale, { ch: ch && 8, maxPx }));
  }
  if (v.error) out += `<title>${esc(v.error)}</title>`;
  out += '</g>';
  for (const r of v.rows) out += blockInput(v, r, o, W);
  return out + blockOutput(v, o, W);
}

export function drawZone(v: NodeView, o: RenderOpts, W: Wiring): string {
  const { P, paint } = o;
  const sel = o.selected?.kind === 'node' && o.selected.id === v.id;
  const attrs = `data-node="${v.id}"${o.interactive ? '' : NP}`;
  let out = standing(v, o);
  if (v.lift > 0) out += paint.at(v.deck, rect(v.x, v.y + v.h, v.w, 9, P.wall[2], ` stroke="${P.out}" stroke-width="2"${NP}`));
  if (v.blueprint) out += paint.at(v.deck, enclosure(v, P));
  if (v.kind === 'match') {
    const b = v.solids[0];
    const band = (v.interior?.y ?? b.y + G.HH) - b.y;
    out += `<g ${attrs}>${paint.at(v.deck, rect(b.x, b.y, b.w, b.h, P.floor[0], ` stroke="${v.error ? P.err : sel ? P.select : P.out}" stroke-width="${sel || v.error ? 4 : 2.5}"`))}</g>`;
    const scr = v.rows.find(r => r.key === 'scrutinee') ?? v.rows.at(-1);
    const arms = W.scene.nodes.filter(a => a.kind === 'arm' && 'match' in a.node && a.node.match === v.id);
    out += paint.at(v.deck, matchBands(b, band, G.HH, P, { x: scr?.at.x ?? v.x + v.w / 2, y: b.y + band - 32 }, arms, v.out?.exit === 'down' ? v.out.at : undefined));
    for (const q of v.solids.slice(1)) out += paint.bands(v.deck + q.level, q.level, q.y + 24, q, part(q, 24, P, { tall: true }));
    if (v.plate) out += paint.at(v.deck, plate(v.title, v.plate, P, o.scale, { maxPx: 22 }));
    return out;
  }
  const crown = v.terraces.at(-1)?.deck ?? v.deck;
  out += zoneWalls(v, v.wallFoot, v.deck, crown, P, paint, G.BW, G.SW, attrs, sel, !!v.error);
  for (const t of v.terraces) out += terrace(t, P, paint);
  const label = v.kind === 'arm' ? v.title : v.kind === 'lambda' ? 'λ' : v.kind === 'pi' ? 'Π' : '';
  const far = 1 - o.signature;
  if (label) out += paint.at(crown, plate(label, { x: v.x + 12, y: v.y + 18 - 14 * far, w: Math.min(label.length > 1 ? 180 + (v.w - 204) * far : Math.max(40, 30 / o.scale), v.w - 60), h: Math.max(34 + 18 * far, 16 / o.scale) }, P, o.scale, { ch: v.kind === 'arm' ? 8 : 0, align: 'start', maxPx: 22 }));
  return out;
}

const selZone = (v: NodeView, sel: Selection | null) => sel?.kind === 'node' && sel.id === v.id && !sel.outlet;

// Wall ports draw after carriers, so their lips cover the ends.
export function drawZonePlugs(v: NodeView, o: RenderOpts, W: Wiring): string {
  const { P, paint } = o;
  const right = (key: string) => v.right.find(r => r.key === key);
  const typeHit = (r: Row | undefined, g: NonNullable<Row['fitting']>) => r?.wireable
    ? `<g ${attr(v.id, r.key, 'socket')}><title>${esc(r.label)}</title>${hitBox(typeHitBox(g))}</g>` : '';
  let out = '';
  for (const r of v.rows) {
    if (r.socket) out += blockInput(v, r, o, W);
    const g = r.valueFitting;
    if (!g || r.outlet?.kind !== 'port') continue;
    const key = `port:${r.outlet.port}`, tr = right(`type:${r.outlet.port}`);
    const type = r.type ?? '…';
    const b = nameBox(g.at.x, g.top.y, r.label, o.scale);
    b.y -= b.h + workingPlateExtra(o.scale);
    const carry = W.from.get(`${v.id}|${key}`), slot = slotOf(tr);
    const at = (art: string) => paint.at(r.deck, art);
    const art = fittingSvg(g, P, { host: hostOf(P.wall), type, scale: o.scale, signature: o.signature, carry, slot, working: true, role: 'discharge', mouth: 'neutral', paint: at, paintSlot: a => paint.at(tr?.deck ?? r.deck, a) }) + at(portName(r.label, b, o));
    out += fittingHit(g, attr(v.id, key, 'outlet'), art, `${r.label} : ${type}`, b) + typeHit(tr, g);
  }
  const res = right('result');
  if (res?.fitting) {
    const rt = right('resultType');
    out += blockInput(v, res, o, W, rt, v.kind === 'machine' ? 'Goal' : undefined) + typeHit(rt, res.fitting);
    if (v.blueprint) out += paint.at(res.deck, stopper(res.at.x, v.y + v.h, P));
  }
  out += blockOutput(v, o, W);
  if (v.kind === 'lambda' && !v.locked && o.interactive && (selZone(v, o.selected) || o.highlightInput)) {
    const x = v.x + v.w - 28, y = v.y + 36;
    out += `<g data-addport="${v.id}" class="add-input"><title>Add an input</title>${rect(x - 14, y - 14, 28, 28, P.mach[0], ` stroke="${P.out}" stroke-width="2"`)}<path d="M${x - 7},${y} H${x + 7} M${x},${y - 7} V${y + 7}" stroke="${P.text}" stroke-width="3"${NP}/></g>`;
  }
  return out;
}
