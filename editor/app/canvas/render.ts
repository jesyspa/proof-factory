// Drawing the scene as SVG: flat outlined boxes, plain wires, the layers as
// flat regions seen from above.
import type { Core } from '../../../core/checker.ts';
import { CLOSED_START, FAR_END, OPEN_START, PRESET } from '../camera.ts';
import type { Pt, Rect } from '../board.ts';
import { portKey } from '../../graph.ts';
import type { Selection } from '../view.ts';
import { GRID as GRID_STEP, K, portText, sortBadgeWidth, tagBox, tagCaption, tagLabel, tagOutline, tagTextW, textW } from './geometry.ts';
import type { Area } from '../interact/placement.ts';
import type { Aim } from '../state.ts';
import { dotCenter, frameOf, headerWidth, plugOf, route, stepsOf, wireUnit, shoulder } from './scene.ts';
import { visibleFloor } from './framing.ts';
import type { Part, Plug, Scene, WireView } from './scene.ts';
import { sortName } from './parts.ts';
import { insetFits, signatureInset } from './signature.ts';
import { compactTagText } from './tag-text.ts';
type Inset = NonNullable<ReturnType<typeof signatureInset>>;
import { drawPicture, INKS, pieces, valueWords } from './picture.ts';
import type { Ink, Piece } from './picture.ts';
import { PALETTES } from './theme.ts';
import type { Palette } from './theme.ts';
import { JOG, wireWidth } from './routing.ts';
import { partShade, shadeOf, wireShade } from './visible.ts';
import type { Range } from './visible.ts';

export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
export const MONO = "'PF Logic', 'JetBrains Mono', 'PF Symbols', monospace";
export const SANS = "'PF Sum', Inter, 'PF Symbols', system-ui, sans-serif";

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
  highlightInput?: boolean;
  canAddPort?: (id: string) => boolean;
  buildSteps?: (id: string) => { count: number; less: boolean; more: boolean } | undefined;
  canStepNumber?: (id: string) => { less: boolean; more: boolean } | undefined; // the −/+ on a Number block
  addPortRefusal?: (id: string) => string | undefined; // why the control is disabled
  canResize?: (id: string) => boolean;
  canDivide?: boolean;
  values?: ReadonlyMap<string, string>; // see `wireValues`
  outcome?: Outcome; // marked under the job's output
  labelOpen?: boolean; // see `openLabel`
  nameNote?: boolean; // see `nameLabel`
  unknownNote?: boolean; // see `unknownLabel`; on unless false
}

function zoneColors(P: Palette, v: Part): { fill: string; stroke: string } {
  if (v.kind === 'machine') return { fill: P.floor[1], stroke: P.edge };
  if (v.kind === 'arm') return { fill: P.floor[0], stroke: P.arm };
  if (v.kind === 'pi') return { fill: P.pi, stroke: P.blue };
  return { fill: P.lambda, stroke: P.lambdaEdge };
}

const { ADD_PORT_SIZE, ADD_PORT_INSET } = K;

function layerFill(box: Rect, fill: string, holes: Rect[]) {
  const outline = ({ x, y, w, h }: Rect) => `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}Z`;
  return `<path d="${[box, ...holes].map(outline).join('')}" fill="${fill}" fill-rule="evenodd" clip-rule="evenodd"/>`;
}

const darker = (hex: string, by: number) =>
  `#${[1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - by)).toString(16).padStart(2, '0')).join('')}`;

// A block's or Match's body. Inputs above its own layer stand on steps, part of
// its one outline, each a shade darker than the one below.
function body(v: Part, fill: string, frame: string): string {
  const steps = stepsOf(v);
  if (!steps.length) return rect(v, `fill="${fill}" ${frame} rx="3"`);
  const d = `M${n(v.x)} ${n(v.y + v.h)}H${n(v.x + v.w)}V${n(v.y)}` +
    steps.map(({ box }) => `H${n(box.x + box.w)}V${n(box.y)}`).join('') + `H${n(v.x)}Z`;
  return `<path d="${d}" fill="${fill}"/>` +
    steps.map(({ box }, i) => rect(box, `class="step" fill="${darker(fill, .06 * (i + 1))}"`)).join('') +
    `<path d="${d}" fill="none" ${frame} stroke-linejoin="round"/>`;
}

// A terraced zone's fills and one outline, drawn a layer at a time so that each
// fades with its layer. Higher layers are darker, as a block's steps are.
function terraces(v: Part, P: Palette, stroke: string, shade: (relative: number) => ReturnType<typeof shadeOf>): string {
  const floor = v.floor!, steps = v.steps!, right = v.x + v.w, bottom = v.y + v.h, low = shoulder(v);
  const line = (d: string) => `<path d="${d}" fill="none" ${stroke} stroke-linecap="round" stroke-linejoin="round"/>`;
  const tint = (i: number) => darker(P.floor[0], .06 * (i + 1));
  // The gutter around the floor is layer 1's, closed along its top while the
  // layer is hidden.
  const gutter = rect({ x: v.x, y: low, w: v.w, h: bottom - low }, `fill="${tint(0)}"`) +
    line(`M${n(v.x + steps[0].w)} ${n(low)}H${n(right)}V${n(bottom)}H${n(v.x)}V${n(floor.y)}`);
  return obscured(gutter, shade(1)) + obscured(floorFace(v, P), shade(0)) + steps.map((box, i) => {
    const above = steps[i + 1], foot = Math.min(box.y + box.h, low);
    return obscured(rect(box, `class="step" fill="${tint(i)}"`) +
      line(`M${n(box.x)} ${n(box.y + box.h)}V${n(box.y)}${above ? `M${n(above.x + above.w)} ${n(box.y)}` : ''}H${n(box.x + box.w)}V${n(foot)}`), shade(i + 1));
  }).join('');
}

// The floor inside a banded zone.
function floorFace(v: Part, P: Palette): string {
  const floor = v.floor!, bottom = floor.y + floor.h;
  const tag = v.plugs.find(q => q.tag?.result)?.pill;
  if (!tag) return rect(floor, `fill="${P.floor[0]}" stroke="${P.edge}" stroke-opacity=".85" stroke-width="2"`);
  // The result tag's lower edge supplies this section of the floor wall.
  const wall = `M${n(tag.x)} ${n(bottom)}H${n(floor.x)}V${n(floor.y)}H${n(floor.x + floor.w)}V${n(bottom)}H${n(tag.x + tag.w)}`;
  return rect(floor, `fill="${P.floor[0]}"`) + `<path d="${wall}" fill="none" stroke="${P.edge}" stroke-opacity=".85" stroke-width="2"/>`;
}

function obscured(markup: string, shade: ReturnType<typeof shadeOf>) {
  return shade ? `<g class="layer-obscured layer-${shade}" aria-hidden="true">${markup}</g>` : markup;
}

// The scrutinee's type with the part an arm receives lit: the occurrence of its
// input's type, taking a later one for a later arm.
export function splitType(scrutinee: string, input: string, index: number): [string, string, string] {
  const word = /[\p{L}\p{N}_'.]/u, found: number[] = [];
  for (let i = scrutinee.indexOf(input); input && i >= 0; i = scrutinee.indexOf(input, i + 1)) {
    if (!word.test(scrutinee[i - 1] ?? '') && !word.test(scrutinee[i + input.length] ?? '')) found.push(i);
  }
  const at = found[Math.min(index, found.length - 1)];
  return at === undefined ? [scrutinee, '', ''] : [scrutinee.slice(0, at), input, scrutinee.slice(at + input.length)];
}

const armInputs = (v: Part) => v.plugs.filter(q => q.outlet?.kind === 'port' && q.layer === v.layer).map(q => q.type ?? '?');

function armLabel(v: Part, o: DrawOpts, scale: number, index: number): string {
  const { P } = o, c = v.chip!, mid = c.x + c.w / 2;
  let s = '';
  const name = (y: number, size: number) => label(v.title, mid, y, c.w, { fill: P.text, font: SANS, size, anchor: 'middle', weight: 700 });
  if (scale >= OPEN_START && v.scrutinee) {
    const [before, lit, after] = splitType(v.scrutinee, armInputs(v)[0] ?? '', index);
    const dim = (t: string) => t && `<tspan fill="${P.muted}" font-weight="400">${esc(t)}</tspan>`;
    const long = textW(v.scrutinee) > c.w - 8;
    s += name(c.y + 8, K.NAME_FONT) + (long ? label(v.scrutinee, mid, c.y + 20, c.w - 8, { fill: P.muted, anchor: 'middle' })
      : `<text x="${n(mid)}" y="${n(c.y + 20)}" font-size="${K.TAG_FONT}" font-family="${MONO}" font-weight="700" fill="${P.text}" text-anchor="middle" dominant-baseline="central" xml:space="preserve">${dim(before)}${esc(lit)}${dim(after)}</text>`);
  } else s += name(c.y + c.h / 2, K.NAME_FONT);
  return `<g class="arm-label"><title>${esc(v.title)}</title>${s}</g>`;
}

const BEND = 5;

// How a Match passes values on, drawn as thin bands in the Match's color: the
// matched value goes to the inputs of every arm (to the label of an arm without
// any), and each arm's result becomes what the Match gives.
function matchFlow(v: Part, arms: Part[], P: Palette): string {
  const from = v.plugs.find(q => q.socket?.kind === 'scrutinee'), to = v.plugs.find(q => q.outlet?.kind === 'out');
  if (!from || !to || !arms.length) return '';
  const inputs = arms.flatMap(a => {
    const ports = a.plugs.filter(q => q.outlet?.kind === 'port').map(q => q.at.x);
    return (ports.length ? ports : [a.chip!.x + a.chip!.w / 2]).map(x => ({ x, y: a.y }));
  });
  const results = arms.flatMap(a => a.plugs.filter(q => q.socket?.kind === 'result').map(q => ({ x: q.at.x, y: a.y + a.h })));
  // Branches off one rail, each one stroke with rounded turns.
  const fork = (x: number, end: number, rail: number, branches: Pt[]) => {
    // A lone branch a few pixels off the trunk runs straight, not with a jog.
    if (branches.length === 1 && Math.abs(branches[0].x - x) < JOG) x = branches[0].x;
    return branches.map(p => {
      const across = Math.sign(p.x - x), into = Math.sign(rail - end), out = Math.sign(p.y - rail);
      const r = Math.min(BEND, Math.abs(p.x - x) / 2, Math.abs(rail - end), Math.abs(p.y - rail));
      return `M${n(x)} ${n(end)}V${n(rail - into * r)}Q${n(x)} ${n(rail)} ${n(x + across * r)} ${n(rail)}` +
        `H${n(p.x - across * r)}Q${n(p.x)} ${n(rail)} ${n(p.x)} ${n(rail + out * r)}V${n(p.y)}`;
    }).join('');
  };
  const bottom = v.y + v.h;
  const d = fork(from.at.x, v.y, v.y + K.TITLE + 7, inputs) + fork(to.at.x, bottom, bottom - K.ARM_FOOT / 2 - 2, results);
  return `<g class="match-flow" pointer-events="none"><path d="${d}" fill="none" stroke="${P.match}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></g>`;
}

function drawZone(v: Part, o: DrawOpts, hasAddPort: boolean, range: Range, scale: number, index: number, arms: Part[] = []): string {
  const { P } = o;
  const sel = o.selected?.kind === 'node' && o.selected.id === v.id && !o.selected.outlet;
  if (v.shape === 'match') {
    let s = body(v, P.floor[1], `stroke="${sel ? P.select : P.match}" stroke-width="${sel ? 3.5 : 3}"`);
    s += rect({ x: v.x + 1.5, y: v.y + 1.5, w: v.w - 3, h: K.TITLE - 1.5 }, `data-move-face="" fill="${P.floor[2]}"`);
    s += matchFlow(v, arms, P);
    s += label('Match', v.x + 10, v.y + K.TITLE / 2 + 1, v.w - 20, { fill: P.text, font: SANS, size: K.NAME_FONT, weight: 750 });
    if (v.armless || v.cramped) s += label(v.cramped ? 'Too small: resize it ◢' : 'no cases', v.x + v.w / 2, v.y + (v.h + K.TITLE) / 2, v.w - 12, { fill: v.cramped ? P.bad : P.muted, font: SANS, size: 12, anchor: 'middle' });
    return `<g data-node="${esc(v.id)}" class="part match${v.error ? ' error' : ''}">${s}</g>`;
  }
  const c = zoneColors(P, v);
  const root = v.kind === 'machine';
  const shade = (relative: number) => shadeOf(range, v.layer + relative);
  const holes = v.banded && !v.steps ? [v.floor, v.islands[0]].filter((r): r is Rect => !!r) : [];
  const fill = v.banded && !v.steps ? P.floor[1] : P.floor[0];
  let shell = holes.length ? layerFill(v, fill, holes) : rect(v, `fill="${fill}" rx="3"`);
  const border = rect(v, `fill="none" stroke="${sel ? P.select : v.error ? P.bad : c.stroke}" stroke-width="${root ? 2 : sel ? 3.5 : 2.5}" rx="3"`);
  const stroke = `stroke="${sel ? P.select : v.error ? P.bad : c.stroke}" stroke-width="${root ? 2 : sel ? 3.5 : 2.5}"`;
  let s = v.steps ? terraces(v, P, stroke, shade) : obscured(shell, shade(v.banded ? 1 : 0)) + border;
  const title = root || v.kind === 'arm' ? '' : v.title;
  const titleW = headerWidth(v);
  const titleSpace = titleW - K.TITLE_INSET - (hasAddPort ? ADD_PORT_SIZE + 2 * ADD_PORT_INSET : K.TITLE_INSET);
  if (!root) s += rect({ x: v.x + 1.25, y: v.y + 1.25, w: titleW - 2.5, h: K.TITLE - 2 }, `${v.kind === 'arm' ? '' : 'data-move-face="" '}fill="${v.steps ? 'transparent' : c.fill}"`);
  if (title) s += label(title, v.x + K.TITLE_INSET, v.y + K.TITLE / 2, titleSpace, { fill: P.text, font: SANS, size: K.NAME_FONT, weight: 750 });
  if (v.banded && !v.steps) {
    v.islands.forEach((r, i) => {
      const above = v.islands[i + 1];
      const body = above ? layerFill(r, P.floor[2], [above]) : rect(r, `fill="${P.floor[2]}"`);
      s += obscured(body + rect(r, `fill="none" stroke="${P.edge}" stroke-opacity=".8" stroke-width="2"`), shade(i + 2));
    });
  }
  if (v.floor && v.banded && !v.steps) s += obscured(floorFace(v, P), shade(0));
  if (v.chip) s += armLabel(v, o, scale, index);
  return `<g data-node="${esc(v.id)}" class="part zone ${v.kind}">${s}</g>`;
}

function blockColors(P: Palette, v: Part) {
  switch (v.kind) {
    case 'ctor': return { fill: P.ctor, stroke: P.ctorEdge };
    case 'build': return { fill: P.build, stroke: P.blue };
    case 'self': return { fill: P.self, stroke: P.selfEdge };
    case 'sort': case 'arrow': return { fill: P.typePlate, stroke: P.edge };
    default: return { fill: P.plate, stroke: P.edge };
  }
}

// A block's name: its connective's badge and word, with the Lean name under
// them zoomed in. From far away only the connective is large enough to read.
function blockTitle(v: Part, o: DrawOpts, scale: number): string {
  const { P } = o, mid = v.x + v.w / 2, y = v.y + v.h / 2;
  const text = (s: string, x: number, y: number, size: number, fill: string, w: number) => label(s, x, y, w, { fill, size, anchor: 'middle' });
  if (v.symbol && scale < FAR_END) return text(v.symbol, mid, y, 26, P.text, v.w);
  const sub = v.lean && scale >= OPEN_START;
  const line = sub ? y - 6.5 : y;
  if (!v.symbol) return text(v.title, mid, line, K.NAME_FONT, P.text, v.w - 12) + (sub ? text(v.lean!, mid, y + 6.5, K.TAG_FONT, P.muted, v.w - 6) : '');
  const wide = Math.min(textW(v.title, K.NAME_FONT), v.w - K.SYMBOL - 16), left = mid - (K.SYMBOL + 4 + wide) / 2;
  const size = sub ? K.SYMBOL - 3 : K.SYMBOL;
  return rect({ x: left, y: line - size / 2, w: K.SYMBOL, h: size }, `rx="3" fill="${v.kind === 'ctor' ? P.ctorEdge : P.edge}"`) +
    text(v.symbol, left + K.SYMBOL / 2, line, K.NAME_FONT, P.page, K.SYMBOL) +
    text(v.title, left + K.SYMBOL + 4 + wide / 2, line, K.NAME_FONT, P.text, wide + 1) +
    (sub ? text(v.lean!, mid, y + 6.5, K.TAG_FONT, P.muted, v.w - 6) : '');
}

const GRID = 'blueprint-grid';
const grid = (P: Palette) => `<defs><pattern id="${GRID}" width="12" height="12" patternUnits="userSpaceOnUse"><path d="M12 0H0V12" fill="none" stroke="${P.blue}" stroke-opacity=".16"/></pattern></defs>`;

// A blueprint is a sheet of gridded paper with a folded corner, under what it
// is a blueprint of.
export function drawSheet(v: Part, o: DrawOpts): string {
  const { P } = o, { x, y, w, h } = v.sheet!, f = K.SHEET;
  const sel = o.selected?.kind === 'node' && o.selected.id === v.id && !o.selected.outlet;
  // A terraced zone's sheet steps with it, a margin out.
  const steps = v.steps?.toReversed() ?? [];
  const first = steps.length ? steps[0].x + steps[0].w + f * v.unit : x + w;
  const down = steps.map((r, i) => `V${n((steps[i + 1]?.y ?? shoulder(v)) - f)}H${n(steps[i + 1] ? steps[i + 1].x + steps[i + 1].w + f : x + w)}`).join('');
  const d = `M${n(x)} ${n(y)}H${n(first - f)}L${n(first)} ${n(y + f)}${down}V${n(y + h)}H${n(x)}Z`;
  return `<g data-node="${esc(v.id)}" class="part sheet"><path data-move-face="" d="${d}" fill="${P.sheet}" stroke="${sel ? P.select : P.blue}" stroke-width="1.8"/>` +
    `<path d="${d}" fill="url(#${GRID})" pointer-events="none"/>` +
    `<path d="M${n(first - f)} ${n(y)}V${n(y + f)}H${n(first)}Z" fill="${P.fold}" stroke="${P.blue}" stroke-width="1.5"/></g>`;
}

function drawBlock(v: Part, o: DrawOpts, opened: boolean, scale: number): string {
  const { P } = o;
  const sel = o.selected?.kind === 'node' && o.selected.id === v.id && !o.selected.outlet;
  const c = blockColors(P, v);
  let s = '';
  const frame = `stroke="${sel ? P.select : v.error ? P.bad : c.stroke}" stroke-width="${sel ? 3 : 2}"`;
  s += body(v, c.fill, frame);
  if (!opened) s += blockTitle(v, o, scale);
  return `<g data-node="${esc(v.id)}" class="part block ${v.kind}">${v.title !== '' ? `<title>${esc(v.title)}</title>` : ''}${s}</g>`;
}

function wireColor(P: Palette, w: WireView) {
  return w.info.carries === 'proof' ? P.pipe : w.info.carries === 'type' ? P.type : P.belt;
}

const FLOW_LIMIT = 40;
const HOP = 6;
// Where each wire's level runs cross another outlet's upright ones, by wire and
// segment: it hops up over them, so that no crossing reads as a junction.
export function hops(wires: readonly WireView[]): Map<string, number[][]> {
  const source = (w: WireView) => `${w.wire.from.node}|${portKey(w.wire.from.port)}`;
  const uprights = wires.flatMap(w => w.path.slice(1).flatMap((b, i) => {
    const a = w.path[i];
    if (a.x !== b.x) return [];
    const lo = Math.min(a.y, b.y), hi = Math.max(a.y, b.y);
    return [{ source: source(w), x: a.x, lo, hi }];
  }));
  return new Map(wires.map(w => [w.wire.id, w.path.slice(1).map((b, i) => {
    const a = w.path[i];
    if (a.y !== b.y) return [];
    const lo = Math.min(a.x, b.x) + HOP, hi = Math.max(a.x, b.x) - HOP;
    const xs = uprights.filter(u => u.source !== source(w) && u.x > lo && u.x < hi && a.y > u.lo + 1 && a.y < u.hi - 1)
      .map(u => u.x);
    // Crossings too close for two hops share the first.
    const spaced = xs.sort((p, q) => p - q).filter((x, k, all) => !k || x - all[k - 1] >= 2 * HOP);
    return b.x < a.x ? spaced.reverse() : spaced;
  })]));
}

function pathData(path: readonly Pt[], over: number[][] = []): string {
  return `M${n(path[0].x)} ${n(path[0].y)}` + path.slice(1).map((b, i) => {
    const dir = Math.sign(b.x - path[i].x);
    return (over[i] ?? []).map(x => `L${n(x - dir * HOP)} ${n(b.y)}A${HOP} ${HOP} 0 0 ${dir > 0 ? 1 : 0} ${n(x + dir * HOP)} ${n(b.y)}`).join('') + `L${n(b.x)} ${n(b.y)}`;
  }).join('');
}

function drawWire(w: WireView, scene: Scene, o: DrawOpts, over?: number[][], tube?: string): string {
  const { P } = o;
  const sel = o.selected?.kind === 'wire' && o.selected.id === w.wire.id;
  const color = w.info.error ? P.bad : wireColor(P, w);
  const full = scene.full ?? scene;
  const a = plugOf(full.byId.get(w.wire.from.node), 'outlet', portKey(w.wire.from.port));
  const b = plugOf(full.byId.get(w.wire.to.node), 'socket', portKey(w.wire.to.port));
  const unit = a && b ? wireUnit(a, b) : 1;
  const width = wireWidth(w.info.carries) * unit;
  const dash = w.info.error ? `${n(3 * unit)} ${n(3 * unit)}` : '';
  const tip = [w.info.type, w.info.error].filter(Boolean).join(' · ');
  const shade = wireShade(scene, w);
  const d = pathData(w.path, over);
  // A function runs in a hollow double line, a value in a solid one.
  const outer = w.info.tool ? width + 3 * unit : width;
  let s = '';
  if (sel && !shade) s += `<path d="${d}" fill="none" stroke="${P.select}" stroke-width="${outer + 5}" stroke-linejoin="round" opacity=".7"/>`;
  const paint = tube ?? d;
  if (paint) {
    s += `<path d="${paint}" fill="none" stroke="${color}" stroke-width="${outer}" stroke-linejoin="round" stroke-linecap="round"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
    if (w.info.tool) s += `<path d="${paint}" fill="none" stroke="${P.page}" stroke-width="${n(outer - 3 * unit)}" stroke-linejoin="round" stroke-linecap="round"/>`;
  }
  // Dots drift from outlet to socket. Large boards skip them to keep animation cheap.
  if (paint && !shade && !w.info.error && full.wires.length <= FLOW_LIMIT) {
    const gap = n(16 * unit);
    s += `<path class="flow" d="${paint}" fill="none" stroke="${w.info.tool ? color : P.page}" stroke-opacity=".75" stroke-width="${n(width * .5)}" stroke-linecap="round" stroke-dasharray="0.1 ${gap}" style="--gap:${gap}px" pointer-events="none"/>`;
  }
  if (!shade) s += `<path d="${d}" fill="none" stroke="transparent" stroke-width="12" stroke-linejoin="round"/>`;
  return obscured(`<g data-wire="${esc(w.wire.id)}" class="wire ${w.info.carries}${w.wire.locked && w.info.layer > 0 ? ' context' : ''}">${tip ? `<title>${esc(tip)}</title>` : ''}${s}</g>`, shade);
}

function sortBadge(level: number, x: number, y: number, P: Palette) {
  const w = sortBadgeWidth(level);
  const glyph = level === 0 ? 'P' : level === 1 ? 'T' : `T${String(level - 1).replace(/\d/g, d => '₀₁₂₃₄₅₆₇₈₉'[+d])}`;
  const name = sortName(level);
  return `<g data-sort-badge="${name}" pointer-events="none"><title>Type: ${name}</title>` +
    rect({ x: x - w / 2, y: y - 7, w, h: 14 }, `fill="${P.type}" rx="4"`) +
    label(glyph, x, y, w, { size: K.TAG_FONT, fill: P.pillFill, anchor: 'middle', font: SANS, weight: 750 }) + '</g>';
}

function tagContent(q: Plug, room: Rect, box: Rect, P: Palette, typeSocket: boolean) {
  // The label gives way to the dot on its edge.
  const y = room.y + room.h / 2 + (q.pill && (q.side === 'top' || q.side === 'bottom') ? q.side === 'top' ? 1 : -1 : 0);
  const available = room.w - K.TAG_PAD + 1e-6;
  let text = tagCaption(q, q.text ?? '');
  const needed = q.layer > 0 || q.makes ? tagTextW(text) : tagTextW(q.text ?? '');
  if (needed > available) text = compactTagText(text, Math.floor(available / tagTextW('m')));
  return (text ? label(text, room.x + room.w / 2, y, Infinity, { size: K.TAG_FONT, fill: P.text, anchor: 'middle' }) : '');
}

// A socket waiting for a wire is outlined orange like its dot; red is only for
// what is wrong.
const needsWire = (q: Plug) => q.missing && q.wireable && !q.later;
const outlineOf = (q: Plug, P: Palette) => needsWire(q) ? P.open : q.error && !q.missing ? P.bad : undefined;

// What fades from the board when it is zoomed far out; see `detailShown`.
const zoomDetail = (markup: string) => `<g class="zoom-detail">${markup}</g>`;

// A port tag; see `tagOutline` for its shape.
function drawPill(q: Plug, o: DrawOpts, kind: string, typed: boolean, inner: boolean) {
  const { P } = o;
  if (!q.pill || q.text === undefined) return '';
  const stroke = outlineOf(q, P) ?? (kind === 'proof' ? P.pipe : kind === 'type' ? P.type : P.belt);
  const side = q.side === 'left' ? 'right' : q.side, boxed = !!q.boxed, box = tagBox(q.pill, 1, boxed);
  // A tag with nothing to say is only a stub from its wall to its plug.
  if (!q.text && !boxed) {
    const wall = side === 'right' ? { x: q.pill.x, y: q.at.y } : { x: q.at.x, y: side === 'top' ? q.pill.y + q.pill.h : q.pill.y };
    return rect(q.pill, 'data-plug-hit="" fill="transparent"') +
      `<path d="M${n(wall.x)} ${n(wall.y)}L${n(q.at.x)} ${n(q.at.y)}" stroke="${stroke}" stroke-width="3"/>`;
  }
  const outline = `<path data-plug-hit="" d="M${tagOutline(q.pill, side, 1, boxed).map(p => `${n(p.x)} ${n(p.y)}`).join('L')}Z" fill="${P.pillFill}" stroke="${stroke}" stroke-width="1.8"/>`;
  // A stem, or a type socket reserved for the open zoom's inset, draws no box.
  const compartment = !q.tag?.typeSocket && !typed ? ''
    : rect(box, `data-plug-hit="" fill="transparent" stroke="${stroke}" stroke-width="1.8"`);
  const content = tagContent(q, tagLabel(q.pill, boxed), box, P, typed || !!q.tag?.typeSocket);
  return outline + compartment + (inner ? zoomDetail(content) : content);
}

// What a plug carries, for its color: types are the type sockets and the outlets of types.
const plugKind = (q: Plug) => q.socket && ['type', 'resultType', 'domain', 'codomain', 'motive', 'index'].includes(q.socket.kind) ? 'type'
  : q.sort !== undefined ? 'type' : 'data';

function drawInset(v: Part, inset: Inset, P: Palette): string {
  let body = '';
  for (const w of inset.wires) {
    const color = w.kind === 'type' ? P.type : P.belt;
    const d = 'M' + w.path.map(p => `${n(p.x)} ${n(p.y)}`).join('L');
    body += `<path d="${d}" fill="none" stroke="${color}" stroke-width="${wireWidth(w.kind)}" stroke-linejoin="round"/>`;
  }
  const dot = ({ x, y }: { x: number; y: number }, color: string, r = 3) => `<circle cx="${n(x)}" cy="${n(y)}" r="${r}" fill="${P.plugFill}" stroke="${color}" stroke-width="1.5"/>`;
  for (const b of inset.blocks) {
    const { x, y, w, h } = b.box;
    body += rect(b.box, `fill="${P.typePlate}" stroke="${P.edge}" stroke-width="1.5" rx="3"`) +
      label(b.text, x + w / 2, y + h / 2, w - 8, { fill: P.text, anchor: 'middle' });
    for (const q of b.inputs) body += dot(q.at, P.belt);
    body += dot(b.output.at, P.type);
  }
  for (const q of inset.values) {
    // An input on a step is further from the diagram: bring its lead down.
    const x = v.x + q.at.x * inset.unit;
    const tag = v.plugs.find(p => p.side === 'top' && p.pill && p.pill.y + p.pill.h < v.y - .5 && Math.abs(p.at.x - x) < .5);
    if (tag) body += `<path d="M${n(q.at.x)} ${n((tag.pill!.y + tag.pill!.h - v.y) / inset.unit)}V${n(q.at.y)}" stroke="${P.type}" stroke-width="${wireWidth('type')}"/>`;
    body += dot(q.at, P.edge, 4);
  }
  return `<g class="signature-inset" transform="translate(${v.x} ${v.y}) scale(${inset.unit})" pointer-events="none">${body}</g>`;
}

function typeTerminal(v: Part, q: Plug, P: Palette, unit: number) {
  const box = tagBox(q.pill!);
  const x = box.x + box.w / 2, y = box.y + box.h / 2;
  const angle = q.side === 'right' ? 0 : q.side === 'top' ? -90 : 90;
  const start = q.side === 'right' ? v.x + v.w - x : q.side === 'top' ? y - v.y : v.y + v.h - y;
  const arrow = 3.5 * unit;
  return `<g class="signature-type-socket" transform="translate(${n(x)} ${n(y)}) rotate(${angle})" pointer-events="none">` +
    `<path d="M${n(start)} 0H${n(-arrow)}" fill="none" stroke="${P.type}" stroke-width="${wireWidth('type') * unit}"/>` +
    `<path d="M0 0L${n(-2 * arrow)} ${n(-arrow)}V${n(arrow)}Z" fill="${P.type}"/></g>`;
}

// What is drawn at a smaller scale is drawn at its own size, then scaled about `at`.
function scaledAbout(at: Pt, u: number, markup: string) {
  return u === 1 ? markup : `<g transform="translate(${n(at.x)} ${n(at.y)}) scale(${+u.toFixed(4)}) translate(${n(-at.x)} ${n(-at.y)})">${markup}</g>`;
}

// A part at its own size, about its corner.
function ownSize(v: Part): Part {
  const u = v.unit;
  if (u === 1) return v;
  const pt = (p: Pt) => ({ x: v.x + (p.x - v.x) / u, y: v.y + (p.y - v.y) / u });
  const box = (r: Rect) => ({ ...pt(r), w: r.w / u, h: r.h / u });
  return {
    ...v, w: v.w / u, h: v.h / u, ...(v.floor ? { floor: box(v.floor) } : {}), ...(v.sheet ? { sheet: box(v.sheet) } : {}), ...(v.steps ? { steps: v.steps.map(box) } : {}), islands: v.islands.map(box), unit: 1,
    plugs: v.plugs.map(q => ({ ...q, at: pt(q.at), ...(q.pill ? { pill: box(q.pill) } : {}), unit: (q.unit ?? u) / u })),
  };
}

function drawPlug(v: Part, q: Plug, o: DrawOpts, inset?: Inset): string {
  const u = q.unit ?? 1;
  if (u === 1) return drawOwnPlug(v, q, o, inset);
  // A small tag is drawn at its own size about its corner.
  const anchor = q.pill ?? q.at;
  const own: Plug = { ...q, unit: 1, at: { x: anchor.x + (q.at.x - anchor.x) / u, y: anchor.y + (q.at.y - anchor.y) / u }, nudge: (q.nudge ?? 0) / u,
    ...(q.pill ? { pill: { x: q.pill.x, y: q.pill.y, w: q.pill.w / u, h: q.pill.h / u } } : {}) };
  return scaledAbout(anchor, u, drawOwnPlug(v, own, o, inset));
}

// A Match's result type on its band; its square is where a type wire ends.
function drawBadge(q: Plug, o: DrawOpts, level: number | undefined) {
  const { P } = o, { x, y, w, h } = q.pill!;
  return rect(q.pill!, `data-plug-hit="" rx="3" fill="${P.pillFill}" stroke="${outlineOf(q, P) ?? P.type}" stroke-width="1.5"`) +
    (level === undefined ? rect({ x: x + 3, y: y + 3, w: h - 6, h: h - 6 }, `rx="2" fill="none" stroke="${P.type}"`) : sortBadge(level, q.at.x, q.at.y, P)) +
    label(q.text ?? '?', x + (w + h) / 2 - 2, y + h / 2, w - h - 4, { size: K.TAG_FONT, fill: P.text, anchor: 'middle' });
}

function drawOwnPlug(v: Part, q: Plug, o: DrawOpts, inset?: Inset): string {
  const { P } = o;
  const attr = q.socket ? `data-socket="${esc(`${v.id}|${q.key}`)}"` : `data-outlet="${esc(`${v.id}|${q.key}`)}"`;
  const selected = o.selected?.kind === 'socket' && o.selected.id === v.id && portKey(o.selected.socket) === q.key
    || (o.selected?.kind === 'node' && o.selected.id === v.id && o.selected.outlet && portKey(o.selected.outlet) === q.key);
  const kind = plugKind(q);
  const color = outlineOf(q, P) ?? (kind === 'type' ? P.type : P.edge);
  // A type the game infers fills its dot, with no wire, so it reads as filled rather than empty.
  const inferred = kind === 'type' && !!q.filled && !q.wired && !q.missing && !q.error;
  const fill = needsWire(q) ? P.open : inferred ? color : q.wired || q.outlet ? P.plugFill : P.page;
  let s = `<rect data-plug-hit="" x="${n(q.at.x - 9)}" y="${n(q.at.y - 9)}" width="18" height="18" fill="transparent"/>`;
  const typed = !!inset?.keys.has(q.key) && !!q.pill;
  if (q.badge) s += drawBadge(q, o, v.result?.level);
  // Far out, a part inside the board says only what it gives.
  else if (q.pill && (q.side === 'left' || q.side === 'right')) {
    const { x, y, w, h } = q.pill;
    const top = q.side === 'left' ? x + K.SLANT : x + w;
    const bottom = q.side === 'left' ? x : x + w - K.SLANT;
    const wall = q.side === 'left' ? x + w : x;
    s += `<path data-plug-hit="" d="M${n(wall)} ${n(y)}H${n(top)}L${n(bottom)} ${n(y + h)}H${n(wall)}Z" fill="${P.pillFill}" stroke="${outlineOf(q, P) ?? P.belt}" stroke-width="1.7"/>`;
  } else if (q.pill) s += drawPill(q, o, kind, typed, v.kind !== 'machine' && q.outlet?.kind !== 'out');
  if (typed) s += typeTerminal(v, q, P, inset!.unit);
  // The badge shows a dot only while a wire ends there or one is missing.
  const dot = dotCenter(q);
  if (!q.badge || q.wired || (q.missing && !q.later) || selected) s += `<circle cx="${n(dot.x)}" cy="${n(dot.y)}" r="${K.PLUG_R}" fill="${fill}" stroke="${selected ? P.select : color}" stroke-width="${selected ? 3 : 1.7}"${kind === 'type' && !inferred ? ' stroke-dasharray="2 1.5"' : ''}/>`;
  if (q.capped) {
    const cap = q.side === 'left' || q.side === 'right' ? { x: q.at.x + (q.side === 'left' ? -9 : 4), y: q.at.y - 8, w: 5, h: 16 } : { x: q.at.x - 8, y: q.at.y - 9, w: 16, h: 5 };
    s += rect(cap, `rx="2" fill="${P.blue}" data-cap="${esc(`${v.id}|${q.key}`)}"`);
  }
  const layer = q.socket && q.layer !== v.layer ? `layer ${q.layer}` : '';
  const tip = [q.badge ? `result type : ${q.text}` : portText(q), layer, q.filled ? `inferred ${q.filled}` : '', q.error].filter(Boolean).join(' · ');
  return `<g ${attr} class="plug">${tip ? `<title>${esc(tip)}</title>` : ''}${s}</g>`;
}

// Marks what stands where a Match short of room would grow.
function inTheWay(scene: Scene, P: Palette) {
  const full = scene.full ?? scene;
  return full.nodes.flatMap(v => v.blockers ?? []).map(id => {
    const b = full.byId.get(id);
    if (!b) return '';
    const box = { x: b.x - 8, y: b.y - 22, w: b.w + 16, h: b.h + 44 };
    return `<g class="blocker" data-blocker="${esc(id)}" pointer-events="none">` +
      rect(box, `rx="6" fill="none" stroke="${P.bad}" stroke-width="3" stroke-dasharray="8 5"`) +
      label('In the way', box.x + box.w / 2, box.y - 9, 90, { size: K.NAME_FONT, fill: P.bad, font: SANS, anchor: 'middle', weight: 750 }) + '</g>';
  }).join('');
}

// Says what a `?` in a tag means, beside one of them: where it covers least of
// the board and stays on the board, by the lowest tag of those as clear,
// which leaves the highest to the orange label. `others` are the values and
// notes already drawn there.
function unknownLabel(scene: Scene, P: Palette, others: readonly Rect[]) {
  const full = scene.full ?? scene;
  const unknown = full.nodes.flatMap(v => v.plugs)
    .filter(q => q.pill && q.text?.includes('?') && !shadeOf(scene.range, q.layer))
    .toSorted((a, b) => b.at.y - a.at.y || b.at.x - a.at.x);
  if (!unknown.length) return '';
  // Two lines, narrow enough for the free floor of an arm.
  const lines = ['? : type set by', 'what you pipe'], w = Math.max(...lines.map(t => textW(t, K.NAME_FONT))) + 16, h = 38;
  // A zone, Match or arm is open floor inside its walls.
  const walls = ({ x, y, w, h }: Rect): Rect[] => [{ x, y, w, h: 4 }, { x, y: y + h - 4, w, h: 4 }, { x, y, w: 4, h }, { x: x + w - 4, y, w: 4, h }];
  const taken: Rect[] = [...others, ...full.nodes.flatMap(v => [...v.shape === 'block' ? [v] : walls(v), ...v.sheet ? frameOf(v, v.sheet) : [], ...v.plugs.flatMap(q => q.pill ?? [])]),
    ...full.wires.flatMap(({ path }) => path.slice(1).map((b, i) => ({ x: Math.min(path[i].x, b.x) - 3, y: Math.min(path[i].y, b.y) - 3, w: Math.abs(b.x - path[i].x) + 6, h: Math.abs(b.y - path[i].y) + 6 })))];
  const shared = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
    * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const covered = (a: Rect) => taken.reduce((sum, b) => sum + shared(a, b), a.w * a.h - shared(a, full.nodes[0]));
  const box = unknown.flatMap(({ pill }) => {
    const middle = pill!.y + pill!.h / 2 - h / 2, centerd = pill!.x + pill!.w / 2 - w / 2;
    const right = pill!.x + pill!.w + 8, left = pill!.x - w - 8;
    return [0, 30, -30].flatMap(dy => [{ x: right, y: middle + dy }, { x: left, y: middle + dy }])
      .concat([8, 38].flatMap(gap => [{ x: centerd, y: pill!.y + pill!.h + gap }, { x: centerd, y: pill!.y - h - gap }]));
  }).map(p => ({ ...p, w, h })).reduce((a, b) => (covered(b) < covered(a) ? b : a));
  return `<g class="unknown-label" pointer-events="none">` + rect(box, `rx="5" fill="${P.pillFill}" stroke="${P.muted}"`) +
    lines.map((t, i) => label(t, box.x + w / 2, box.y + 11 + 16 * i, w - 8, { size: K.NAME_FONT, fill: P.text, font: SANS, anchor: 'middle' })).join('') + '</g>';
}

const OPEN_NOTE = 'Orange: needs a pipe';
function openLabelSpot(scene: Scene) {
  const open = (scene.full ?? scene).nodes.flatMap(v => v.plugs)
    .filter(q => needsWire(q) && !shadeOf(scene.range, q.layer));
  if (!open.length) return;
  const q = open.reduce((a, b) => b.at.y < a.at.y ? b : a);
  const w = textW(OPEN_NOTE, K.NAME_FONT) + 20;
  // Raised clear of the neighboring sockets.
  return { q, box: { x: q.side === 'left' ? q.at.x - 16 - w : q.at.x + 16, y: q.at.y - 52, w, h: 26 } };
}

// Says what an orange dot means, beside the highest one on the board.
function openLabel(scene: Scene, P: Palette) {
  const spot = openLabelSpot(scene);
  if (!spot) return '';
  const { q, box } = spot, { w } = box;
  return `<g class="open-label" pointer-events="none">` +
    `<path d="M${n(q.at.x)} ${n(q.at.y)}L${n(q.side === 'left' ? box.x + box.w - 12 : box.x + 12)} ${n(box.y + box.h)}" stroke="${P.open}" stroke-width="3"/>` +
    rect(box, `rx="6" fill="${P.open}"`) +
    label(OPEN_NOTE, box.x + box.w / 2, box.y + box.h / 2, w - 8, { size: K.NAME_FONT, fill: '#18211b', anchor: 'middle', weight: 750 }) + '</g>';
}

// Says what a name on an input is for, below the first named input of the
// board's root zone and its example value, until the player closes it or
// edits the board.
const NAME_NOTE = 'A name tells inputs of one type apart';
function nameLabel(scene: Scene, P: Palette) {
  const root = (scene.full ?? scene).nodes[0];
  const q = root.plugs.find(q => q.outlet?.kind === 'port' && q.showName && q.label && q.pill && !shadeOf(scene.range, q.layer));
  if (!q) return '';
  const pill = q.pill!, w = textW(NAME_NOTE, K.NAME_FONT) + 44, h = 26;
  const box = { x: pill.x, y: pill.y + pill.h + 56, w, h };
  const from = { x: pill.x + 14, y: pill.y + pill.h };
  return `<g class="name-label" data-dismiss-note="">` +
    `<path d="M${n(from.x)} ${n(from.y)}L${n(box.x + 14)} ${n(box.y)}" stroke="${P.edge}" stroke-width="3"/>` +
    rect(box, `rx="6" fill="${P.pillFill}" stroke="${P.edge}" stroke-width="2"`) +
    label(NAME_NOTE, box.x + (w - 24) / 2, box.y + h / 2, w - 32, { size: K.NAME_FONT, fill: P.text, anchor: 'middle', weight: 750 }) +
    label('×', box.x + w - 14, box.y + h / 2, 16, { size: 18, fill: P.muted, anchor: 'middle', weight: 750 }) + '</g>';
}

// Grips keep a readable size on screen, so they follow the scale between redraws.
export const gripTransform = (scale: number) => `scale(${n(Math.max(8, 16 / scale))})`;

// Every side and corner resizes; the mark stands in the bottom right one. A
// block's handles lie over the tags standing on it, which can fill its top.
function grip(v: Part, o: DrawOpts, scale: number) {
  const data = (edges: string, kind = '') => `data-resize="${esc(v.id)}" data-edges="${edges}"${v.shape === 'block' ? ' data-over=""' : ''} class="resize-edge ${edges}${kind}"`;
  const frame = ({ x, y, w, h }: Rect, kind = '', width = '', stepped?: { top: number; side: number }) => {
    const top = stepped?.top ?? w, side_ = stepped?.side ?? y;
    const side = (edges: string, x: number, y: number, d: string) => `<path ${data(edges, kind)}${width} d="M${n(x)} ${n(y)}${d}"/>`;
    const corner = (edges: string, x: number, y: number) =>
      `<g ${data(edges, kind)} transform="translate(${n(x)} ${n(y)})"><rect data-grip="" transform="${gripTransform(scale)}" x="-.5" y="-.5" width="1" height="1"/></g>`;
    return side('n', x, y, `h${n(top)}`) + side('s', x, y + h, `h${n(w)}`) + side('w', x, y, `v${n(h)}`) + side('e', x + w, side_, `v${n(y + h - side_)}`) +
      corner('nw', x, y) + corner('ne', x + top, y) + corner('sw', x, y + h) + corner('se', x + w, y + h);
  };
  // The mark shows on hover; also on the selection, and where a Match asks for room.
  const shown = v.cramped || (o.selected?.kind === 'node' && o.selected.id === v.id);
  // The whole of a blueprint's margin resizes, not only the part inside it.
  const s = v.sheet, half = K.SHEET / 2;
  const sheet = s ? frame({ x: s.x + half, y: s.y + half, w: s.w - K.SHEET, h: s.h - K.SHEET }, ' resize-band', ` stroke-width="${K.SHEET + 6}"`) : '';
  return sheet + frame(v, '', '', v.steps && { top: headerWidth(v), side: v.floor!.y }) +
    `<g data-resize="${esc(v.id)}" class="resize-grip${shown ? ' shown' : ''}" transform="translate(${n(v.x + v.w - 1)} ${n(v.y + v.h - 1)})"><title>Drag to resize</title><path data-grip="" transform="${gripTransform(scale)}" d="M0 0h-1l1 -1z" fill="${v.cramped ? o.P.bad : o.P.edge}"/></g>`;
}

function addPort(v: Part, o: DrawOpts) {
  const w = ADD_PORT_SIZE, x = v.x + headerWidth(v) - ADD_PORT_INSET - w, y = v.y + (K.TITLE - w) / 2;
  const refused = o.addPortRefusal?.(v.id);
  return `<g data-addport="${esc(v.id)}" class="add-port"${refused ? ' aria-disabled="true" opacity="0.45"' : ''}><title>${esc(refused ?? 'Add input')}</title>${rect({ x, y, w, h: w }, `fill="${o.P.plugFill}" stroke="${o.P.edge}" stroke-width="1.5" rx="4"`)}` +
    label('+', x + w / 2, y + w / 2, w, { fill: o.P.text, size: 14, anchor: 'middle' }) + '</g>';
}

function stepButtons(v: Part, o: DrawOpts, can: { less: boolean; more: boolean }) {
  const w = 18, gap = 4, x = v.x + v.w / 2 - w - gap / 2, y = v.y - w - 3;
  const one = (delta: -1 | 1, dx: number, text: string, on: boolean, name: string) =>
    `<g data-stepnumber="${esc(v.id)}" data-delta="${delta}" class="add-port"${on ? '' : ' aria-disabled="true" opacity="0.45"'}><title>${name}</title>${rect({ x: x + dx, y, w, h: w }, `fill="${o.P.plugFill}" stroke="${o.P.edge}" stroke-width="1.5" rx="4"`)}` +
    label(text, x + dx + w / 2, y + w / 2, w, { fill: o.P.text, size: 14, anchor: 'middle' }) + '</g>';
  return one(-1, 0, '−', can.less, 'Decrease number') + one(1, w + gap, '+', can.more, 'Increase number');
}

function buildButtons(v: Part, o: DrawOpts, scene: Scene) {
  const can = o.buildSteps?.(v.id);
  if (!can) return '';
  const last = v.plugs.find(q => q.socket?.kind === 'arg' && q.socket.index === can.count - 1);
  if (!last?.pill || shadeOf(scene.range, last.layer)) return '';
  const { x, y, w, h } = last.pill, end = x + w;
  const next = Math.max(...v.plugs.flatMap(q => q.socket?.kind === 'arg' && q.pill ? [q.pill.x + q.pill.w] : []));
  const at = (delta: -1 | 1, cx: number, cy: number, glyph: string, enabled: boolean) =>
    `<g data-stepbuild="${esc(v.id)}" data-delta="${delta}" class="add-port"${enabled ? '' : ' aria-disabled="true" opacity="0.45" pointer-events="none"'}>` +
    `<title>${delta < 0 ? 'Remove last input' : 'Add input'}</title>` +
    rect({ x: cx - 11, y: cy - 11, w: 22, h: 22 }, 'fill="transparent"') +
    rect({ x: cx - 7, y: cy - 7, w: 14, h: 14 }, `rx="${delta < 0 ? 7 : 4}" fill="${o.P.plugFill}" stroke="${o.P.edge}" stroke-width="1.5"`) +
    label(glyph, cx, cy, 14, { fill: o.P.text, size: 13, anchor: 'middle' }) + '</g>';
  return (can.less ? at(-1, end - 2, y, '×', true) : '') + at(1, next + 19, y + h / 2, '+', can.more);
}

function armDivider(left: Part, right: Part, P: Palette) {
  const id = esc(left.id), x = left.x + left.w + K.ARM_GUTTER / 2, y = left.y + 13;
  const value = Math.round(100 * left.w / (left.w + right.w));
  return `<g class="arm-divider" data-divider="${id}" data-board-focus="divider:${id}" tabindex="0" role="separator" aria-orientation="vertical" aria-label="${esc(`${left.title} / ${right.title}`)}" aria-valuenow="${value}">` +
    rect({ x: x - 10, y: y - 11, w: 20, h: 22 }, 'fill="transparent"') +
    rect({ x: x - 2, y: y - 8, w: 4, h: 16 }, `fill="${P.edge}" rx="2" pointer-events="none"`) + '</g>';
}

// The point a fraction of the way along a path.
function along(path: readonly Pt[], fraction: number): Pt {
  const lengths = path.slice(1).map((p, i) => Math.hypot(p.x - path[i].x, p.y - path[i].y));
  let left = lengths.reduce((a, b) => a + b, 0) * fraction;
  for (const [i, length] of lengths.entries()) {
    if (length && left <= length) {
      const a = path[i], b = path[i + 1], t = left / length;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    left -= length;
  }
  return path[0];
}

const covered = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
  * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
// From the middle outwards.
const SPOTS = [.5, .35, .65, .25, .75, .15, .85];
const VALUE_H = 20;

const sourceOf = (w: WireView) => `${w.wire.from.node}|${portKey(w.wire.from.port)}`;

// What the value tags of a board have to keep clear of: plugs and their tags,
// blocks, headers and whole blueprint sheets, then each value tag as it is placed.
export function valueRoom(scene: Scene) {
  const taken = scene.nodes.flatMap(v => [
    ...v.plugs.flatMap(q => {
      const at = dotCenter(q), r = K.PLUG_R * (q.unit ?? 1);
      return [{ x: at.x - r, y: at.y - r, w: 2 * r, h: 2 * r }, ...(q.pill ? [q.pill] : [])];
    }),
    ...(v.shape === 'block' ? [v] : v.kind === 'machine' ? [] : v.chip ? [v.chip] : [{ x: v.x, y: v.y, w: headerWidth(v), h: K.TITLE * v.unit }]),
    ...(v.sheet ? [v.sheet] : []),
  ]);
  const runs = scene.wires.flatMap(w => w.path.slice(1).map((b, i) => {
    const a = w.path[i];
    return { source: sourceOf(w), box: { x: Math.min(a.x, b.x) - 2, y: Math.min(a.y, b.y) - 2, w: Math.abs(b.x - a.x) + 4, h: Math.abs(b.y - a.y) + 4 } };
  }));
  const floor = scene.nodes[0] && visibleFloor(scene.nodes[0]);
  return { taken, runs, floor, tags: [] as Rect[], marks: [] as { source: string; at: Pt }[] };
}

const onPath = (path: readonly Pt[], p: Pt) => path.slice(1).some((b, i) => {
  const a = path[i];
  return p.x >= Math.min(a.x, b.x) - 1 && p.x <= Math.max(a.x, b.x) + 1 && p.y >= Math.min(a.y, b.y) - 1 && p.y <= Math.max(a.y, b.y) + 1;
});

// The first of some places for a value tag that is clear of the board, taking
// the one that hides least of the other values and of other wires.
function clearSpot(boxes: readonly { box: Rect; at: Pt }[], room: ReturnType<typeof valueRoom>, source: string) {
  const hidden = (box: Rect) => room.tags.reduce((sum, r) => sum + covered(box, r), 0)
    + room.runs.reduce((sum, r) => sum + (r.source === source ? 0 : covered(box, r.box)), 0);
  const clear = boxes.filter(({ box }) => !room.taken.some(r => covered(box, r) > 0));
  return clear.length ? clear.reduce((best, next) => hidden(next.box) < hidden(best.box) ? next : best) : undefined;
}

const inside = (r: Rect, floor: Rect, gap = 0) => r.x >= floor.x + gap && r.y >= floor.y + gap
  && r.x + r.w <= floor.x + floor.w - gap && r.y + r.h <= floor.y + floor.h - gap;

// A tag centered on `p`, then beside it to either side.
const around = (p: Pt, { w, h }: ValueLook) => [[0, 0], [w / 2 + 6, 0], [-w / 2 - 6, 0], [0, h / 2 + 6], [0, -h / 2 - 6]]
  .map(([dx, dy]) => ({ box: { x: p.x + dx - w / 2, y: p.y + dy - h / 2, w, h }, at: p }));

const inkOf = (P: Palette): Ink => ({ ...(P.page === PALETTES.light.page ? INKS.light : INKS.dark), outline: P.text });

// What a value tag holds and how much room it takes: its text, or its pictures
// with the text that joins them. A tag is as tall as its tallest picture.
interface ValueLook { w: number; h: number; value: string; parts?: { piece: Piece; w: number; h: number; svg: string }[] }
function lookOf(value: string, P: Palette): ValueLook {
  const found = pieces(value);
  if (!found) return { w: Math.min(180, textW(value, K.NAME_FONT) + 12), h: VALUE_H, value };
  const ink = inkOf(P);
  const parts = found.map((piece) => {
    if ('text' in piece) return { piece, w: textW(piece.text, K.NAME_FONT), h: 0, svg: '' };
    return { piece, ...drawPicture(piece.picture, ink) };
  });
  return { w: Math.max(28, 12 + parts.reduce((sum, p) => sum + p.w, 0)), h: Math.max(VALUE_H, 2 + Math.max(...parts.map((p) => p.h))), value, parts };
}

// What a wire carries, written on a tag over its middle, or beside it where
// something stands there. A wire with no clear place goes without.
export function valueTag(w: WireView, scene: Scene, value: string, P: Palette, room: ReturnType<typeof valueRoom>) {
  if (w.info.error || w.info.carries !== 'data' || wireShade(scene, w)) return '';
  // Wires from one outlet that share a run are one value there, tagged once.
  const source = sourceOf(w);
  if (room.marks.some(m => m.source === source && onPath(w.path, m.at))) return '';
  const look = lookOf(value, P);
  const places = SPOTS.map(t => around(along(w.path, t), look));
  // Anywhere over the wire is better than anywhere beside it.
  const choices = [...places.map(p => p[0]), ...places.flatMap(p => p.slice(1))];
  // A floor wire's value stays inside the floor, including the tag's stroke.
  const floor = room.floor;
  const onFloor = floor && w.path.every(p => inside({ ...p, w: 0, h: 0 }, floor));
  const spot = clearSpot(onFloor ? choices.filter(({ box }) => inside(box, floor, 2)) : choices, room, source);
  if (!spot) return '';
  room.tags.push(spot.box);
  room.marks.push({ source, at: spot.at });
  return valueBox(w.wire.id, spot.box, look, wireColor(P, w), P);
}

// What an input holds while no wire leaves it, on a tag under its plug, or else
// beside its name. Never on a wire, which would read as leaving this input.
export function portValueTags(scene: Scene, values: ReadonlyMap<string, string>, P: Palette, room: ReturnType<typeof valueRoom>) {
  return scene.nodes.flatMap(v => v.plugs.map(q => {
    const key = `${v.id}|${q.key}`, value = q.outlet && values.get(key);
    if (value === undefined || shadeOf(scene.range, q.layer)) return '';
    const look = lookOf(value, P), { w: width, h } = look;
    const places = around({ x: q.at.x, y: q.at.y + 8 + h / 2 }, look);
    if (q.pill) for (const x of [q.pill.x + q.pill.w + 6, q.pill.x - 6 - width])
      places.push({ box: { x, y: q.pill.y + (q.pill.h - h) / 2, w: width, h }, at: q.at });
    const spot = clearSpot(places.filter(({ box }) => !room.runs.some(r => covered(box, r.box) > 0)), room, key);
    if (!spot) return '';
    room.tags.push(spot.box);
    return valueBox(key, spot.box, look, P.edge, P);
  })).join('');
}

function valueBox(key: string, box: Rect, look: ValueLook, stroke: string, P: Palette) {
  const frame = rect(box, `rx="10" fill="${P.page}" stroke="${stroke}" stroke-width="2"`);
  const said = look.parts && ` role="img" aria-label="${esc(valueWords(look.parts.map((p) => p.piece)))}"`;
  return `<g data-value="${esc(key)}"${said ?? ''}>${frame}${valueContent(box, look, P)}</g>`;
}

function valueContent(box: Rect, look: ValueLook, P: Palette) {
  if (!look.parts) return label(look.value, box.x + box.w / 2, box.y + box.h / 2, box.w - 6, { size: K.NAME_FONT, fill: P.text, anchor: 'middle', weight: 750 });
  let x = box.x + (box.w - look.parts.reduce((sum, p) => sum + p.w, 0)) / 2;
  const row = look.parts.map(({ piece, w, h, svg }) => {
    const at = x;
    x += w;
    return 'text' in piece ? label(piece.text, at + w / 2, box.y + box.h / 2, w, { size: K.NAME_FONT, fill: P.text, anchor: 'middle', weight: 750 })
      : `<g transform="translate(${at} ${box.y + (box.h - h) / 2})">${svg}</g>`;
  }).join('');
  return `<title>${esc(valueWords(look.parts.map((p) => p.piece)))}</title>${row}`;
}

// Whether the example on the board comes out right, and what to say if not.
export interface Outcome { ok: boolean; lines: string[] }
const MARK = 22;
function outcomeTag(scene: Scene, { ok, lines }: Outcome, P: Palette) {
  const pill = (scene.full ?? scene).nodes[0]?.plugs.find(q => q.socket?.kind === 'result')?.pill;
  if (!pill) return '';
  const color = ok ? P.good : P.bad;
  const looks = lines.map(line => {
    const look = lookOf(line, P);
    return look.parts ? look : { ...look, w: textW(line, K.NAME_FONT) + 12 };
  });
  const w = MARK + Math.max(4, ...looks.map(l => l.w)), h = Math.max(24, looks.reduce((sum, l) => sum + l.h, 4));
  // Under the output, clear of the wall its tag stands on.
  const x = pill.x + (pill.w - w) / 2, y = pill.y + pill.h + 6;
  let top = y + 2;
  const rows = looks.map((look) => {
    const box = { x: x + MARK - 2, y: top, w: look.w, h: look.h };
    top += look.h;
    return `<g>${valueContent(box, look, P)}</g>`;
  }).join('');
  return `<g data-outcome="${ok ? 'right' : 'wrong'}" role="status" pointer-events="none">${rect({ x, y, w, h }, `rx="10" fill="${P.page}" stroke="${color}" stroke-width="2"`)}` +
    label(ok ? '✓' : '✗', x + MARK / 2 + 2, y + h / 2, MARK, { size: 17, fill: color, anchor: 'middle', weight: 800 }) + rows + '</g>';
}

// The scene in world coordinates. The scale picks the detail drawn; see `detailKey`.
export function renderScene(scene: Scene, scale: number, o: DrawOpts): string {
  let zones = '', blocks = '', wires = '', plugs = '', grips = '', over = '', buttons = '';
  const insets = new Map<string, Inset>();
  const full = scene.full ?? scene, quiet = { ...o, selected: null, highlightInput: false };
  // Small parts are drawn at their own size and scaled down.
  const own = new Map<Part, Part>(full.nodes.map(v => [v, ownSize(v)]));
  for (const part of full.nodes) {
    // The statement above the floor is context, quieter than the work even when shown.
    const v = own.get(part)!, seen = scale * part.unit;
    const at = (markup: string) => part.unit < 1 ? `<g class="context">${scaledAbout(part, part.unit, markup)}</g>` : markup;
    // A banded zone obscures each of its layer regions by itself.
    const shade = v.shape === 'zone' && v.banded ? '' : partShade(scene, v), opts = shade ? quiet : o;
    const signatureVisible = v.plugs.every(q => !q.typeSlot || !shadeOf(scene.range, q.layer));
    const inset = !shade && signatureVisible && v.shape === 'block' && seen >= PRESET.open && o.core ? signatureInset(v, seen, o.core) : undefined;
    if (inset) insets.set(v.id, inset);
    // Under the wires, which cross it to reach what stands on it.
    if (v.sheet) zones += obscured(at(drawSheet(v, opts)), partShade(scene, v));
    if (v.shape === 'block') {
      blocks += at(obscured(drawBlock(v, opts, !!inset, seen), partShade(scene, v)) + (inset ? drawInset(v, inset, o.P) : ''));
      const stepper = !shade && v.kind === 'const' ? o.canStepNumber?.(v.id) : undefined;
      if (stepper) plugs += at(stepButtons(v, o, stepper));
      if (!shade && v.kind === 'build') buttons += at(buildButtons(v, o, scene));
    }
    else if (v.shape === 'match') {
      // The arms, in the coordinates the Match is drawn in.
      const arms = (scene.ctx.children.get(v.id) ?? []).flatMap(id => full.byId.get(id) ?? []).map(arm => {
        const pt = (p: Pt) => ({ x: part.x + (p.x - part.x) / part.unit, y: part.y + (p.y - part.y) / part.unit });
        return { ...arm, ...pt(arm), w: arm.w / part.unit, h: arm.h / part.unit,
          chip: arm.chip && { ...arm.chip, ...pt(arm.chip), w: arm.chip.w / part.unit }, plugs: arm.plugs.map(q => ({ ...q, at: pt(q.at) })) };
      });
      zones += at(obscured(drawZone(v, opts, false, scene.range, seen, 0, arms), partShade(scene, v)));
    }
    else {
      const hasAddPort = !shade && v.shape === 'zone' && (o.canAddPort?.(v.id) ?? false);
      const index = v.kind === 'arm' ? scene.ctx.children.get(v.holder!)?.indexOf(v.id) ?? 0 : 0;
      zones += obscured(at(drawZone(v, opts, hasAddPort, shade ? full.range : scene.range, seen, index)), shade);
      if (hasAddPort) plugs += at(addPort(v, o));
    }
    if (!shade && v.kind !== 'arm' && !v.armless && (o.canResize?.(v.id) ?? true)) {
      if (v.shape === 'block') over += at(grip(v, o, seen));
      else grips += at(grip(v, o, seen));
    }
    if (!shade && v.shape === 'match' && o.canDivide) {
      const arms = scene.ctx.children.get(v.id) ?? [];
      for (let i = 0; i + 1 < arms.length; i++) {
        const left = scene.byId.get(arms[i]), right = scene.byId.get(arms[i + 1]);
        if (left && right) grips += armDivider(left, right, o.P);
      }
    }
  }
  for (const part of full.nodes) {
    const v = own.get(part)!, inset = insets.get(v.id);
    const draw = (q: Plug) => {
      const state = shadeOf(scene.range, q.layer);
      const markup = scaledAbout(part, part.unit, drawPlug(v, q, state ? quiet : o, inset));
      return obscured((q.unit ?? 1) * part.unit < 1 ? `<g class="context">${markup}</g>` : markup, state);
    };
    for (const q of v.plugs) if (q.pill) plugs += draw(q);
    for (const q of v.plugs) if (!q.pill) plugs += draw(q);
  }
  const crossings = hops(full.wires);
  // Paint a function's shared trunk and branches as one hollow tube. Painting
  // each tube in full would put a branch's rim across the trunk's hollow center.
  const groups = Map.groupBy(full.wires, w => {
    const { from, to } = w.wire;
    if (!w.info.tool || w.info.error) return w.wire;
    const a = plugOf(full.byId.get(from.node), 'outlet', portKey(from.port))!;
    const b = plugOf(full.byId.get(to.node), 'socket', portKey(to.port))!;
    return JSON.stringify([from.node, a.key, w.info.carries, wireShade(scene, w), wireUnit(a, b)]);
  });
  for (const group of groups.values()) {
    if (group.length > 1 && o.selected?.kind === 'wire') {
      const id = o.selected.id;
      group.sort((a, b) => Number(b.wire.id === id) - Number(a.wire.id === id));
    }
    const tube = group.length > 1 ? group.map(w => pathData(w.path, crossings.get(w.wire.id))).join('') : undefined;
    for (const [i, w] of group.entries()) wires += drawWire(w, scene, o, crossings.get(w.wire.id), i ? '' : tube);
  }
  const room = valueRoom(full);
  let values = o.values ? `<g class="zoom-detail" pointer-events="none">${portValueTags(scene, o.values, o.P, room)}</g>` : '';
  for (const w of full.wires) {
    const value = o.values?.get(w.wire.id);
    if (value !== undefined) values += `<g class="zoom-detail" pointer-events="none">${valueTag(w, scene, value, o.P, room)}</g>`;
  }
  return `${full.nodes.some(v => v.sheet) ? grid(o.P) : ''}${zones}${wires}${blocks}${grips}${plugs}${over}${values}${buttons}${o.outcome ? outcomeTag(scene, o.outcome, o.P) : ''}${inTheWay(scene, o.P)}${o.labelOpen ? openLabel(scene, o.P) : ''}${o.nameNote ? nameLabel(scene, o.P) : ''}${o.labelOpen === undefined ? '' : (o.unknownNote === false ? '' : unknownLabel(scene, o.P, [...room.tags, ...o.labelOpen ? [openLabelSpot(scene)?.box ?? []].flat() : []]))}`;
}

// What `renderScene` and the board's labels draw differently across scales,
// apart from the grips: plug titles and block insets.
export function detailKey(scene: Scene, scale: number, core?: Core) {
  let key = `${scale < CLOSED_START}${scale < FAR_END}${scale >= OPEN_START}`;
  if (scale >= PRESET.open && core) for (const v of (scene.full ?? scene).nodes) if (v.shape === 'block') {
    const seen = scale * v.unit;
    key += seen >= PRESET.open && insetFits(ownSize(v), seen, core) ? 1 : 0;
  }
  return key;
}

// While something is dragged: a wash over where it is accepted, and hatching
// on each layer's margins, where nothing stands.
export function renderPlacementAreas(bounds: Rect, areas: readonly Area[]) {
  const { x, y, w, h } = bounds;
  const fill = (r: Rect, on: boolean) => rect(r, `fill="${on ? 'white' : 'black'}"`);
  const masked = (id: string, paint: (a: Area) => string) =>
    `<mask id="${id}" maskUnits="userSpaceOnUse" x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}">` +
    areas.map(paint).join('') + `</mask>${rect(bounds, `class="${id}" mask="url(#${id})"`)}`;
  // Each layer paints over those under it: dimmed where it refuses, and tinted
  // where it accepts.
  return masked('placement-dim', a => fill(a.box, !a.fits)) +
    masked('placement-fit', a => fill(a.box, false) + (a.tint ? fill(a.tint, true) : '') + a.holes.map(h => fill(h, false)).join(''));
}

// A part being moved, drawn `by` from where it stands with its wires following.
// Its attributes are dropped, so that the board's controls stay the only ones.
export function renderCarried(scene: Scene, ids: ReadonlySet<string>, by: Pt, scale: number, P: Palette) {
  const full = scene.full ?? scene;
  const o: DrawOpts = { P, selected: null, canResize: () => false };
  const nodes = full.nodes.filter(v => ids.has(v.id));
  const part = renderScene({ ...scene, full: undefined, nodes, wires: [] }, scale, o);
  const wires = full.wires.filter(w => ids.has(w.wire.from.node) || ids.has(w.wire.to.node)).map(w => {
    const a = plugOf(full.byId.get(w.wire.from.node), 'outlet', portKey(w.wire.from.port))!;
    const b = plugOf(full.byId.get(w.wire.to.node), 'socket', portKey(w.wire.to.port))!;
    const at = (id: string, p: Pt) => ids.has(id) ? { x: p.x + by.x, y: p.y + by.y } : p;
    return drawWire({ ...w, path: route(at(w.wire.from.node, a.at), a.side, at(w.wire.to.node, b.at), b.side) }, scene, o);
  }).join('');
  return `${wires}<g transform="translate(${n(by.x)} ${n(by.y)})" opacity=".85">${part}</g>`.replace(/ data-[\w-]+="[^"]*"/g, '');
}

// What follows the pointer: a placed block's outline.
export function ghost(r: Rect, P: Palette, ok = true) {
  const color = ok ? P.accent : P.bad;
  return rect(r, `fill="${color}" fill-opacity=".15" stroke="${color}" stroke-width="2" stroke-dasharray="6 4" vector-effect="non-scaling-stroke" pointer-events="none" rx="3"`);
}
// A part being placed or moved: a dashed new edge for the innermost zone that
// grows to take it. A placed one's outline stays `held` under the pointer, red
// when refused, and a second outline marks where it will land when that is
// elsewhere.
const ELSEWHERE = 2 * GRID_STEP; // nearer than this, it lands where it is held
export function aimed(held: Rect, { box, grown, refusal }: Aim, P: Palette, scale: number, outline = true) {
  if (refusal) return ghost(held, P, false) +
    `<text x="${n(held.x)}" y="${n(held.y - 6 / scale)}" font-family="${SANS}" font-size="${n(K.NAME_FONT / scale)}" font-weight="650" fill="${P.bad}" stroke="${P.floor[0]}" stroke-width="${n(4 / scale)}" paint-order="stroke" pointer-events="none">${esc(refusal)}</text>`;
  const edges = (grown ?? []).slice(0, 1).map(r => rect(r, `fill="none" stroke="${P.accent}" stroke-width="2" stroke-dasharray="10 6" vector-effect="non-scaling-stroke" pointer-events="none" rx="3"`));
  if (!outline) return edges.join('');
  const away = box && Math.max(Math.abs(box.x - held.x), Math.abs(box.y - held.y)) > ELSEWHERE;
  const landing = away ? rect(box, `class="landing" fill="none" stroke="${P.accent}" stroke-width="1.5" vector-effect="non-scaling-stroke" pointer-events="none" rx="3"`) : '';
  return edges.join('') + landing + ghost(held, P);
}
// The rectangle dragged out for a part, over where it lands; says so when that
// is larger because the part cannot be so small.
export function sizing(drawn: Rect, { box, refusal }: Aim, P: Palette, scale: number) {
  const outline = rect(drawn, `fill="none" stroke="${refusal ? P.bad : P.accent}" stroke-width="1.5" vector-effect="non-scaling-stroke" pointer-events="none"`);
  if (!box || refusal || (box.w <= drawn.w + 0.5 && box.h <= drawn.h + 0.5)) return outline;
  return outline + `<text x="${n(box.x)}" y="${n(box.y - 6 / scale)}" font-family="${SANS}" font-size="${n(K.NAME_FONT / scale)}" font-weight="650" fill="${P.accent}" stroke="${P.floor[0]}" stroke-width="${n(4 / scale)}" paint-order="stroke" pointer-events="none">Minimum size</text>`;
}
// The corner a part is drawn from, and how to finish drawing it.
export function pinned(at: Pt, P: Palette, scale: number) {
  return `<circle cx="${n(at.x)}" cy="${n(at.y)}" r="${n(5 / scale)}" fill="${P.accent}" pointer-events="none"/>`;
}
export function pinHint(at: Pt, P: Palette, scale: number) {
  return `<text x="${n(at.x + 14 / scale)}" y="${n(at.y + 24 / scale)}" font-family="${SANS}" font-size="${n(K.NAME_FONT / scale)}" font-weight="650" fill="${P.accent}" stroke="${P.floor[0]}" stroke-width="${n(4 / scale)}" paint-order="stroke" pointer-events="none">Click to finish</text>`;
}
export function previewPath(points: { x: number; y: number }[], P: Palette) {
  const d = 'M' + points.map(p => `${n(p.x)} ${n(p.y)}`).join('L');
  return `<path d="${d}" fill="none" stroke="${P.select}" stroke-width="3" stroke-dasharray="8 6" pointer-events="none" vector-effect="non-scaling-stroke"/>`;
}
