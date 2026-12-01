// Drawing blocks and zones from a scene.
import { G } from '../layout.ts';
import type { NodeView, Row } from '../layout.ts';
import { box, chamfer, outletPlug, rect, socketPlug } from './kit.ts';
import type { PlugState } from './kit.ts';
import { fitText, worldSize } from './text.ts';
import type { Palette } from './theme.ts';
import { enclosure, terraceStep, zoneWalls } from './walls.ts';
import type { Tier } from '../camera.ts';

export interface Selection { kind: 'node' | 'wire'; id: string }
export interface RenderOpts {
  P: Palette;
  scale: number;
  focus: number | null; // the deck in focus, or null to show every deck
  selected: Selection | null;
  wiring: string | null; // the outlet a wire is being drawn from, as `node|key`
  blueprintTool: boolean;
  interactive: boolean; // false for the faded layer of a cross-fade
}

export type DeckState = 'normal' | 'grey' | 'ghost' | 'hidden';
// Deck n in focus: deck n-1 is opaque grey, deck n+1 translucent.
export function deckState(deck: number, focus: number | null): DeckState {
  if (focus === null || deck === focus) return 'normal';
  if (deck === focus - 1) return 'grey';
  if (deck === focus + 1) return 'ghost';
  return 'hidden';
}

const socketState = (r: Row): PlugState => (r.error ? 'error' : r.capped ? 'sealed' : r.wired ? 'lit' : r.missing ? 'missing' : 'open');
const attr = (id: string, key: string, kind: 'socket' | 'outlet' | 'bp') => `data-${kind}="${id}|${key}"`;
const portKeyOf = (r: Row) => (r.outlet?.kind === 'port' ? `port:${r.outlet.port}` : 'out');

function rowText(r: Row, x: number, y: number, w: number, o: RenderOpts, tier: Tier): string {
  const { scale, P } = o;
  const typeText = r.type ?? r.filled;
  if (tier === 'open' && (r.label || typeText)) {
    // Zoomed in: the name above, the whole type below.
    const fs = worldSize(7, scale);
    return fitText(r.label, x, y - fs * 0.62, w, { size: 7, scale, fill: P.text, bold: true })
      + fitText(typeText ?? '', x, y + fs * 0.7, w, { size: 7, scale, fill: r.error ? P.err : P.text });
  }
  const line = r.label && typeText ? `${r.label} : ${typeText}` : r.label || typeText || '';
  return fitText(line, x, y, w, { size: 15, scale, fill: r.error ? P.err : P.text });
}

function bpToggle(v: NodeView, r: Row, x: number, y: number, o: RenderOpts): string {
  if (!o.blueprintTool || !r.socket || v.locked || !o.interactive) return '';
  const on = r.capped;
  return `<g ${attr(v.id, r.key, 'bp')} class="bp">${rect(x - 14, y - 14, 28, 28, 'transparent')}<path d="M${x},${y - 8} L${x + 8},${y} L${x},${y + 8} L${x - 8},${y} Z" fill="${on ? o.P.blue : 'none'}" stroke="${o.P.blue}" stroke-width="2.5" pointer-events="none"/></g>`;
}

function ports(v: NodeView, o: RenderOpts, tier: Tier): string {
  let out = '';
  const zoneLike = v.isZone && v.kind !== 'match';
  for (const r of v.rows) {
    const state = deckState(r.deck, o.focus);
    if (state === 'hidden') continue;
    const y = r.at.y;
    let g = '';
    if (r.deck > 0 && zoneLike) g += terraceStep(v.x, y - G.RH / 2 + 2, r.at.x - v.x, G.RH - 4, o.P);
    if (state === 'grey') {
      g += rect(v.x + 4, y - 12, zoneLike ? G.LW - 8 : v.w - 8, 24, o.P.grey);
    } else if (zoneLike) {
      if (r.socket) g += socketPlug(r.at.x, y, socketState(r), o.P, attr(v.id, r.key, 'socket'));
      // The label runs up to the outlet, or to the blueprint toggle before it.
      const tx = r.at.x + (r.socket ? 14 : 12);
      if (tier !== 'far') g += rowText(r, tx, y, v.x + G.LW - (v.kind === 'lambda' && r.socket ? 54 : 18) - tx, o, tier);
      if (r.outAt) g += outletPlug(r.outAt.x, r.outAt.y, o.P, attr(v.id, portKeyOf(r), 'outlet'), o.wiring === `${v.id}|${portKeyOf(r)}`);
      if (v.kind === 'lambda' && r.socket) g += bpToggle(v, r, v.x + G.LW - 38, y - 10, o);
    } else {
      if (r.socket) g += socketPlug(r.at.x, y, socketState(r), o.P, attr(v.id, r.key, 'socket'));
      // A Match's sockets sit in its left column, beside its arms.
      if (v.kind !== 'match') g += rowText(r, r.at.x + 14, y, v.w - 58, o, tier);
      else if (tier !== 'far') g += rowText(r, r.at.x + 14, y, G.LW - 22, o, tier);
      g += bpToggle(v, r, v.x + v.w - 20, y, o);
    }
    out += state === 'ghost' ? `<g opacity=".35" pointer-events="none">${g}</g>` : g;
  }
  for (const r of v.right) {
    const state = deckState(r.deck, o.focus);
    if (state === 'hidden') continue;
    const g = socketPlug(r.at.x, r.at.y, socketState(r), o.P, attr(v.id, r.key, 'socket'))
      + fitText(r.label, r.at.x - 16, r.at.y, 96, { size: 14, scale: o.scale, anchor: 'end', fill: r.error ? o.P.err : o.P.text });
    out += state === 'ghost' ? `<g opacity=".35" pointer-events="none">${g}</g>` : g;
  }
  return out;
}

const fillOf = (v: NodeView, P: Palette) => ({ const: P.mach[0], ctor: P.mach[1], sort: P.tag[0], arrow: P.mach[0], self: P.mach[2], build: P.mach[0] } as Record<string, string>)[v.kind] ?? P.mach[0];

// A zone or Match: walls, header and the port column; drawZonePlugs adds the plugs.
export function drawZone(v: NodeView, o: RenderOpts, tier: Tier): string {
  const { P } = o;
  const sel = o.selected?.kind === 'node' && o.selected.id === v.id;
  const floor = P.floor[Math.min(2, v.depth > 1 ? 2 : v.depth > 0 ? 1 : 0)];
  const attrs = `data-node="${v.id}"${o.interactive ? '' : ' pointer-events="none"'}`;
  let out = '';
  if (v.blueprint) out += enclosure(v, P);
  out += zoneWalls(v, floor, P, G.HH, G.LW, attrs, sel, !!v.error);
  const label = v.kind === 'arm' ? `case ${v.title}` : v.kind === 'machine' ? 'Machine' : v.title;
  out += fitText(label, v.x + 14, v.y + G.HH / 2, v.w - 70, { size: 18, scale: o.scale, fill: P.textOn, bold: true, extra: ' pointer-events="none"' });
  if (v.deck > 0) out += fitText(`deck ${v.deck}`, v.x + v.w - 46, v.y + G.HH / 2, 70, { size: 14, scale: o.scale, anchor: 'end', fill: P.textOn, extra: ' pointer-events="none"' });
  return out;
}

// A λ zone's button for another input, at the end of its header over the input column.
function addInput(v: NodeView, o: RenderOpts): string {
  const x = v.x + G.LW - 22, y = v.y + G.HH / 2;
  return `<g data-addport="${v.id}" class="add-input"><title>Add an input</title>${box(x - 13, y - 13, 26, 26, o.P.mach[0], o.P.out)}`
    + `<path d="M${x - 7},${y} H${x + 7} M${x},${y - 7} V${y + 7}" stroke="${o.P.text}" stroke-width="3" pointer-events="none"/></g>`;
}

// A zone's plugs and their labels. They are drawn after the wires, so a wire
// passing close by neither hides a label nor takes the pointer from a plug.
export function drawZonePlugs(v: NodeView, o: RenderOpts, tier: Tier): string {
  let out = ports(v, o, tier);
  if (v.out) out += outletPlug(v.out.at.x, v.out.at.y, o.P, attr(v.id, 'out', 'outlet'), o.wiring === `${v.id}|out`);
  if (v.kind === 'lambda' && !v.locked && o.interactive && tier !== 'far') out += addInput(v, o);
  return out;
}

// A block: body, header with the name, sockets and the outlet.
export function drawBlock(v: NodeView, o: RenderOpts, tier: Tier): string {
  const { P } = o;
  const state = deckState(v.deck, o.focus);
  if (state === 'hidden') return '';
  const attrs = `data-node="${v.id}"${o.interactive && state !== 'ghost' ? '' : ' pointer-events="none"'}`;
  const sel = o.selected?.kind === 'node' && o.selected.id === v.id;
  const stroke = v.error ? P.err : sel ? P.select : P.out;
  if (state === 'grey') return `<g ${attrs}>${box(v.x, v.y, v.w, v.h, P.grey, P.out)}</g>`;
  let out = '';
  if (v.blueprint) out += enclosure(v, P);
  const fill = fillOf(v, P);
  out += `<g ${attrs}>`;
  out += v.kind === 'ctor' ? chamfer(v.x, v.y, v.w, v.h, 10, fill, stroke) : box(v.x, v.y, v.w, v.h, fill, stroke, v.unused ? ' opacity=".6"' : '');
  const ink = v.kind === 'sort' ? P.tag[1] : P.text;
  if (v.kind === 'build') out += rect(v.x + 2, v.y + 2, v.w - 4, G.HH - 4, P.build, ' pointer-events="none"');
  out += fitText(v.title, v.x + 14, v.y + G.HH / 2, v.w - (v.deck > 0 ? 56 : 24), { size: 19, scale: o.scale, fill: v.kind === 'build' ? '#fff' : ink, bold: true, extra: ' pointer-events="none"' });
  if (v.deck > 0) out += fitText(`${v.deck}`, v.x + v.w - 34, v.y + G.HH / 2, 20, { size: 14, scale: o.scale, anchor: 'end', fill: ink, extra: ' pointer-events="none"' });
  if (v.error) out += `<title>${v.error.replace(/[<&]/g, '')}</title>`;
  out += '</g>';
  if (tier !== 'far') out += ports(v, o, tier);
  if (v.out) out += outletPlug(v.out.at.x, v.out.at.y, P, attr(v.id, 'out', 'outlet'), o.wiring === `${v.id}|out`);
  return state === 'ghost' ? `<g opacity=".35" pointer-events="none">${out}</g>` : out;
}
