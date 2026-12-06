// Drawing the scene as SVG: flat outlined boxes, plain wires, the layers as
// flat regions seen from above.
import type { Core } from '../../../core/checker.ts';
import { PRESET } from '../camera.ts';
import type { Camera } from '../camera.ts';
import type { Rect } from '../board.ts';
import { portKey } from '../../graph.ts';
import type { Selection } from '../view.ts';
import { K, socketName, textW, zoneTitle } from './geometry.ts';
import type { Part, Plug, Scene, WireView } from './scene.ts';
import { signatureInset } from './signature.ts';
import type { BoundaryTag } from './signature.ts';
import { SIGNATURE_EDGE, SIGNATURE_HEADER } from './signature-layout.ts';
import type { Palette } from './theme.ts';
import { wireWidth } from './routing.ts';

export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
export const MONO = "ui-monospace, 'DejaVu Sans Mono', Menlo, Consolas, monospace";
export const SANS = "system-ui, 'Segoe UI', 'Noto Sans', 'DejaVu Sans', sans-serif";

const n = (v: number) => +v.toFixed(1);
const rect = (r: Rect, a: string) => `<rect x="${n(r.x)}" y="${n(r.y)}" width="${n(Math.max(0, r.w))}" height="${n(Math.max(0, r.h))}" ${a}/>`;

// Text cut to a width, with the whole of it as a tooltip when cut.
export function label(s: string, x: number, y: number, maxW: number, a: { size?: number; fill: string; anchor?: string; font?: string; weight?: number }) {
  const size = a.size ?? 12;
  let shown = s;
  if (textW(s, size) > maxW) {
    const k = Math.max(1, Math.floor(maxW / (size * 0.62)) - 1);
    shown = [...s].slice(0, k).join('') + '…';
  }
  if (maxW < size) return '';
  return `<text x="${n(x)}" y="${n(y)}" font-size="${size}" font-family="${a.font ?? MONO}" font-weight="${a.weight ?? 600}" fill="${a.fill}" text-anchor="${a.anchor ?? 'start'}" dominant-baseline="central" pointer-events="none">${esc(shown)}</text>`;
}

export interface DrawOpts {
  P: Palette;
  selected: Selection | null;
  core?: Core;
  signatureRoot?: string;
  highlightInput?: boolean;
  canAddPort?: (id: string) => boolean;
  canResize?: (id: string) => boolean;
  canDivide?: boolean;
}

function zoneColors(P: Palette, v: Part): { fill: string; stroke: string } {
  if (v.kind === 'machine') return { fill: P.floor[1], stroke: P.edge };
  if (v.kind === 'arm') return { fill: P.floor[0], stroke: P.arm };
  if (v.kind === 'pi' || v.blueprint) return { fill: P.pi, stroke: P.blue };
  return { fill: P.lambda, stroke: P.lambdaEdge };
}

const layerLabel = (P: Palette, text: string, x: number, y: number, anchor = 'start') =>
  `<text x="${n(x)}" y="${n(y)}" font-size="11" font-family="${SANS}" font-weight="700" letter-spacing=".06em" fill="${P.muted}" text-anchor="${anchor}" dominant-baseline="central" pointer-events="none">${text}</text>`;

const headerWidth = (v: Part) => v.islands[0]?.y === v.y ? v.islands[0].x - v.x : v.w;
const ADD_PORT_SIZE = 18, ADD_PORT_INSET = 5;

function drawZone(v: Part, o: DrawOpts, hasAddPort: boolean): string {
  const { P } = o;
  const sel = o.selected?.kind === 'node' && o.selected.id === v.id && !o.selected.outlet;
  if (v.shape === 'match') {
    let s = rect(v, `fill="${P.floor[1]}" stroke="${sel ? P.select : P.match}" stroke-width="${sel ? 3.5 : 3}" rx="3"`);
    s += rect({ x: v.x + 1.5, y: v.y + 1.5, w: v.w - 3, h: K.HEAD - 6 }, `data-move-face="" fill="${P.band}"`);
    s += label('Match', v.x + 10, v.y + K.HEAD - 10, v.w - 20, { fill: P.text, font: SANS, size: 13, weight: 750 });
    return `<g data-node="${esc(v.id)}" class="part match${v.error ? ' error' : ''}">${s}</g>`;
  }
  const c = zoneColors(P, v);
  const root = v.kind === 'machine';
  const chart = v.id === o.signatureRoot;
  let s = chart ? rect(v, `fill="${P.floor[1]}"`) : rect(v, `fill="${v.banded ? P.floor[1] : P.floor[0]}" stroke="${sel ? P.select : v.error ? P.bad : c.stroke}" stroke-width="${root ? 3 : sel ? 3.5 : 2.5}" rx="3"`);
  const title = zoneTitle(v);
  const titleW = headerWidth(v);
  const titleSpace = titleW - K.TITLE_INSET - (hasAddPort ? ADD_PORT_SIZE + 2 * ADD_PORT_INSET : K.TITLE_INSET);
  if (!root) s += rect({ x: v.x + 1.25, y: v.y + 1.25, w: titleW - 2.5, h: K.TITLE - 2 }, `${v.kind === 'arm' ? '' : 'data-move-face="" '}fill="${c.fill}"`);
  if (title) s += label(titleSpace < 26 && v.kind === 'lambda' ? v.title : title, v.x + K.TITLE_INSET, v.y + (chart ? 10 : K.TITLE / 2), titleSpace, { fill: P.text, font: SANS, size: 13, weight: 750 });
  if (v.banded) {
    const belowIslands = v.islands[0] ? v.islands[0].y + v.islands[0].h : v.y + SIGNATURE_HEADER;
    const oneY = chart ? (belowIslands + v.y + v.h - SIGNATURE_EDGE) / 2 : v.y + K.TITLE / 2 + 6;
    const layer = (i: number) => `LAYER ${i + (o.signatureRoot ? v.layer : 0)}`;
    s += `<g${root && !chart ? ' data-control="up"' : ''}>${layerLabel(P, layer(1), v.x + v.w - (chart ? 16 : 10), oneY, 'end')}</g>`;
    for (const r of v.islands) s += rect(r, `fill="${P.floor[2]}" stroke="${P.edge}" stroke-opacity=".8" stroke-width="2"`);
    v.islands.forEach((r, i) => {
      const above = v.islands[i + 1];
      const top = above ? above.y + above.h : r.y;
      s += layerLabel(P, layer(i + 2), r.x + r.w - 8, chart ? (top + r.y + r.h) / 2 : top + 11, 'end');
    });
  }
  if (v.floor && v.banded) {
    const floor = v.floor, bottom = floor.y + floor.h;
    const tag = v.plugs.find(q => q.tag?.result)?.pill;
    if (tag) {
      // The result tag's lower edge supplies this section of the floor wall.
      const wall = `M${n(tag.x)} ${n(bottom)}H${n(floor.x)}V${n(floor.y)}H${n(floor.x + floor.w)}V${n(bottom)}H${n(tag.x + tag.w)}`;
      s += rect(floor, `fill="${P.floor[0]}"`) + `<path d="${wall}" fill="none" stroke="${P.edge}" stroke-opacity=".85" stroke-width="2"/>`;
    } else {
      s += rect(floor, `fill="${P.floor[0]}" stroke="${P.edge}" stroke-opacity=".85" stroke-width="2"`);
    }
    const x = floor.x + 10, bottomY = bottom - 11;
    const y = tag && tag.x < x + 54 && tag.y < bottomY + 6 ? tag.y - 9 : bottomY;
    if (!o.signatureRoot) s += layerLabel(P, 'LAYER 0', x, y);
  }
  return `<g data-node="${esc(v.id)}" class="part zone ${v.kind}">${s}</g>`;
}

function blockColors(P: Palette, v: Part) {
  switch (v.kind) {
    case 'ctor': return { fill: P.ctor, stroke: P.ctorEdge };
    case 'build': return { fill: P.build, stroke: P.blue, dash: '7 3' };
    case 'self': return { fill: P.self, stroke: P.selfEdge };
    case 'sort': case 'arrow': return { fill: P.typePlate, stroke: P.edge };
    default: return { fill: P.plate, stroke: P.edge };
  }
}

const CAPTION_SIZE = 10;
const captionWidth = (w: number) => w - K.SLANT - 8;

function socketCaption(q: Plug, scale: number): string | undefined {
  if (!q.caption || !q.pill || CAPTION_SIZE * scale < 10) return;
  if (q.socket?.kind === 'arg' && (!q.label || /^\d+$/.test(q.label))) return;
  const name = q.socket?.kind === 'fn' ? q.text : socketName(q);
  if (name && textW(name, CAPTION_SIZE) <= captionWidth(q.pill.w) + 1e-6) return name;
}

function drawBlock(v: Part, o: DrawOpts, inset: string | undefined, captions: ReadonlyMap<Plug, string>): string {
  const { P } = o;
  const sel = o.selected?.kind === 'node' && o.selected.id === v.id && !o.selected.outlet;
  const c = blockColors(P, v);
  let s = '';
  if (v.blueprint) s += rect({ x: v.x - 6, y: v.y - 6, w: v.w + 12, h: v.h + 12 }, `fill="${P.pi}" stroke="${P.blue}" stroke-width="3" rx="5"`);
  const frame = `stroke="${sel ? P.select : v.error ? P.bad : c.stroke}" stroke-width="${sel ? 3 : 2}" rx="3"${c.dash ? ` stroke-dasharray="${c.dash}"` : ''}${v.unused ? ' opacity=".6"' : ''}`;
  if (inset) s += rect(v, `fill="${c.fill}"`) + inset + rect(v, `fill="none" ${frame}`);
  else {
    const side = v.plugs.find(q => q.side === 'left' && captions.has(q))?.pill?.w ?? 0;
    const top = v.plugs.some(q => q.side === 'top' && captions.has(q)) ? K.PILL : 0;
    s += rect(v, `fill="${c.fill}" ${frame}`) + label(v.title, v.x + (side + v.w) / 2, v.y + (top + v.h) / 2, v.w - side - (side ? 4 : 12), { fill: P.text, size: 13, anchor: 'middle' });
  }
  return `<g data-node="${esc(v.id)}" class="part block ${v.kind}">${v.title !== '' ? `<title>${esc(v.title)}</title>` : ''}${s}</g>`;
}

function wireColor(P: Palette, w: WireView) {
  return w.info.carries === 'proof' ? P.pipe : w.info.carries === 'type' ? P.type : P.belt;
}

function drawWire(w: WireView, o: DrawOpts): string {
  const { P } = o;
  const d = 'M' + w.path.map(p => `${n(p.x)} ${n(p.y)}`).join('L');
  const sel = o.selected?.kind === 'wire' && o.selected.id === w.wire.id;
  const color = w.info.error ? P.bad : wireColor(P, w);
  const width = wireWidth(w.info.carries);
  const dash = w.info.carries === 'type' ? ' stroke-dasharray="6 4"' : w.info.error ? ' stroke-dasharray="3 3"' : '';
  let s = '';
  if (sel) s += `<path d="${d}" fill="none" stroke="${P.select}" stroke-width="${width + 5}" stroke-linejoin="round" opacity=".7"/>`;
  s += `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round"${dash}/>`;
  s += `<path d="${d}" fill="none" stroke="transparent" stroke-width="12" stroke-linejoin="round"/>`;
  const tip = [w.info.type, w.info.error].filter(Boolean).join(' · ');
  return `<g data-wire="${esc(w.wire.id)}" class="wire ${w.info.carries}">${tip ? `<title>${esc(tip)}</title>` : ''}${s}</g>`;
}

function drawPill(q: Plug, o: DrawOpts, kind: string, boundary?: BoundaryTag, caption?: string) {
  const { P } = o;
  if (!q.pill || !q.text) return '';
  const stroke = q.error ? P.bad : kind === 'proof' ? P.pipe : kind === 'type' ? P.type : P.belt;
  const { x, y, w, h } = q.pill;
  const left = q.tag?.typed ? K.TYPEBOX : 0;
  // Zone result tags and block outlets turn the input tag's slant upside down.
  const flipped = q.tag?.result ?? !!q.outlet;
  const top = x + w - (flipped ? K.SLANT : 0);
  const bottom = x + w - (flipped ? 0 : K.SLANT);
  const outline = `<path data-plug-hit="" d="M${n(x + left)} ${n(y)}H${n(top)}L${n(bottom)} ${n(y + h)}H${n(x + left)}Z" fill="${P.pillFill}" stroke="${stroke}" stroke-width="1.8"/>`;
  const compartment = left ? `<path d="M${n(x + left)} ${n(y)}H${n(x)}v${h}h${left}" fill="none" stroke="${stroke}" stroke-width="1.8" pointer-events="none"/>` : '';
  const contentW = w - left - (q.tag || caption ? K.SLANT : K.SLANT / 2);
  const maxW = caption ? Math.max(captionWidth(w), textW(caption, CAPTION_SIZE)) : contentW - (q.tag ? 14 : 9);
  const size = caption ? CAPTION_SIZE : boundary && Math.max(boundary.size, Math.min(7, maxW / textW(boundary.text, 1)));
  return outline + compartment + label(caption ?? boundary?.text ?? q.text, x + left + contentW / 2, y + h / 2, maxW, { fill: P.text, anchor: 'middle', size });
}

// What a plug carries, for its colour: types are the type sockets and the outlets of types.
const plugKind = (q: Plug) => q.socket && ['type', 'resultType', 'domain', 'codomain', 'motive', 'index'].includes(q.socket.kind) ? 'type'
  : q.type === 'Prop' || q.type?.startsWith('Type') || q.type?.startsWith('Sort') ? 'type' : 'data';

function drawBoundary(tag: BoundaryTag, P: Palette): string {
  const { typePin, inputBox, size } = tag;
  const unit = size / 12;
  let s = `<g class="signature-boundary">`;
  if (inputBox) {
    const r = inputBox;
    s += rect(r, `data-plug-hit="" rx="${2 * unit}" fill="${P.pillFill}" stroke="${P.edge}" stroke-width="${1.7 * unit}"`);
    s += label(tag.text, r.x + r.w / 2, r.y + r.h / 2, r.w - 8 * unit, { size, anchor: 'middle', fill: P.text });
  }
  s += `<circle cx="${n(typePin.x)}" cy="${n(typePin.y)}" r="${4 * unit}" fill="${P.plugFill}" stroke="${P.type}" stroke-width="${1.8 * unit}" stroke-dasharray="${2.5 * unit} ${1.5 * unit}" pointer-events="none"/></g>`;
  return s;
}

function drawPlug(v: Part, q: Plug, o: DrawOpts, boundary?: BoundaryTag, caption?: string): string {
  const { P } = o;
  const attr = q.socket ? `data-socket="${esc(`${v.id}|${q.key}`)}"` : `data-outlet="${esc(`${v.id}|${q.key}`)}"`;
  const selected = o.selected?.kind === 'socket' && o.selected.id === v.id && portKey(o.selected.socket) === q.key
    || (o.selected?.kind === 'node' && o.selected.id === v.id && o.selected.outlet && portKey(o.selected.outlet) === q.key);
  const kind = plugKind(q);
  const color = q.error ? P.bad : kind === 'type' ? P.type : P.edge;
  const fill = q.missing && q.wireable ? P.open : q.wired || q.outlet ? P.plugFill : P.page;
  let s = `<rect data-plug-hit="" x="${n(q.at.x - 9)}" y="${n(q.at.y - 9)}" width="18" height="18" fill="transparent"/>`;
  if (q.pill && (!q.caption || caption)) {
    const bottom = v.y + v.h;
    if (q.outlet?.kind === 'out' && q.side === 'bottom' && q.pill.y > bottom) {
      s += `<path d="M${n(q.at.x)} ${n(bottom)}V${n(q.pill.y)}" stroke="${color}" stroke-width="2" pointer-events="none"/>`;
    }
    s += drawPill(q, o, kind, boundary, caption);
  }
  if (boundary) s += drawBoundary(boundary, P);
  s += `<circle cx="${n(q.at.x)}" cy="${n(q.at.y)}" r="${boundary?.inputBox ? 3.2 : 5}" fill="${fill}" stroke="${selected ? P.select : color}" stroke-width="${selected ? 3 : 1.7}"${kind === 'type' ? ' stroke-dasharray="2 1.5"' : ''}/>`;
  if (q.capped) s += `<rect x="${n(q.at.x - 8)}" y="${n(q.at.y - 9)}" width="16" height="5" rx="2" fill="${P.blue}" data-cap="${esc(`${v.id}|${q.key}`)}"/>`;
  const name = q.caption ? (q.socket?.kind === 'arg' && /^\d+$/.test(q.label) ? `arg ${q.label}` : socketName(q)) : q.label || q.text || q.key;
  const layer = q.socket && q.layer !== v.layer ? `layer ${q.layer}` : '';
  const tip = [name, q.type, layer, q.filled ? `inferred ${q.filled}` : '', q.error].filter(Boolean).join(' · ');
  return `<g ${attr} class="plug">${tip ? `<title>${esc(tip)}</title>` : ''}${s}</g>`;
}

function grip(v: Part, o: DrawOpts, scale: number) {
  const s = Math.max(9, 12 / scale), x = v.x + v.w, y = v.y + v.h;
  return `<g data-resize="${esc(v.id)}" class="resize-grip"><path d="M${n(x - 1)} ${n(y - 1)}l${n(-s)} 0l${n(s)} ${n(-s)}z" fill="${o.P.edge}"/></g>`;
}

function addPort(v: Part, o: DrawOpts) {
  const w = ADD_PORT_SIZE, x = v.x + headerWidth(v) - ADD_PORT_INSET - w, y = v.y + (K.TITLE - w) / 2;
  return `<g data-addport="${esc(v.id)}" class="add-port"><title>Add input</title>${rect({ x, y, w, h: w }, `fill="${o.P.plugFill}" stroke="${o.P.edge}" stroke-width="1.5" rx="4"`)}` +
    label('+', x + w / 2, y + w / 2, w, { fill: o.P.text, size: 14, anchor: 'middle' }) + '</g>';
}

function armDivider(left: Part, right: Part, P: Palette) {
  const id = esc(left.id), x = left.x + left.w + K.ARM_GUTTER / 2, y = left.y + 13;
  const value = Math.round(100 * left.w / (left.w + right.w));
  return `<g class="arm-divider" data-divider="${id}" data-board-focus="divider:${id}" tabindex="0" role="separator" aria-orientation="vertical" aria-label="${esc(`${left.title} / ${right.title}`)}" aria-valuenow="${value}">` +
    rect({ x: x - 10, y: y - 11, w: 20, h: 22 }, 'fill="transparent"') +
    rect({ x: x - 2, y: y - 8, w: 4, h: 16 }, `fill="${P.edge}" rx="2" pointer-events="none"`) + '</g>';
}

export function renderScene(scene: Scene, camera: Camera, o: DrawOpts): string {
  let zones = '', blocks = '', wires = '', plugs = '', grips = '';
  const insets = new Map<string, NonNullable<ReturnType<typeof signatureInset>>>();
  const captions = new Map<Plug, string>();
  for (const v of scene.nodes) {
    const inset = v.shape === 'block' && camera.scale >= PRESET.open && o.core ? signatureInset(v, camera.scale, o.core, o.P, (scene, signatureRoot) =>
      renderScene(scene, { x: 0, y: 0, scale: 1 }, { P: o.P, selected: null, signatureRoot, canResize: () => false })) : undefined;
    if (inset) insets.set(v.id, inset);
    if (!inset && !o.signatureRoot) for (const q of v.plugs) {
      const caption = socketCaption(q, camera.scale);
      if (caption) captions.set(q, caption);
    }
    if (v.shape === 'block') blocks += drawBlock(v, o, inset?.markup, captions);
    else {
      const hasAddPort = v.shape === 'zone' && (o.canAddPort?.(v.id) ?? false);
      zones += drawZone(v, o, hasAddPort);
      if (hasAddPort) plugs += addPort(v, o);
    }
    if (v.kind !== 'arm' && (o.canResize?.(v.id) ?? true)) grips += grip(v, o, camera.scale);
    if (v.shape === 'match' && o.canDivide) {
      const arms = scene.ctx.children.get(v.id) ?? [];
      for (let i = 0; i + 1 < arms.length; i++) grips += armDivider(scene.byId.get(arms[i])!, scene.byId.get(arms[i + 1])!, o.P);
    }
  }
  for (const v of scene.nodes) {
    const tags = insets.get(v.id)?.tags;
    for (const q of v.plugs) if (q.pill) plugs += drawPlug(v, q, o, tags?.get(q.key), captions.get(q));
    for (const q of v.plugs) if (!q.pill) plugs += drawPlug(v, q, o, tags?.get(q.key));
  }
  for (const w of scene.wires) wires += drawWire(w, o);
  const t = `translate(${n(-camera.x * camera.scale)} ${n(-camera.y * camera.scale)}) scale(${camera.scale})`;
  return `<g transform="${t}">${zones}${wires}${blocks}${grips}${plugs}</g>`;
}

// What follows the pointer: a placed block's outline.
export function ghost(r: Rect, P: Palette, ok = true) {
  return rect(r, `fill="${P.select}" fill-opacity=".15" stroke="${ok ? P.select : P.bad}" stroke-width="2" stroke-dasharray="6 4" vector-effect="non-scaling-stroke" pointer-events="none" rx="3"`);
}
export function previewPath(points: { x: number; y: number }[], P: Palette) {
  const d = 'M' + points.map(p => `${n(p.x)} ${n(p.y)}`).join('L');
  return `<path d="${d}" fill="none" stroke="${P.select}" stroke-width="3" stroke-dasharray="8 6" pointer-events="none" vector-effect="non-scaling-stroke"/>`;
}
