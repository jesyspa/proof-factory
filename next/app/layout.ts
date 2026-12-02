// Layout: turns a machine and its elaboration into a scene, a list of boxes
// with rows, plugs and wires at fixed places.
//
// Flow runs top to bottom. A block's sockets sit on its top edge and its
// outlet at the bottom; a Build takes its function on its left side, and a
// blueprint's outlet leaves on its right. A zone's inputs enter through its
// top wall and its result leaves through its bottom wall; a port's type plugs
// into the port's left, and the value passes straight down.
//
// Deck-0 blocks sit in dependency rows. The side view lays out upper decks
// in a separate field; the terrace view stacks them over what they feed.
// Wires are routed orthogonally in the gutters (routing.ts).
import { blockLabel } from '../../core/notation.mjs';
import type { Core } from '../../core/checker.mjs';
import type { Term } from '../../core/terms.mjs';
import type { BoardAnalysis, ElabError, SocketInfo } from '../elaborate.ts';
import { endKey, fixedSockets, isAbstracted, isZone, abstractedName, portKey, rootOf, samePort, typedPort } from '../graph.ts';
import type { Machine, Node, NodeId, Outlet, Port, PortId, Socket, Wire, Zone } from '../graph.ts';
import { assignDecks, deckOf, MAX_DECK, portDeck, portDeckKey } from './decks.ts';
import type { DeckMode, Decks } from './decks.ts';
import { routeWires } from './routing.ts';
import { floorsAbove } from './floors.ts';
import { blankPresentation, GRID } from './board.ts';
import { backPort, DECK_BADGE, nameBoard, nameWidth, plateWidth, frontPort, PORT, reachLeft, reachRight, shiftPort, socketTop, TAG_CHAR } from './ports.ts';
import type { PortGeom } from './ports.ts';
import { ENCLOSURE } from './render/walls.ts';
import type { Box, Presentation, Pt, ZoneSlots } from './board.ts';

export const G = {
  RH: 34, // a text row inside a block
  HH: 44, // a block's header; a zone's top wall
  BW: 36, // a zone's bottom wall
  SW: 12, // a zone's side wall
  W: 220, // a standard block
  PAD: 20, // a zone's inner margin
  GAPX: 72, // the vertical gutter between blocks in a row
  GAPY: 84, // the horizontal gutter between rows
  PORT_GAP: 48, // clear space alongside zone inputs
  DOCK: 26, // the gap under a docked block, from the output pipe's start
  STEP: 112, // the least height of a terrace step
  TAG: 132, // a port's type tag, left of its opening
  OPEN: 36, // a port's opening
  STUB: 14, // the straight run a wire leaves an outlet and enters a socket with
} as const;

export type Dir = 'down' | 'right';
export type { Pt } from './board.ts';
export interface Rect { x: number; y: number; w: number; h: number }
export interface Row {
  key: string;
  label: string; // the input's name
  type?: string; // the type the socket expects, with what is wired already substituted
  socket?: Socket;
  outlet?: Outlet;
  at: Pt; // the plug of the socket or, with no socket, of the outlet
  enter: Dir; // the way a wire arrives at the socket: down onto a top edge, or right into a left side
  outAt?: Pt; // a port's outlet, on its terrace step
  text?: Rect; // where the value a socket automation fills is shown
  port?: PortGeom; // the port's top, plate and socket; the pipe is at `at` (a socket) or `outAt` (an outlet)
  side?: Pt; // where the routed pipe enters the horizontal coupling
  inlet?: PortGeom; // a λ gap also has a hood outside the zone
  nameBoard?: ReturnType<typeof nameBoard>;
  hallRaised?: true;
  wired: boolean;
  capped: boolean; // abstracted by a blueprint
  missing: boolean;
  filled?: string;
  error?: string;
  deck: number;
}
export interface Terrace extends Rect { deck: number }
export interface NodeView {
  id: NodeId;
  node: Node;
  x: number; y: number; w: number; h: number;
  depth: number;
  deck: number;
  title: string;
  kind: string; // the drawing style: const, ctor, sort, build, self, match, arrow, lambda, pi, machine, arm
  isZone: boolean;
  rows: Row[]; // sockets on the top edge (a Build's function on its left), or a zone's ports
  right: Row[]; // a zone's own sockets: its ports' types, its result type and its result
  out?: { at: Pt; exit: Dir; outlet: Outlet; type?: string; deck: number; port?: PortGeom; side?: Pt }; // port: a block's output port
  interior?: Rect; // where a zone's blocks stand, or a Match's arms
  terraces: Terrace[]; // a zone's raised steps, highest deck first
  blueprint: boolean;
  locked: boolean;
  unused: boolean;
  min: { w: number; h: number }; // the least size that keeps its sockets
  placement?: Rect; // body and the space its exposed side ports need
  undockedPlacement?: Rect; // clearance to restore when breaking a side joint
  error?: string;
}
export interface WireView {
  wire: Wire;
  docked: boolean;
  from: Pt; to: Pt;
  path: Pt[]; // orthogonal, from `from` to `to` for a continuous run
  link?: { label: string; ends: [LinkEnd, LinkEnd] };
  blocked?: { label: string; ends: [Omit<LinkEnd, 'tip'>, Omit<LinkEnd, 'tip'>] };
  deck: number;
  lift?: number; // a Hall run from a raised input still occupies the Hall's floor
  error?: string;
  type?: string;
  carries: 'proof' | 'data' | 'type'; // a proof rides a pipe, data a belt, a type a dashed line
  locked: boolean;
}
interface LinkEnd { at: Pt; tip: Pt; dir: Dir; deck: number }
export interface Field extends Rect { owner: NodeId; origin: Pt; inputsY?: number }
export interface Scene {
  nodes: NodeView[]; // outermost first, so inner zones draw over their parents
  byId: Map<NodeId, NodeView>;
  wires: WireView[];
  w: number; h: number;
  decks: Decks;
  mode: DeckMode;
  fields: Field[];
  errors: string[]; // errors that sit on no block or wire
}

const charW = (s: string, fs: number) => s.length * fs * 0.56;
const shortCtor = (name: string) => name.split('.').at(-1)!;

function title(n: Node): string {
  switch (n.kind) {
    case 'const': return blockLabel(n.name);
    case 'sort': return ['Prop', 'Type', 'Type 1', 'Type 2'][n.level] ?? `Type ${n.level - 1}`;
    case 'arrow': return '→';
    case 'self': return 'Self';
    case 'build': return 'Build';
    case 'match': return 'Match';
    case 'lambda': return 'λ';
    case 'pi': return 'Π';
    case 'arm': return shortCtor(n.ctor);
    case 'machine': return '';
  }
}

// Geometry of one node in its own coordinates, before it is placed.
interface Plug { key: string; socket?: Socket; outlet?: Outlet; port?: string; label: string; at: Pt; enter: Dir; outAt?: Pt; text?: Rect; geo?: PortGeom; inlet?: PortGeom }
interface Placement { id: NodeId; x: number; y: number }
interface Shape {
  w: number; h: number;
  rows: Plug[]; right: Plug[];
  out?: { at: Pt; exit: Dir; port?: PortGeom };
  kids: Placement[];
  interior?: Rect;
  terraces: { level: number; r: Rect }[]; // level relative to the zone
  min?: { w: number; h: number };
  roomGrew?: boolean;
}

interface Ctx {
  machine: Machine;
  presentation: Presentation;
  elab: BoardAnalysis;
  core: Core;
  nodes: Map<NodeId, Node>;
  children: Map<NodeId | undefined, NodeId[]>;
  shapes: Map<NodeId, Shape>;
  views: Map<NodeId, NodeView>;
  errorAt: Map<string, string>;
  decks: Decks;
  mode: DeckMode;
  hallInputs: ReadonlySet<string>;
}

const splitZone = (ctx: Ctx, id: NodeId) => ctx.mode === 'side' && deckOf(ctx.decks, id) === 0;
const inField = (ctx: Ctx, id: NodeId) => deckOf(ctx.decks, id) > 0;
const detached = (ctx: Ctx, n: Node) => n.kind !== 'machine' && n.kind !== 'arm' && splitZone(ctx, n.zone) && inField(ctx, n.id);
const zoneKids = (ctx: Ctx, z: Zone, field = false) => (ctx.children.get(z.id) ?? []).filter((id) => !splitZone(ctx, z.id) || inField(ctx, id) === field);
const HALL_STEP = 38;
const inputDeck = (ctx: Ctx, z: Zone, id: string) => portDeck(ctx.decks, z.id, { kind: 'port', port: id });
const hallRaised = (ctx: Ctx, z: Zone, id: string) => splitZone(ctx, z.id) && ctx.hallInputs.has(portDeckKey(z.id, { kind: 'port', port: id }));
const fieldPort = (ctx: Ctx, z: Zone, id: string) => splitZone(ctx, z.id) && inputDeck(ctx, z, id) > 0 && !hallRaised(ctx, z, id);
const zonePorts = (ctx: Ctx, z: Zone, field = false) => z.ports.filter((p) => !splitZone(ctx, z.id) || fieldPort(ctx, z, p.id) === field);
const hallFirst = (ctx: Ctx, z: Zone) => zonePorts(ctx, z).sort((a, b) =>
  (hallRaised(ctx, z, b.id) ? inputDeck(ctx, z, b.id) : 0) - (hallRaised(ctx, z, a.id) ? inputDeck(ctx, z, a.id) : 0));
const inputChars = (name: string, text: string, badge: boolean) => badge
  ? Math.max(charsOf(text), Math.ceil((nameWidth(name) + DECK_BADGE - 12) / TAG_CHAR)) : charsOf(text);

const fmt = (elab: BoardAnalysis, t: Term) => elab.metas.show(t);

function infoOf(ctx: Ctx, id: NodeId, socket: Socket): SocketInfo | undefined {
  return ctx.elab.sockets.get(id)?.find((s) => samePort(s.socket, socket));
}

// The socket list a block shows: always its fixed sockets, and the argument
// sockets elaboration found or the constant's type promises.
function socketsOf(ctx: Ctx, n: Node): { socket: Socket; label: string }[] {
  const out: { socket: Socket; label: string }[] = [];
  const names: Record<string, string> = { fn: 'function', domain: 'from', codomain: 'to', scrutinee: 'value', motive: 'motive', result: 'result', resultType: 'type' };
  const add = (socket: Socket, label: string) => { if (!out.some((o) => samePort(o.socket, socket))) out.push({ socket, label }); };
  if (n.kind === 'const') {
    let t: Term | undefined;
    try { t = ctx.core.declaration(n.name).type; } catch { /* unknown constant */ }
    for (let i = 0; t && t.tag === 'pi'; i++, t = t.body) add({ kind: 'arg', index: i }, t.v.hint === 'unused' || !t.v.hint ? '' : t.v.hint);
  } else if (n.kind === 'self') {
    rootOf(ctx.machine)?.ports.forEach((p, i) => add({ kind: 'arg', index: i }, p.name));
  } else if (n.kind === 'build') {
    add({ kind: 'fn' }, names.fn);
  } else if (n.kind === 'match') {
    add({ kind: 'scrutinee' }, names.scrutinee);
  } else if (!isZone(n)) {
    for (const s of fixedSockets(n)) add(s, names[s.kind] ?? s.kind);
  }
  if (!isZone(n)) {
    for (const info of ctx.elab.sockets.get(n.id) ?? []) {
      if (info.socket.kind === 'arg' || info.socket.kind === 'index') add(info.socket, info.socket.kind === 'index' ? `index ${info.socket.index + 1}` : (n.kind === 'build' ? `${info.socket.index + 1}` : ''));
    }
    for (const w of ctx.machine.wires) if (w.to.node === n.id) add(w.to.port, names[w.to.port.kind] ?? '');
  }
  if (n.kind === 'match') add({ kind: 'motive' }, names.motive);
  return out.sort((a, b) => rank(a.socket) - rank(b.socket) || ('index' in a.socket && 'index' in b.socket ? a.socket.index - b.socket.index : 0));
}
const rank = (s: Socket) => ({ fn: 0, scrutinee: 0, domain: 0, codomain: 1, arg: 2, index: 2, motive: 3 } as Record<string, number>)[s.kind] ?? 4;

// The node a node sits inside: an arm sits inside its Match.
const container = (n: Node): NodeId | undefined => (n.kind === 'machine' ? undefined : n.kind === 'arm' ? n.match : n.zone);

// The direct child of `zone` that holds node `id`, or the node itself.
function childOf(ctx: Ctx, zone: NodeId, id: NodeId): NodeId | undefined {
  const seen = new Set<NodeId>();
  for (let cur: NodeId | undefined = id; cur !== undefined && !seen.has(cur); ) {
    seen.add(cur);
    const n = ctx.nodes.get(cur);
    if (!n) return undefined;
    const up = container(n);
    if (up === zone) return cur;
    cur = up;
  }
  return undefined;
}

const outputType = (ctx: Ctx, n: Node) => {
  const t = ctx.elab.outlets.get(n.id)?.find((o) => o.outlet.kind === 'out')?.type;
  return t ? fmt(ctx.elab, t) : '?';
};

const outputLabel = (n: Node, type: string) => n.kind === 'lambda' && /^\?( \?)+$/.test(type) ? '?' : type;

function outletAt(ctx: Ctx, n: Node, w: number, h: number, box?: Box): NonNullable<Shape['out']> {
  if ('blueprint' in n && n.blueprint) return { at: { x: w, y: h / 2 }, exit: 'right' };
  const text = outputType(ctx, n), shown = box ? slotText(text, w) : text;
  // Leave the bottom wall's inner result hood and outer outlet independently reachable.
  const y = h + (isZone(n) ? PORT.REACH : 0);
  return { at: { x: w / 2, y }, exit: 'down', port: labelled(frontPort(w / 2, y, shown), outputLabel(n, text)) };
}

function shape(ctx: Ctx, id: NodeId): Shape {
  const memo = ctx.shapes.get(id);
  if (memo) return memo;
  const n = ctx.nodes.get(id)!;
  const box = known(ctx, id) ? ctx.presentation.boxes[id] : undefined;
  const s = isZone(n) ? (box ? zoneRigid(ctx, n, box) : zoneShape(ctx, n)) : n.kind === 'match' ? matchShape(ctx, n, box) : blockShape(ctx, n, box);
  ctx.shapes.set(id, s);
  return s;
}

// A block. Each top socket is an inlet in the top edge, and the outlet
// is centred on the bottom face. The name plate stands
// between them; at the open tier the value automation fills hangs under its
// socket's tag.
export const COL = 30;
const EDGE = 10; // from a block's side to its outermost port
// Plates follow inference without resizing the box or moving its input slots.
const sized = (chars: number) => 'x'.repeat(Math.max(1, chars));
const charsOf = (text: string) => Math.max(1, [...text].length);
const slotWidth = (text: string) => 2 * reachLeft(text) + 4;
const slotText = (text: string, room: number) => {
  let n = Math.min(charsOf(text), Math.max(1, Math.floor(room / TAG_CHAR)));
  while (n > 1 && slotWidth(sized(n)) > room) n--;
  return sized(n);
};
const labelled = (g: PortGeom, text: string): PortGeom => ({ ...g, text });

// Give each intake its own bay, not one as wide as its longest neighbour.
// A saved bay keeps its share as the inferred type changes.
function bays(box: Box | undefined, top: { socket: Socket }[], types: string[], width: number) {
  const chars = box && (box.plateChars ??= {});
  const weights = top.map(({ socket }, i) => slotWidth(sized(chars ? chars[portKey(socket)] ??= charsOf(types[i]) : charsOf(types[i]))));
  const sum = weights.reduce((a, b) => a + b, 0), min = Math.min(width / top.length, slotWidth(sized(1)));
  const extra = (width - sum) / top.length;
  let left = EDGE;
  return weights.map(w => {
    const room = extra >= 0 ? w + extra : min + (w - min) * Math.max(0, width - min * top.length) / Math.max(1, sum - min * top.length);
    const x = left + room / 2;
    left += room;
    return { x, room };
  });
}
function blockShape(ctx: Ctx, n: Node, box?: Box): Shape {
  const socks = socketsOf(ctx, n);
  const side = (s: Socket) => n.kind === 'build' && s.kind === 'fn';
  const top = socks.filter((s) => !side(s.socket));
  const k = top.length;
  const types = top.map((t) => socketType(ctx, n, t.socket));
  const outText = outputType(ctx, n);
  const hasOut = n.kind !== 'build';
  const plateW = n.kind === 'build' ? 60 : charW(title(n), 17) + 24;
  // Back ports along the top edge, left to right, each plate centred on its pipe.
  const span = types.reduce((a, t) => a + slotWidth(t), 0);
  let w = Math.max(G.W, 12 + plateW + 14 + Math.max(0, k - 1) * COL + 24, span + 2 * EDGE, hasOut ? slotWidth(outText) + 2 * EDGE : 0);
  if (n.kind === 'sort' && !k) w = Math.max(150, slotWidth(outText) + 2 * EDGE);
  const cabinet = n.locked && deckOf(ctx.decks, n.id) > 0;
  const autoH = k ? (cabinet ? 108 : 128) : (cabinet ? 72 : G.HH + G.RH + 8);
  let h = autoH;
  const one = slotWidth(sized(1));
  const min = { w: n.kind === 'sort' && !k ? 150 : Math.max(12 + plateW + 14 + Math.max(0, k - 1) * COL + 24, 2 * EDGE + k * one, hasOut ? one + 2 * EDGE : 0), h: autoH };
  if (box) { w = box.w; h = box.h; }
  const baysAt = bays(box, top, types, w - 2 * EDGE);
  const shown = box ? types.map((t, i) => slotText(t, baysAt[i].room)) : types;
  const outShown = box ? slotText(outText, w - 2 * EDGE) : outText;
  const rows = socks.map(({ socket, label }): Plug => {
    const ti = top.findIndex((t) => t.socket === socket);
    if (side(socket)) return { key: portKey(socket), socket, label, at: { x: 0, y: G.HH / 2 }, enter: 'right' };
    const x = baysAt[ti].x, pw = plateWidth(shown[ti]);
    return { key: portKey(socket), socket, label, at: { x, y: 0 }, enter: 'down', geo: labelled(backPort(x, 0, shown[ti]), types[ti]), text: { x: x - pw / 2, y: 6, w: pw, h: G.RH - 8 } };
  });
  const blue = 'blueprint' in n && n.blueprint;
  const ox = w / 2;
  // The output port stands past the south face; its pipe starts under it.
  const out = blue ? { at: { x: w, y: h / 2 }, exit: 'right' as Dir } : {
    at: { x: ox, y: h + SOUTH_FACE }, exit: 'down' as Dir, port: labelled(frontPort(ox, h + SOUTH_FACE, outShown, SOUTH_FACE), outText),
  };
  return { w, h, rows, right: [], out, kids: [], terraces: [], min };
}
const SOUTH_FACE = 11;

// The type a socket shows: what it expects, or the type of what is wired into it.
function socketType(ctx: Ctx, n: Node, socket: Socket): string {
  const t = infoOf(ctx, n.id, socket)?.expected;
  const s = t ? fmt(ctx.elab, t) : '?';
  if (s !== '?') return s;
  const w = ctx.machine.wires.find((x) => x.to.node === n.id && samePort(x.to.port, socket));
  const o = w && ctx.elab.outlets.get(w.from.node)?.find((q) => samePort(q.outlet, w.from.port))?.type;
  return o ? fmt(ctx.elab, o) : s;
}

// A Match: its sockets over the dispatch band, the scrutinee last so its
// sleeve runs down into the sorter; the arms side by side, then the collect band.
function matchShape(ctx: Ctx, n: Node, box?: Box): Shape {
  const socks = socketsOf(ctx, n).sort((a, b) => Number(a.socket.kind === 'scrutinee') - Number(b.socket.kind === 'scrutinee'));
  const k = socks.length;
  const types = socks.map((s) => socketType(ctx, n, s.socket));
  const span = k * Math.max(0, ...types.map(slotWidth));
  const band = G.HH + 34;
  const arms = ctx.children.get(n.id) ?? [];
  if (box) {
    // New arms take free room inside; the Match grows once to hold them.
    placeNew(ctx, box, arms, band + G.GAPY / 2, true);
    const roomGrew = growRoom(ctx, arms, box, undefined, { left: 0, top: band, bottom: G.HH });
    const { w, h } = box, one = slotWidth(sized(1));
    const step = (w - 2 * EDGE) / k;
    const rows = socks.map(({ socket, label }, i): Plug => {
      const x = EDGE + (i + 0.5) * step, shown = slotText(types[i], step);
      return { key: portKey(socket), socket, label, at: { x, y: 0 }, enter: 'down', geo: labelled(backPort(x, 0, shown), types[i]) };
    });
    return {
      w, h, rows, right: [], out: outletAt(ctx, n, w, h, box), roomGrew,
      kids: arms.map((id) => ({ id, x: ctx.presentation.boxes[id].x, y: ctx.presentation.boxes[id].y })),
      interior: { x: 0, y: band, w, h: h - band - G.HH }, terraces: [], min: { w: Math.max(G.W, k * one + 2 * EDGE), h: band + G.GAPY + 40 + G.HH },
    };
  }
  let x: number = G.PAD, armH = 0;
  const kids = arms.map((a) => {
    const s = shape(ctx, a);
    const p = { id: a, x, y: band + G.GAPY / 2 };
    x += s.w + G.GAPX / 2;
    armH = Math.max(armH, s.h);
    return p;
  });
  const w = Math.max(G.W, span + 2 * EDGE, slotWidth(outputType(ctx, n)), arms.length ? x - G.GAPX / 2 + G.PAD : G.W);
  const h = band + G.GAPY / 2 + Math.max(armH, 40) + G.GAPY / 2 + G.HH;
  const colX = types.map((_, i) => EDGE + (i + 0.5) * (w - 2 * EDGE) / k);
  const rows = socks.map(({ socket, label }, i): Plug => ({
    key: portKey(socket), socket, label, at: { x: colX[i], y: 0 }, enter: 'down', geo: backPort(colX[i], 0, types[i]),
  }));
  const inset = arms.length ? (w - (x - G.GAPX / 2 + G.PAD)) / 2 : 0;
  for (const p of kids) p.x += inset;
  return { w, h, rows, right: [], out: outletAt(ctx, n, w, h), kids, interior: { x: 0, y: band, w, h: h - band - G.HH }, terraces: [] };
}

// Reserve floor beside the body for a Build hood or a blueprint outlet.
// Docked neighbours share a tunnel instead of a pair of exposed ports.
function sidePortPads(ctx: Ctx, id: NodeId, undocked = false) {
  const n = ctx.nodes.get(id)!;
  const docked = (incoming: boolean) => ctx.machine.wires.some(w => ctx.presentation.docks[w.id] && (incoming ? w.to.node === id && w.to.port.kind === 'fn' : w.from.node === id && w.from.port.kind === 'out'));
  const span = (text: string) => Math.min(G.W + G.GAPX, reachLeft(text) + reachRight(text));
  const takesFn = n.kind === 'build' && (undocked || !docked(true));
  const type = takesFn ? socketType(ctx, n, { kind: 'fn' }) : '';
  const drops = 'blueprint' in n && n.blueprint && (undocked || !docked(false));
  const enclosure = drops ? ENCLOSURE : 0;
  return {
    // Reserve room for a short arrow before wiring reveals the function type.
    left: (takesFn ? span(type === '?' ? 'p → q' : type) : 0) + enclosure,
    right: drops ? enclosure + span(outputType(ctx, n)) : 0,
    north: takesFn ? 28 : enclosure,
    south: drops ? 26 : 0,
  };
}

function apron(ctx: Ctx, id: NodeId) {
  const { left, right } = sidePortPads(ctx, id);
  // Imported carriers get a lane in the initial layout. Unlike a physical
  // hood, that lane is not an overhang of the receiving zone's saved box.
  const node = ctx.nodes.get(id)!;
  const hall = splitZone(ctx, id);
  const imports = isZone(node) || node.kind === 'match' ? new Set(ctx.machine.wires.flatMap(({ from, to }) => {
    const kind = to.port.kind;
    if (kind !== 'fn' && !(hall && (kind === 'type' || node.kind === 'match' && kind === 'arg'))) return [];
    return childOf(ctx, id, to.node) !== undefined && from.node !== id && childOf(ctx, id, from.node) === undefined
      ? [`${from.node}/${portKey(from.port)}`] : [];
  })).size : 0;
  const lane = imports ? ENCLOSURE + 32 + 16 * imports : 0;
  // Several imports can approach different arms without crossing the whole Match.
  return { left: Math.max(left, lane), right: hall && node.kind === 'match' && imports > 1 ? lane : right };
}

// Allow the fitter to slide a side port along the block. The Build pipe
// approaches the hood from the north; the blueprint pipe drops to the south.
function sideFootprint(ctx: Ctx, id: NodeId, body: Rect, undocked = false): Rect | undefined {
  const { left, right, north, south } = sidePortPads(ctx, id, undocked);
  if (!left && !right) return;
  return { x: body.x - left, y: body.y - north, w: body.w + left + right, h: body.h + north + south };
}

// Dependency rows: a block sits below the blocks that feed it.
function flow(ctx: Ctx, zone: NodeId, ids: NodeId[], limit = 4 * G.W + G.GAPX): { w: number; h: number; place: Placement[] } {
  const set = new Set(ids);
  const index = new Map(ids.map((k, i) => [k, i]));
  const sources = new Map<NodeId, Set<NodeId>>(ids.map((k) => [k, new Set()]));
  const dockedFrom = new Map<NodeId, Wire>();
  const feeds: { from: NodeId; to: NodeId; key: string }[] = [];
  for (const w of ctx.machine.wires) {
    const a = childOf(ctx, zone, w.from.node), b = childOf(ctx, zone, w.to.node);
    if (a === undefined || b === undefined || a === b || !set.has(a) || !set.has(b)) continue;
    sources.get(b)!.add(a);
    if (w.to.node === b) feeds.push({ from: a, to: b, key: portKey(w.to.port) });
    if (ctx.presentation.docks[w.id] === true && w.to.node === b && w.from.node === a) dockedFrom.set(b, w);
  }
  const layer = new Map<NodeId, number>();
  for (let round = 0; round <= ids.length; round++) {
    let changed = false;
    for (const k of ids) {
      const want = Math.max(0, ...[...sources.get(k)!].map((s) => (layer.get(s) ?? 0) + 1));
      if (want !== (layer.get(k) ?? 0) && round < ids.length) { layer.set(k, want); changed = true; }
      else if (!layer.has(k)) layer.set(k, want);
    }
    if (!changed) break;
  }
  const byLayer: NodeId[][] = [];
  for (const k of ids) (byLayer[layer.get(k)!] ??= []).push(k);
  // A wiring cycle leaves layers empty; they take no room.
  const rowsOf = byLayer.filter((c) => c && c.length);
  const place: Placement[] = [];
  const at = new Map<NodeId, Placement>();
  let h = 0, w = 0;
  const bays = new Map(ids.map(id => [id, apron(ctx, id)]));
  const fullW = (id: NodeId) => bays.get(id)!.left + shape(ctx, id).w + bays.get(id)!.right;
  const rowWidth = (row: NodeId[]) => row.reduce((sum, id) => sum + fullW(id) + G.GAPX, -G.GAPX);
  const width = Math.max(Math.min(limit, Math.max(0, ...rowsOf.map(rowWidth))), ...ids.map(fullW));
  // Park loose blocks after placing the connected graph. Adding an unwired
  // block must not take an established consumer's spot in a later row.
  const unused = new Set(ctx.elab.unused);
  for (const loose of [false, true]) for (const layer of rowsOf) {
    const row = layer.filter((id) => unused.has(id) === loose);
    const outX = (q: NodeId) => { const p = at.get(q); const s = shape(ctx, q); return p ? p.x + (s.out?.at.x ?? s.w / 2) : undefined; };
    const want = (id: NodeId) => {
      const s = shape(ctx, id);
      const d = dockedFrom.get(id);
      if (d) {
        const ox = outX(d.from.node);
        const sock = s.rows.find((r) => r.key === portKey(d.to.port));
        if (ox !== undefined && sock) return ox - sock.at.x;
      }
      // Each socket under the outlet that feeds it, on average.
      const xs = feeds.filter((f) => f.to === id).map((f) => {
        const ox = outX(f.from), sock = s.rows.find((r) => r.key === f.key);
        return ox === undefined ? undefined : ox - (sock && sock.enter === 'down' ? sock.at.x : s.w / 2);
      }).filter((v): v is number => v !== undefined);
      return xs.length ? xs.reduce((p, q) => p + q, 0) / xs.length : Infinity;
    };
    row.sort((a, b) => want(a) - want(b) || index.get(a)! - index.get(b)!);
    let next = Math.max(0, (width - rowWidth(row)) / 2);
    for (const id of row) {
      const s = shape(ctx, id);
      const pref = want(id);
      const bay = bays.get(id)!;
      const left = Math.max(bay.left, Math.min(Number.isFinite(pref) ? pref : next + bay.left, width - s.w - bay.right));
      next += fullW(id) + G.GAPX;
      const gap = dockedFrom.has(id) ? G.DOCK : ctx.nodes.get(id)?.locked && deckOf(ctx.decks, id) > 0 ? 60 : G.GAPY;
      const top = Math.max(0, ...[...sources.get(id)!].flatMap((q) => at.has(q) ? [at.get(q)!.y + shape(ctx, q).h + gap] : []));
      // A tall zone does not reserve the entire row below it. Pack the
      // next block at the first free height downstream of its producers.
      const xs = new Set([bay.left, left, ...place.map((p) => p.x + shape(ctx, p.id).w + bays.get(p.id)!.right + G.GAPX + bay.left)]);
      let x = left, y = Infinity;
      for (const col of xs) {
        if (col + s.w + bay.right > width) continue;
        let cy = top;
        for (const p of [...place].sort((a, b) => a.y - b.y)) {
          const box = shape(ctx, p.id);
          if (col - bay.left < p.x + box.w + bays.get(p.id)!.right + G.GAPX && p.x - bays.get(p.id)!.left < col + s.w + bay.right + G.GAPX && cy < p.y + box.h + gap && p.y < cy + s.h + gap) cy = p.y + box.h + gap;
        }
        if (cy < y || (cy === y && Math.abs(col - left) < Math.abs(x - left))) { x = col; y = cy; }
      }
      const p = { id, x, y };
      place.push(p); at.set(id, p);
      w = Math.max(w, x + s.w + bay.right); h = Math.max(h, y + s.h);
    }
  }
  return { w, h, place };
}

interface Stack { consumer: NodeId | 'self'; key: string; ids: NodeId[] }

// A zone: terraced ports along the top, the floor's rows, stacks over what
// they feed, and the result in the bottom wall.
function zoneShape(ctx: Ctx, z: Zone): Shape {
  const kids = zoneKids(ctx, z);
  const ports = hallFirst(ctx, z);
  const hasRaised = ports.some((p) => hallRaised(ctx, z, p.id));
  const zdeck = deckOf(ctx.decks, z.id);
  const rel = (id: NodeId) => deckOf(ctx.decks, id) - zdeck;
  const prel = (p: string) => splitZone(ctx, z.id) ? 0 : inputDeck(ctx, z, p) - zdeck;
  // Where each child's value goes: another child, or one of the zone's own sockets.
  const uses = new Map<NodeId, { to: NodeId | 'self'; key: string; node: NodeId }[]>(kids.map((k) => [k, []]));
  for (const w of ctx.machine.wires) {
    const a = childOf(ctx, z.id, w.from.node);
    if (a === undefined || (w.from.port.kind === 'port' && w.from.node === a)) continue;
    const self = w.to.node === z.id && w.to.port.kind !== 'gap';
    const b = self ? 'self' : childOf(ctx, z.id, w.to.node);
    if (b === undefined || b === a) continue;
    uses.get(a)?.push({ to: b, key: portKey(w.to.port), node: w.to.node });
  }
  const assigned = new Set<NodeId>();
  // A stack: the higher-deck children feeding one socket, and what feeds them.
  const grow = (consumer: NodeId | 'self', key: string | undefined): NodeId[] => {
    const ids: NodeId[] = [];
    const feeds = (k: NodeId, t: NodeId | 'self', tk?: string) => uses.get(k)!.some((u) => u.to === t && (tk === undefined || u.key === tk));
    for (let frontier = kids.filter((k) => !assigned.has(k) && rel(k) > 0 && feeds(k, consumer, key)); frontier.length; ) {
      for (const k of frontier) { assigned.add(k); ids.push(k); }
      const now = frontier;
      frontier = kids.filter((k) => !assigned.has(k) && rel(k) > 0 && now.some((c) => feeds(k, c)));
    }
    return ids;
  };
  const typed = new Set(z.ports.filter((p) => typedPort(z, p.id)).map((p) => p.id));
  const portStacks = new Map<string, NodeId[]>();
  for (const p of ports) if (typed.has(p.id)) portStacks.set(p.id, grow('self', `type:${p.id}`));
  const floorIds = kids.filter((k) => !assigned.has(k) && rel(k) <= 0);
  const floorStacks: Stack[] = [];
  for (const c of floorIds) {
    for (const r of shape(ctx, c).rows) {
      const ids = grow(c, r.key);
      if (ids.length) floorStacks.push({ consumer: c, key: r.key, ids });
    }
    const ids = grow(c, undefined);
    if (ids.length) floorStacks.push({ consumer: c, key: '', ids });
  }
  const selfStacks: Stack[] = [];
  for (const key of ['resultType', 'result']) { const ids = grow('self', key); if (ids.length) selfStacks.push({ consumer: 'self', key, ids }); }
  // Higher-deck children that feed nothing here stand on the floor.
  for (const k of kids) if (!assigned.has(k) && !floorIds.includes(k)) floorIds.push(k);

  // Ports: groups by deck, highest first from the left; each group's
  // openings on the step below the terrace one deck up.
  const D = Math.max(0, ...ports.map((p) => prel(p.id)));
  const stackShape = new Map<string, ReturnType<typeof flow>>();
  for (const [p, ids] of portStacks) if (ids.length) stackShape.set(p, flow(ctx, z.id, ids));
  const deckBadges = ctx.mode === 'terraces' && ctx.decks.max > 0 && z.kind === 'machine';
  // Leave a turn between the stack's outlet and the nameboard above the input.
  const nameGap = deckBadges ? 24 + G.STUB : 0;
  // A type cable imported through a side wall needs room above its socket
  // to turn without crossing the room header or the input nameboard.
  const importGap = z.kind !== 'machine' && splitZone(ctx, z.id) && ctx.machine.wires.some(({ from, to }) => {
    const socket = to.port;
    return to.node === z.id && socket.kind === 'type' && ports.some(p => p.id === socket.port) &&
      from.node !== z.id && childOf(ctx, z.id, from.node) === undefined;
  }) ? 76 : 0;
  const ys: number[] = [];
  for (let d = D; d >= 0; d--) {
    const need = Math.max(0, ...ports.filter((p) => prel(p.id) === d).map((p) => { const s = stackShape.get(p.id); return s ? s.h + G.GAPY + nameGap : 0; }));
    // A step's type stacks stand below the step above, whose inputs feed them.
    ys[d] = d === D ? Math.max(need, importGap) : Math.max(ys[d + 1] + G.STEP, need && ys[d + 1] + G.RH + 2 * G.STUB + need);
  }
  const rows: Plug[] = [], right: Plug[] = [];
  const kidsAt: Placement[] = [];
  const groupEnd: number[] = [];
  let x: number = G.PAD;
  let previousPortX = -Infinity;
  const gx = (p: string) => (z.kind === 'lambda' && !typed.has(p));
  for (let d = D; d >= 0; d--) {
    x = G.PAD;
    for (const p of ports.filter((q) => prel(q.id) === d)) {
      const s = stackShape.get(p.id);
      const text = portType(ctx, z, p.id);
      const raised = hallRaised(ctx, z, p.id);
      const cap = inputChars(p.name, text, deckBadges || raised);
      const shown = sized(cap), L = reachLeft(shown), R = reachRight(shown);
      // Type work stands above its port, not in a second bay beside it.
      const left = Math.max(G.STUB + 2, (s?.w ?? 0) - L - R);
      x = Math.max(x, previousPortX + G.OPEN + G.PORT_GAP - left - L);
      const px = x + left + L;
      previousPortX = px;
      // The port stands out of the step's south edge; its pipe starts under it.
      const py = G.HH + ys[d] + PORT.REACH + (raised ? HALL_STEP : 0);
      const geo = labelled(frontPort(px, py, shown, PORT.FACE), text);
      const plug: Plug = { key: `port:${p.id}`, outlet: { kind: 'port', port: p.id }, port: p.id, geo, label: p.name, at: { x: px, y: py }, enter: 'down', outAt: { x: px, y: py } };
      // A λ used in place takes its argument through a gap in the top wall.
      if (gx(p.id)) Object.assign(plug, { key: `gap:${p.id}`, socket: { kind: 'gap', port: p.id }, at: { x: px, y: 0 }, inlet: backPort(px, 0, text) });
      rows.push(plug);
      if (typed.has(p.id)) right.push({ key: `type:${p.id}`, socket: { kind: 'type', port: p.id }, port: p.id, geo, label: `${p.name} type`, at: socketTop(geo), enter: 'down' });
      if (s) for (const q of s.place) kidsAt.push({ id: q.id, x: x + q.x, y: py - PORT.REACH - G.GAPY / 2 - nameGap - s.h + q.y });
      x = px + R + G.PORT_GAP;
    }
    groupEnd[d] = x;
  }
  const portsEnd = ports.length ? Math.max(...groupEnd) - G.PORT_GAP + G.PAD : 0;
  const floorTop = G.HH + (ports.length ? ys[0] + PORT.REACH + G.GAPY : G.GAPY * 0.75) + (hasRaised ? HALL_STEP : 0);

  // The floor: rows of the deck-0 children, then the stacks over them.
  const f = flow(ctx, z.id, floorIds);
  // Keep the first sockets clear of the arm's own outlet drops, so an
  // imported carrier can turn in from the side without crossing a launch.
  const hasImport = z.kind === 'arm' && splitZone(ctx, z.id) && ctx.machine.wires.some(({ from, to }) =>
    to.port.kind === 'arg' && childOf(ctx, z.id, to.node) !== undefined &&
    from.node !== z.id && childOf(ctx, z.id, from.node) === undefined);
  const floorInset = Math.max(hasImport ? 48 : 0, (portsEnd - 2 * G.PAD - f.w) / 2);
  const floor: Placement[] = f.place.map((p) => ({ id: p.id, x: G.PAD + floorInset + p.x, y: floorTop + p.y }));
  const where = new Map(floor.map((p) => [p.id, p]));
  const boxes: { x: number; y: number; w: number; h: number; decks: Set<number> }[] = floor.map((p) => ({ ...p, ...size(ctx, p.id), decks: decksIn(ctx, p.id) }));
  // Plugs stay clear on every deck, so each can be reached and clicked: a
  // top socket's approach, and the run out of a bottom outlet.
  const everyDeck = new Set(Array.from({ length: MAX_DECK + 1 }, (_, d) => d));
  const keepOut = (p: Placement) => {
    const s = shape(ctx, p.id);
    // A nested zone's inputs and their plates.
    if (isZone(ctx.nodes.get(p.id)!)) {
      for (const r of s.rows) if (r.geo && r.outAt) boxes.push({ x: p.x + r.geo.top.x - 4, y: p.y + r.geo.top.y - G.STUB, w: r.geo.top.w + 8, h: r.outAt.y - r.geo.top.y + 2 * G.STUB, decks: everyDeck });
      return;
    }
    for (const r of s.rows) if (r.enter === 'down') boxes.push({ x: p.x + r.at.x - 16, y: p.y + r.at.y - 2 * G.STUB, w: 32, h: 2 * G.STUB + 8, decks: everyDeck });
    if (s.out?.exit === 'down') boxes.push({ x: p.x + s.out.at.x - 16, y: p.y + s.out.at.y - 8, w: 32, h: 2 * G.STUB + 8, decks: everyDeck });
  };
  floor.forEach(keepOut);
  // Free on the decks it holds; with `clear`, free on every deck, so
  // nothing stands over or under it.
  const fits = (pl: Placement[], clear: boolean) => pl.every((p) => {
    // Room for the wires into its top and out of its bottom, too.
    const s = size(ctx, p.id), ds = decksIn(ctx, p.id), m = 2 * G.STUB + 12;
    return boxes.every((b) => (!clear && ![...ds].some((d) => b.decks.has(d))) || b.x + b.w + 8 <= p.x || p.x + s.w + 8 <= b.x || b.y + b.h + m <= p.y || p.y + s.h + m <= b.y);
  });
  const settle = (ids: NodeId[], target: Pt, enter: Dir, over?: { x: number; w: number }) => {
    const s = flow(ctx, z.id, ids);
    const x0 = enter === 'down' ? target.x - s.w / 2 : target.x - 2 * G.STUB - 8 - s.w;
    const y0 = target.y - (enter === 'down' ? 2 * G.STUB + 8 : G.STUB + 8) - s.h;
    // Over what it feeds if that place is free, else the nearest free place
    // above it that still stands over it, else beside it; a place free on
    // every deck first, then one free on its own decks.
    const tries: number[][] = [];
    if (over && ids.every((id) => !isZone(ctx.nodes.get(id)!))) {
      const dxs: number[] = [];
      for (let dx = over.x + 24 - (x0 + s.w); dx <= over.x + over.w - 24 - x0; dx += 20) dxs.push(dx);
      dxs.sort((a, b) => Math.abs(a) - Math.abs(b));
      for (let j = 0; j < 16; j++) for (const dx of dxs) tries.push([dx, -j * G.RH * 2]);
    }
    for (let k = 0; k < 16; k++) tries.push([0, -k * G.RH * 2]);
    for (let k = 1; k <= 24; k++) for (const [i, j] of [[-k, 0], [k, 0], [-k, -k], [k, -k]]) tries.push([i * G.W / 2, j * G.RH * 2]);
    if (!over) {
      // Put result-type work beside or below the proof, without translating
      // existing value blocks to make room. Prefer a square hall to a strip.
      const right = Math.max(G.PAD, ...floor.map((p) => p.x + size(ctx, p.id).w));
      const bottom = Math.max(floorTop, ...floor.map((p) => p.y + size(ctx, p.id).h));
      const xs = [G.PAD, Math.max(G.PAD, x0), right + G.GAPX];
      const ys = [floorTop, Math.max(floorTop, y0), bottom + 4 * G.STUB + 12];
      const score = ([x, y]: number[]) => Math.max(Math.max(right, x + s.w), Math.max(bottom, y + s.h) * 0.85);
      tries.unshift(...xs.flatMap((x) => ys.map((y) => [x, y])).sort((a, b) => score(a) - score(b)).map(([x, y]) => [x - x0, y - y0]));
    }
    for (const [clear, [dx, dy]] of [...tries.map((t) => [true, t] as const), ...tries.map((t) => [false, t] as const)]) {
      const pl = s.place.map((p) => ({ id: p.id, x: x0 + p.x + dx, y: y0 + p.y + dy }));
      if (fits(pl, clear)) { for (const p of pl) { floor.push(p); where.set(p.id, p); boxes.push({ ...p, ...size(ctx, p.id), decks: decksIn(ctx, p.id) }); keepOut(p); } return; }
    }
    for (const p of s.place) { const q = { id: p.id, x: x0 + p.x, y: y0 + p.y }; floor.push(q); where.set(p.id, q); }
  };
  for (const st of floorStacks) {
    const c = where.get(st.consumer as NodeId)!;
    const cs = shape(ctx, st.consumer as NodeId);
    const plug = cs.rows.find((r) => r.key === st.key);
    settle(st.ids, plug ? { x: c.x + plug.at.x, y: c.y + plug.at.y } : { x: c.x + cs.w / 2, y: c.y }, plug?.enter ?? 'down', { x: c.x, w: cs.w });
  }
  // Keep the floor clear of the ports and inside the left wall.
  const lift = (dx: number, dy: number) => { for (const p of floor) { p.x += dx; p.y += dy; } for (const b of boxes) { b.x += dx; b.y += dy; } };
  const extent = () => ({
    minX: Math.min(Infinity, ...floor.map((p) => p.x)), minY: Math.min(Infinity, ...floor.map((p) => p.y)),
    maxX: Math.max(0, ...floor.map((p) => p.x + size(ctx, p.id).w + apron(ctx, p.id).right)), maxY: Math.max(floorTop, ...floor.map((p) => p.y + size(ctx, p.id).h)),
  });
  let e = extent();
  if (floor.length) lift(Math.max(0, G.PAD - e.minX), Math.max(0, floorTop - e.minY));
  e = extent();

  // The result: straight under what feeds it, its type tag on its left.
  const feeder = floor.find((p) => uses.get(p.id)?.some((u) => u.to === 'self' && u.key === 'result'));
  const fs = feeder && shape(ctx, feeder.id);
  const floorPorts = rows.filter((r) => r.port && prel(r.port) === 0);
  const underInputs = floorPorts.length ? (floorPorts[0].at.x + floorPorts.at(-1)!.at.x) / 2 : 0;
  const feederX = fs?.out ? fs.out.at.x + (fs.out.exit === 'right' ? ENCLOSURE + Math.min(reachLeft(outputType(ctx, ctx.nodes.get(feeder!.id)!)), (G.W + G.GAPX) / 2 + 8) : 0) : 0;
  let rx = fs?.out ? feeder!.x + feederX : floor.length ? (e.maxX + G.PAD) / 2 : underInputs;
  const rtext = socketType(ctx, z, { kind: 'result' });
  rx = Math.max(rx, G.PAD + reachLeft(rtext));
  let ry = e.maxY + G.GAPY;
  const resultAt = () => ({ x: rx, y: ry });
  const typeAt = () => socketTop(backPort(rx, ry, rtext));
  let shelfEnd = portsEnd;
  for (const st of selfStacks) {
    const stack = flow(ctx, z.id, st.ids);
    // A deep hall already has an upper landing beside the input terraces.
    // Use it for the result type if the stack fits there in both dimensions.
    const extra = Math.max(0, G.HH + stack.h + G.GAPY + G.STUB - floorTop);
    const shelfWidth = portsEnd + stack.w + G.STUB;
    const besideWidth = e.maxX + G.GAPX + stack.w;
    if (st.key === 'resultType' && floor.length && extra < stack.h / 2 && (e.maxY + extra) * 0.85 < besideWidth && shelfWidth < Math.max(e.maxX + G.W, e.maxY * 0.85)) {
      lift(0, extra); ry += extra;
      for (const p of stack.place) kidsAt.push({ id: p.id, x: portsEnd + p.x + G.STUB, y: G.HH + G.STUB + p.y });
      shelfEnd = shelfWidth;
      continue;
    }
    // Keep result-type construction in the hall. It can sit above the
    // result tag since its last segment enters the wall from the left.
    const anchor = st.key === 'result' ? resultAt() : typeAt();
    settle(st.ids, { x: Math.max(G.PAD + stack.w / 2, anchor.x), y: Math.max(floorTop + stack.h + 2 * G.STUB + 8, anchor.y) }, 'down');
  }
  e = extent();
  if (floor.length && e.minY < floorTop) { lift(0, floorTop - e.minY); ry += floorTop - e.minY; e = extent(); }
  if (floor.length && e.minX < G.PAD) { const dx = G.PAD - e.minX; lift(dx, 0); rx += dx; e = extent(); }
  // Pins use the containing hall's coordinates. Resolve seams from the
  // actual plugs after measuring both blocks, even when inference resized one.
  const placements = [...kidsAt, ...floor];
  const positions = new Map(placements.map(p => [p.id, p]));
  const incoming = new Map(ctx.machine.wires.filter(w => ctx.presentation.docks[w.id] === true && positions.has(w.from.node) && positions.has(w.to.node)).map(w => [w.to.node, w]));
  const settled = new Set<NodeId>();
  const resolve = (p: Placement) => {
    if (settled.has(p.id)) return;
    settled.add(p.id);
    const pin = ctx.presentation.pins[p.id];
    if (pin) { p.x = Math.max(G.SW, pin.x); p.y = Math.max(G.HH, pin.y); }
    const wire = incoming.get(p.id);
    if (!wire) return;
    const up = positions.get(wire.from.node)!;
    resolve(up);
    const out = shape(ctx, up.id).out, row = shape(ctx, p.id).rows.find(r => r.key === portKey(wire.to.port));
    if (out && row) {
      p.x = up.x + out.at.x - row.at.x + (row.enter === 'right' ? G.DOCK : 0);
      p.y = up.y + out.at.y - row.at.y + (row.enter === 'down' ? G.DOCK : 0);
    }
  };
  placements.forEach(resolve);
  const columns = new Map<NodeId, Placement[]>();
  for (const p of placements) {
    let root = p.id;
    const seen = new Set<NodeId>();
    while (incoming.has(root) && !seen.has(root)) { seen.add(root); root = incoming.get(root)!.from.node; }
    if (!columns.has(root)) columns.set(root, []);
    columns.get(root)!.push(p);
  }
  const occupied: Placement[] = [];
  const manual = (group: Placement[]) => group.length > 1 || group.some(p => ctx.presentation.pins[p.id]);
  const groups = [...columns.values()];
  for (const group of groups.filter(manual)) {
    // A wide downstream block may overhang its producer. Keep the whole
    // column inside the walls, without changing its plug alignment.
    const dx = Math.max(0, G.SW - Math.min(...group.map(p => p.x)));
    const dy = Math.max(0, G.HH - Math.min(...group.map(p => p.y)));
    for (const p of group) { p.x += dx; p.y += dy; occupied.push(p); }
  }
  if (occupied.length) for (const group of groups.filter(g => !manual(g))) {
    const [p] = group, s = size(ctx, p.id);
    for (const q of [...occupied].sort((a, b) => a.y - b.y)) {
      const t = size(ctx, q.id);
      if (p.x < q.x + t.w && q.x < p.x + s.w && p.y < q.y + t.h && q.y < p.y + s.h) p.y = q.y + t.h + G.GAPY;
    }
    occupied.push(p);
  }
  if (occupied.length && feeder && fs?.out) rx = Math.max(G.PAD + reachLeft(rtext), feeder.x + feederX);
  e = extent();
  if (occupied.length) for (const p of kidsAt) { e.maxX = Math.max(e.maxX, p.x + size(ctx, p.id).w); e.maxY = Math.max(e.maxY, p.y + size(ctx, p.id).h); }
  ry = Math.max(ry, e.maxY + G.GAPY);
  // The floor leaves room to build on: a machine at least two blocks wide.
  const spare = z.kind === 'machine' && !ctx.machine.wires.some(w => w.to.node === z.id && w.to.port.kind === 'result') ? 200 : 0;
  const contentEnd = Math.max(shelfEnd, e.maxX, rx + reachRight(rtext));
  // An empty player λ has a bay for a Build and its wire gutters.
  const emptyLambda = z.kind === 'lambda' && !z.locked && !placements.length;
  const minW = z.kind === 'machine' ? 2 * G.W + 3 * G.PAD : emptyLambda ? 400 : 260;
  const w = Math.max(minW, slotWidth(outputType(ctx, z)), contentEnd + G.PAD) + spare;
  const inset = placements.some((p) => ctx.presentation.pins[p.id]) ? 0 : (w - G.PAD - contentEnd) / 2;
  for (const p of placements) p.x += inset;
  const movePlug = (r: Plug, dx: number) => {
    r.at.x += dx;
    if (r.outAt) r.outAt.x += dx;
    if (r.geo) r.geo = shiftPort(r.geo, dx, 0);
    if (r.inlet) r.inlet = shiftPort(r.inlet, dx, 0);
  };
  for (const r of [...rows, ...right]) movePlug(r, hasRaised ? 0 : inset);
  rx += inset;
  // Inputs on a flat wall can move toward their consumers if there is no
  // stack above them. Leave them in binder order and keep the plates apart.
  if (!hasRaised && D === 0 && ys[0] === 0) {
    const leftOf = (r: Plug) => r.geo!.top.x;
    const rightOf = (r: Plug) => leftOf(r) + r.geo!.top.w;
    const gap = G.PORT_GAP + 16; // also clear the blueprint toggles beside the plates
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r.port || stackShape.has(r.port)) continue;
      const targets = ctx.machine.wires.flatMap((wire) => {
        if (wire.from.node !== z.id || !r.outlet || !samePort(r.outlet, wire.from.port)) return [];
        if (wire.to.node === z.id && wire.to.port.kind === 'result') return [rx];
        const child = childOf(ctx, z.id, wire.to.node);
        const p = child === undefined ? undefined : positions.get(child);
        if (!p) return [];
        const s = shape(ctx, p.id);
        const socket = p.id === wire.to.node && [...s.rows, ...s.right].find((t) => t.key === portKey(wire.to.port));
        if (wire.to.port.kind === 'fn') return [p.x - (p.id === wire.to.node ? reachRight(socketType(ctx, ctx.nodes.get(p.id)!, wire.to.port)) : ENCLOSURE + 2 * G.STUB)];
        return [p.x + (socket ? socket.at.x : s.w / 2)];
      });
      if (!targets.length) continue;
      const min = i ? rightOf(rows[i - 1]) + gap : G.PAD;
      const max = i + 1 < rows.length ? leftOf(rows[i + 1]) - gap : w - G.PAD;
      const want = targets.reduce((a, b) => a + b) / targets.length - r.outAt!.x;
      if (min + r.geo!.top.w <= max) {
        const dx = Math.max(min - leftOf(r), Math.min(want, max - rightOf(r)));
        movePlug(r, dx);
        const type = right.find(t => t.port === r.port);
        if (type) movePlug(type, dx);
      }
    }
  }
  if (z.kind === 'machine') ry = Math.max(ry, 360);
  if (emptyLambda) ry = Math.max(ry, 352);
  const h = ry + G.BW;
  const rport = backPort(rx, ry, rtext);
  if (z.kind === 'machine') right.push({ key: 'resultType', socket: { kind: 'resultType' }, label: 'result type', at: typeAt(), enter: 'down', geo: rport });
  right.push({ key: 'result', socket: { kind: 'result' }, label: 'result', at: resultAt(), enter: 'down', geo: rport });
  const terraces: Shape['terraces'] = [];
  for (let k = D + 1; k >= 1; k--) {
    const hk = ys[k - 1];
    if (hk > 0 && groupEnd[k - 1] > G.PAD) terraces.push({ level: k, r: { x: G.SW, y: G.HH, w: Math.max(8, groupEnd[k - 1] + inset - G.PORT_GAP - G.SW), h: hk } });
  }
  return {
    w, h, rows, right, kids: [...kidsAt, ...floor], terraces,
    ...(z.kind === 'lambda' || z.kind === 'pi' ? { out: outletAt(ctx, z, w, h) } : {}),
    interior: { x: G.SW, y: G.HH, w: w - 2 * G.SW, h: h - G.HH - G.BW },
  };
}

// ---- stored geometry ----

// A node has a place once its box has a size. A box of size 0 is only the
// position a palette drop asked for.
const known = (ctx: Ctx, id: NodeId) => { const b = ctx.presentation.boxes[id]; return !!b && b.w > 0 && b.h > 0; };

function forget(ctx: Ctx, id: NodeId) {
  ctx.shapes.delete(id);
  for (const k of ctx.children.get(id) ?? []) forget(ctx, k);
}

// Gives a node with no stored place its natural size at `at`, and does the
// same for what it holds, from the layout the node would get on its own. This
// is the only time automatic layout decides anything.
function adopt(ctx: Ctx, id: NodeId, at: Pt) {
  const n = ctx.nodes.get(id)!;
  const s = shape(ctx, id);
  ctx.presentation.boxes[id] = { x: at.x, y: at.y, w: s.w, h: s.h, ...(detached(ctx, n) ? { field: true } : {}) };
  if (isZone(n)) {
    const slots: ZoneSlots = (ctx.presentation.slots[id] ??= { ports: {} });
    for (const r of s.rows) if (r.port && r.outAt && r.geo) slots.ports[r.port] = {
      x: r.outAt.x, y: r.outAt.y, chars: Math.max(charsOf(r.geo.text), Math.round((r.geo.plate.w - 12) / TAG_CHAR)),
      ...(hallRaised(ctx, n, r.port) ? { hallRaised: true } : {}),
    };
    const res = s.right.find((r) => r.key === 'result');
    if (res?.geo) slots.result = { x: res.at.x, chars: charsOf(res.geo.text) };
    ctx.presentation.slots[id] = slots;
  }
  for (const k of s.kids) if (!known(ctx, k.id)) adopt(ctx, k.id, { x: k.x, y: k.y });
  delete ctx.presentation.pins[id];
  forget(ctx, id);
}

export const apart = (a: Rect, b: Rect, gap = 0) => a.x + a.w + gap <= b.x || b.x + b.w + gap <= a.x || a.y + a.h + gap <= b.y || b.y + b.h + gap <= a.y;

// The first free place on the grid, row by row, for a box of this size in
// the interior below `top`. With nothing free: past the last sibling on the
// right (`row`) or under them.
function freeSpot(parent: Box, top: number, bottom: number, sibs: Box[], size: { w: number; h: number }, row: boolean): Pt {
  const at = (v: number) => Math.ceil(v / GRID) * GRID;
  for (let y = at(top); y + size.h + bottom <= parent.h; y += GRID) {
    for (let x = at(G.SW); x + size.w + G.SW <= parent.w; x += GRID) {
      if (sibs.every((b) => apart({ x, y, ...size }, b, GRID))) return { x, y };
    }
  }
  if (row) return { x: at(Math.max(G.PAD, ...sibs.map((b) => b.x + b.w + GRID))), y: at(top) };
  return { x: at(G.SW), y: at(Math.max(top, ...sibs.map((b) => b.y + b.h)) + 2 * GRID) };
}

// The free grid spot nearest to `want` inside the interior, for a drop that
// would land on a sibling. A drop that is already clear stays where it is.
function nearestFree(parent: Box, top: number, bottom: number, sibs: Box[], size: { w: number; h: number }, want: Pt): Pt | undefined {
  const free = (x: number, y: number) => sibs.every((b) => apart({ x, y, ...size }, b, GRID));
  if (free(want.x, want.y)) return want;
  let best: Pt | undefined, bd = Infinity;
  for (let y = Math.ceil(Math.min(top, G.HH + PORT.PLATE) / GRID) * GRID; y + size.h + bottom <= parent.h; y += GRID) {
    for (let x = Math.ceil(G.SW / GRID) * GRID; x + size.w + G.SW <= parent.w; x += GRID) {
      const d = (x - want.x) ** 2 + (y - want.y) ** 2;
      if (d < bd && free(x, y)) { best = { x, y }; bd = d; }
    }
  }
  return best;
}

// Places the children of `parent` that have no place yet. `grow`: a Match
// takes its arms in a row and gets room for them, once.
function placeNew(ctx: Ctx, pb: Box, ids: NodeId[], top: number, grow: boolean) {
  for (const id of ids) {
    if (known(ctx, id)) continue;
    const pending = ctx.presentation.boxes[id];
    const s = shape(ctx, id);
    const sibs = ids.filter((k) => k !== id && known(ctx, k)).map(k => {
      const b = ctx.presentation.boxes[k];
      return sideFootprint(ctx, k, b) ?? b;
    });
    // Search on the body's grid, not the edge of a variably sized plate.
    const footprint = sideFootprint(ctx, id, { x: 0, y: 0, w: s.w, h: s.h });
    const west = footprint ? Math.ceil(-footprint.x / GRID) * GRID : 0;
    const north = footprint ? Math.ceil(-footprint.y / GRID) * GRID : 0;
    const size = footprint ? { w: footprint.w + west + footprint.x, h: footprint.h + north + footprint.y } : s;
    const bottom = grow ? G.HH : G.BW + 2 * G.STUB + G.RH;
    const want = pending && {
      x: west ? Math.max(Math.ceil(G.SW / GRID) * GRID, pending.x - west) : pending.x,
      y: north ? Math.max(Math.ceil(G.HH / GRID) * GRID, pending.y - north) : pending.y,
    };
    const at = (want && nearestFree(pb, top, bottom, sibs, size, want)) ?? freeSpot(pb, top, bottom, sibs, size, grow);
    adopt(ctx, id, { x: at.x + west, y: at.y + north });
    const b = ctx.presentation.boxes[id];
    if (grow) { pb.w = Math.max(pb.w, b.x + b.w + G.PAD); pb.h = Math.max(pb.h, b.y + b.h + G.GAPY / 2 + G.HH); }
  }
}

// Expand the north or west walls around saved parts without moving them.
function growRoom(ctx: Ctx, children: NodeId[], box: Box, slots?: ZoneSlots,
  { left = G.SW as number, top = G.HH as number, bottom = G.BW + G.GAPY / 2 } = {}) {
  const footprints = children.flatMap(id => {
    const s = shape(ctx, id); // Fit nested rooms before measuring their outer footprint.
    const b = ctx.presentation.boxes[id];
    const n = ctx.nodes.get(id)!;
    if (n.locked) return [];
    const footprint = sideFootprint(ctx, id, b) ?? (s.roomGrew || n.kind === 'lambda' ? b : undefined);
    return footprint ? [footprint] : [];
  });
  const dx = Math.ceil(Math.max(0, ...footprints.map(b => left - b.x)) / GRID) * GRID;
  const dy = Math.ceil(Math.max(0, ...footprints.map(b => top - b.y)) / GRID) * GRID;
  const w = Math.max(box.w, ...footprints.map(b => b.x + b.w + G.PAD)) + dx;
  const h = Math.max(box.h, ...footprints.map(b => b.y + b.h + bottom)) + dy;
  const grew = w > box.w || h > box.h;
  box.x -= dx; box.y -= dy; box.w = w; box.h = h;
  if (dx || dy) {
    for (const id of children) { ctx.presentation.boxes[id].x += dx; ctx.presentation.boxes[id].y += dy; }
    if (slots) {
      for (const p of Object.values(slots.ports)) if (!p.field) { p.x += dx; p.y += dy; }
      if (slots.result) slots.result.x += dx;
    }
  }
  return grew;
}

// A saved wall slot reserves its original span. Share the remaining gap
// between neighbours so both plates can grow without moving their carriers.
function wallSlotText(text: string, slot: { x: number; y: number; chars: number }, slots: typeof slot[], width: number) {
  const base = sized(slot.chars), L = reachLeft(base), R = reachRight(base);
  let spare = Math.min(slot.x - L, width - slot.x - R);
  for (const q of slots) {
    if (q === slot || Math.abs(q.y - slot.y) >= 2 * PORT.PLATE) continue;
    const gap = q.x > slot.x ? q.x - reachLeft(sized(q.chars)) - slot.x - R : slot.x - L - q.x - reachRight(sized(q.chars));
    spare = Math.min(spare, (gap - 4) / 2);
  }
  return slotText(text, slotWidth(base) + 2 * Math.max(0, spare));
}

// A zone as the player left it: the box, the input slots on its top wall, the
// result in its bottom wall, and every child where it stands.
function zoneRigid(ctx: Ctx, z: Zone, box: Box): Shape {
  const inputs = hallFirst(ctx, z);
  const children = zoneKids(ctx, z);
  const zdeck = deckOf(ctx.decks, z.id);
  const prel = (p: string) => Math.max(0, portDeck(ctx.decks, z.id, { kind: 'port', port: p }) - zdeck);
  const typed = new Set(z.ports.filter((p) => typedPort(z, p.id)).map((p) => p.id));
  const sl = (ctx.presentation.slots[z.id] ??= { ports: {} });
  for (const id of Object.keys(sl.ports)) if (!z.ports.some((p) => p.id === id)) delete sl.ports[id];

  // A stored input step no longer has a floor if nothing stands above it.
  // Re-seat those inputs on the wall without moving any of the blocks.
  const highest = Math.max(0, ...inputs.map((p) => prel(p.id)), ...children.map((id) => deckOf(ctx.decks, id) - zdeck));
  for (const p of inputs) {
    const slot = sl.ports[p.id];
    if (slot && !splitZone(ctx, z.id) && slot.y > G.HH + PORT.REACH && prel(p.id) >= highest) delete sl.ports[p.id];
  }

  // A new input takes the first free slot on its step of the wall.
  for (const p of inputs) {
    const raised = hallRaised(ctx, z, p.id);
    if (sl.ports[p.id]) continue;
    const d = prel(p.id), chars = inputChars(p.name, portType(ctx, z, p.id), raised);
    const others = inputs.filter((q) => q.id !== p.id && sl.ports[q.id]);
    const step = others.find((q) => prel(q.id) === d);
    const higher = others.filter((q) => prel(q.id) > d).map((q) => sl.ports[q.id].y + G.STEP);
    const y = splitZone(ctx, z.id) ? G.HH + PORT.REACH + (raised ? HALL_STEP : 0)
      : step ? sl.ports[step.id].y : higher.length ? Math.min(...higher) : G.HH + PORT.REACH;
    const L = reachLeft(sized(chars)), R = reachRight(sized(chars));
    const raisedEnd = Math.max(G.PAD, ...others.filter(q => sl.ports[q.id].hallRaised)
      .map(q => { const o = sl.ports[q.id]; return o.x + reachRight(sized(o.chars)) + G.PORT_GAP; }));
    let x = Math.ceil((raisedEnd + G.STUB + 2 + L) / GRID) * GRID;
    const busy = (px: number) => others.some((q) => {
      const o = sl.ports[q.id];
      return (!raised || o.hallRaised) && Math.abs(o.y - y) < 2 * PORT.PLATE && px - L - 8 < o.x + reachRight(sized(o.chars)) && o.x - reachLeft(sized(o.chars)) - 8 < px + R;
    });
    while (busy(x)) x += GRID;
    sl.ports[p.id] = { x, y, chars, ...(raised ? { hallRaised: true } : {}) };
    if (raised) for (const q of others) {
      const slot = sl.ports[q.id];
      if (!slot.hallRaised && slot.x - reachLeft(sized(slot.chars)) < x + R + G.PORT_GAP) delete sl.ports[q.id];
    }
    box.w = Math.max(box.w, x + R + G.PAD);
  }
  const ports = inputs.map((p) => sl.ports[p.id]);
  const portsBottom = Math.max(G.HH, ...ports.map((q) => q.y + 6 + PORT.PLATE));
  placeNew(ctx, box, children, portsBottom + G.PAD, false);
  const rtext = socketType(ctx, z, { kind: 'result' });
  if (!sl.result) {
    const x = Math.max(G.PAD + reachLeft(rtext), box.w / 2);
    sl.result = { x, chars: charsOf(rtext) };
    box.w = Math.max(box.w, x + reachRight(rtext) + G.PAD);
  }
  const roomGrew = growRoom(ctx, children, box, sl);
  const rx = sl.result.x, rshown = slotText(rtext, 2 * Math.min(rx, box.w - rx));
  const { w, h } = box;
  const ry = h - G.BW;

  const rows: Plug[] = [], right: Plug[] = [];
  for (const p of inputs) {
    const slot = sl.ports[p.id], { x: px, y: py } = slot, text = portType(ctx, z, p.id);
    const shown = wallSlotText(text, slot, ports, w);
    const geo = labelled(frontPort(px, py, shown, PORT.FACE), text);
    const plug: Plug = { key: `port:${p.id}`, outlet: { kind: 'port', port: p.id }, port: p.id, geo, label: p.name, at: { x: px, y: py }, enter: 'down', outAt: { x: px, y: py } };
    if (z.kind === 'lambda' && !typed.has(p.id)) Object.assign(plug, { key: `gap:${p.id}`, socket: { kind: 'gap', port: p.id }, at: { x: px, y: 0 }, inlet: labelled(backPort(px, 0, shown), text) });
    rows.push(plug);
    if (typed.has(p.id)) right.push({ key: `type:${p.id}`, socket: { kind: 'type', port: p.id }, port: p.id, geo, label: `${p.name} type`, at: socketTop(geo), enter: 'down' });
  }
  const rport = labelled(backPort(rx, ry, rshown), rtext);
  if (z.kind === 'machine') right.push({ key: 'resultType', socket: { kind: 'resultType' }, label: 'result type', at: socketTop(rport), enter: 'down', geo: rport });
  right.push({ key: 'result', socket: { kind: 'result' }, label: 'result', at: { x: rx, y: ry }, enter: 'down', geo: rport });

  // Terrace k is the step that deck k-1's inputs stand on.
  const terraces: Shape['terraces'] = [];
  const D = Math.max(0, ...inputs.map((p) => prel(p.id)));
  if (splitZone(ctx, z.id)) for (const p of inputs) {
    const q = sl.ports[p.id];
    if (!q.hallRaised) continue;
    const text = sized(q.chars), left = reachLeft(text), right = reachRight(text);
    terraces.push({ level: prel(p.id), r: { x: q.x - left - 6, y: q.y - PORT.REACH - HALL_STEP, w: left + right + 12, h: HALL_STEP } });
  }
  else for (let k = D + 1; k >= 1; k--) {
    const here = inputs.filter((p) => prel(p.id) === k - 1).map((p) => sl.ports[p.id]);
    const hk = Math.max(0, ...here.map((q) => q.y - PORT.REACH - G.HH));
    if (hk > 0) terraces.push({ level: k, r: { x: G.SW, y: G.HH, w: Math.max(8, Math.max(...here.map((q) => q.x + reachRight(sized(q.chars)))) - G.SW), h: hk } });
  }
  const kids = children.map((id) => ({ id, x: ctx.presentation.boxes[id].x, y: ctx.presentation.boxes[id].y }));
  return {
    w, h, rows, right, kids, terraces, roomGrew,
    ...(z.kind === 'lambda' || z.kind === 'pi' ? { out: outletAt(ctx, z, w, h, box) } : {}),
    interior: { x: G.SW, y: G.HH, w: w - 2 * G.SW, h: h - G.HH - G.BW },
    min: {
      w: Math.max(120, rx + reachRight(rshown) + G.PAD, ...ports.map((q) => q.x + reachRight(sized(q.chars)) + G.PAD)),
      h: portsBottom + G.GAPY / 2 + G.BW,
    },
  };
}

// The decks a child occupies: its own, its sockets', and for a zone or Match every deck its contents use.
function decksIn(ctx: Ctx, id: NodeId, into = new Set<number>()): Set<number> {
  into.add(deckOf(ctx.decks, id));
  const n = ctx.nodes.get(id);
  if (n && isZone(n)) for (const p of n.ports) into.add(portDeck(ctx.decks, id, { kind: 'port', port: p.id }));
  // A block whose sockets sit on higher decks is tall: it rises into them over its footprint.
  else if (n) for (const r of shape(ctx, id).rows) if (r.socket) into.add(portDeck(ctx.decks, id, r.socket));
  for (const k of ctx.children.get(id) ?? []) decksIn(ctx, k, into);
  return into;
}

const size = (ctx: Ctx, id: NodeId) => { const s = shape(ctx, id); return { w: s.w, h: s.h }; };

function rowFor(ctx: Ctx, n: Node, p: Plug, ox: number, oy: number, deck: number): Row {
  const shift = (q: Pt) => ({ x: q.x + ox, y: q.y + oy });
  const base = {
    key: p.key, label: p.label, at: shift(p.at), enter: p.enter,
    ...(p.outlet ? { outlet: p.outlet } : {}), ...(p.outAt ? { outAt: shift(p.outAt) } : {}),
    ...(p.text ? { text: { ...p.text, x: p.text.x + ox, y: p.text.y + oy } } : {}),
    ...(p.geo ? { port: shiftPort(p.geo, ox, oy) } : {}),
    ...(p.inlet ? { inlet: shiftPort(p.inlet, ox, oy) } : {}), deck,
  };
  if (!p.socket) return { ...base, wired: false, capped: false, missing: false };
  const socket = p.socket;
  const info = infoOf(ctx, n.id, socket);
  const wire = ctx.machine.wires.find((w) => w.to.node === n.id && samePort(w.to.port, socket));
  const err = ctx.errorAt.get(`socket:${n.id}/${portKey(socket)}`) ?? (wire ? ctx.errorAt.get(`wire:${wire.id}`) : undefined);
  const capped = isAbstracted(n, socket);
  return {
    ...base, socket, label: capped ? (abstractedName(n, socket) ?? p.label) : p.label,
    ...(info?.expected || wire ? { type: socketType(ctx, n, socket) } : {}),
    wired: !!wire, capped, missing: !!info?.missing && !wire,
    ...(info?.filled ? { filled: fmt(ctx.elab, info.filled) } : {}),
    ...(err ? { error: err } : {}),
  };
}

function position(ctx: Ctx, id: NodeId, x: number, y: number, depth: number) {
  const n = ctx.nodes.get(id)!;
  const s = shape(ctx, id);
  const deck = deckOf(ctx.decks, id);
  const body = { x, y, w: s.w, h: s.h };
  const placement = sideFootprint(ctx, id, body);
  const undockedPlacement = n.kind === 'build' || s.out?.exit === 'right' ? sideFootprint(ctx, id, body, true) : undefined;
  const view: NodeView = {
    id, node: n, ...body, placement, undockedPlacement, depth, deck, title: title(n), isZone: isZone(n) || n.kind === 'match',
    kind: n.kind, rows: [], right: [], terraces: s.terraces.map((t) => ({ ...t.r, x: t.r.x + x, y: t.r.y + y, deck: deck + t.level })),
    blueprint: 'blueprint' in n && !!n.blueprint, locked: 'locked' in n && !!n.locked, unused: ctx.elab.unused.includes(id), min: s.min ?? { w: s.w, h: s.h },
    ...(s.interior ? { interior: { ...s.interior, x: s.interior.x + x, y: s.interior.y + y } } : {}),
    ...(ctx.errorAt.get(`node:${id}`) ? { error: ctx.errorAt.get(`node:${id}`) } : {}),
  };
  if (n.kind === 'const') {
    try { if (ctx.core.declaration(n.name).kind === 'constructor') view.kind = 'ctor'; } catch { /* unknown */ }
  }
  ctx.views.set(id, view);
  const plugDeck = (p: Plug) => portDeck(ctx.decks, id, p.socket ?? p.outlet ?? { kind: 'out' });
  for (const p of s.rows) {
    const row = rowFor(ctx, n, p, x, y, plugDeck(p));
    if (p.outlet?.kind === 'port') {
      const info = ctx.elab.outlets.get(id)?.find((o) => o.outlet.kind === 'port' && o.outlet.port === p.port);
      Object.assign(row, { label: p.label, outlet: p.outlet, deck: portDeck(ctx.decks, id, p.outlet), ...(isZone(n) && hallRaised(ctx, n, p.outlet.port) ? { hallRaised: true } : {}), ...(info?.type ? { type: fmt(ctx.elab, info.type) } : {}) });
    }
    view.rows.push(row);
  }
  for (const p of s.right) view.right.push(rowFor(ctx, n, p, x, y, plugDeck(p)));
  if (s.out) {
    const at = { x: x + s.out.at.x, y: y + s.out.at.y };
    const type = outputLabel(n, outputType(ctx, n));
    const port = s.out.port && shiftPort(s.out.port, x, y);
    view.out = { at, exit: s.out.exit, outlet: { kind: 'out' }, deck, port, type };
  }
  for (const k of s.kids) position(ctx, k.id, x + k.x, y + k.y, depth + 1);
}

// List physical ports once, even when a value and a type socket share one shelf.
export function physicalPorts(v: NodeView): PortGeom[] {
  const all = [...v.rows, ...v.right].flatMap(r => [r.port, r.inlet]).concat(v.out?.port);
  return all.filter((g, i): g is PortGeom => !!g && !all.slice(0, i).some(p => p?.top.x === g.top.x && p.top.y === g.top.y && p.top.w === g.top.w));
}

// Fit the horizontal couplings after the conventional ports. The datum for
// docking stays fixed even when a housing needs a shorter type plate.
function placeSidePorts(ctx: Ctx, views: NodeView[]) {
  const occupied = views.flatMap(physicalPorts);
  const floors = views.filter(v => v.isZone).flatMap(v => ctx.mode === 'side' && v.deck === 0
    ? v.terraces : floorsAbove(v, views.filter(p => container(p.node) === v.id)));
  const docks = ctx.machine.wires.filter(w => ctx.presentation.docks[w.id]);
  const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w + 2 && b.x < a.x + a.w + 2 && a.y < b.y + b.h + 2 && b.y < a.y + a.h + 2;
  const candidates = [...views].sort((a, b) => Number(b.kind === 'build') - Number(a.kind === 'build'));
  for (const v of candidates) {
    const hosts = new Set([v.id]);
    for (let id = container(v.node); id !== undefined;) {
      hosts.add(id);
      const n = ctx.nodes.get(id);
      id = n && container(n);
    }
    const solids = views.filter(p => !hosts.has(p.id));
    const intake = v.rows.find(r => r.enter === 'right');
    const outlet = v.out?.exit === 'right' ? v.out : undefined;
    for (const plug of [intake, outlet]) {
      if (!plug || docks.some(w => plug === outlet ? w.from.node === v.id && w.from.port.kind === 'out' : w.to.node === v.id && w.to.port.kind === 'fn')) continue;
      const right = plug === outlet, edge = right ? v.x + v.w + ENCLOSURE : v.x - (v.blueprint ? ENCLOSURE : 0);
      const type = plug.type ?? '?';
      const sizes = Array.from({ length: charsOf(type) }, (_, i) => sized(charsOf(type) - i));
      const parent = ctx.views.get(container(v.node)!);
      const room = parent?.interior ?? parent;
      const top = v.y + PORT.PLATE + (right ? PORT.FACE : 0), bottom = v.y + v.h;
      const start = Math.max(top, Math.min(bottom, plug.at.y));
      const ys = [start, ...Array.from({ length: Math.ceil(v.h / 6) }, (_, i) => i + 1)
        .flatMap(i => [start - 6 * i, start + 6 * i])].filter(y => y >= top && y <= bottom);
      place: for (const inset of [false, true]) for (const size of sizes) {
        const x = right ? edge + reachLeft(size) - (inset ? reachLeft(size) + reachRight(size) : 0)
          : edge - reachRight(size) + (inset ? reachLeft(size) + reachRight(size) : 0);
        for (const y of ys) {
          const g = right ? frontPort(x, y, size) : backPort(x, y, size);
          const body = { ...g.top, h: g.top.h + (g.face?.h ?? 0) };
          if (room && !detached(ctx, v.node) && (body.x < room.x || body.x + body.w > room.x + room.w)) continue;
          const lead = { x: x - 8, y: right ? y : body.y - G.STUB * 2, w: 16, h: G.STUB * 2 };
          const blocked = (s: Rect) => overlaps(body, s) || overlaps(lead, s);
          if (occupied.some(p => blocked({ ...p.top, h: p.top.h + (p.face?.h ?? 0) })) || solids.some(blocked) || floors.some(f => f.deck > v.deck && blocked(f))) continue;
          plug.port = labelled(g, type);
          plug.side = { x, y: right ? y : g.top.y };
          occupied.push(g);
          break place;
        }
      }
    }
  }
}

// Each deck-0 zone with upper-deck contents has its own plot in the field.
// Local coordinates keep its blocks still when the hall is resized.
function placeFields(ctx: Ctx): Field[] {
  const hall = [...ctx.views.values()];
  const x = hall[0].x + hall[0].w + G.GAPX;
  let y = hall[0].y;
  const fields: Field[] = [];
  for (const owner of hall) {
    const z = owner.node;
    if (!isZone(z)) continue;
    const ids = zoneKids(ctx, z, true), ports = zonePorts(ctx, z, true);
    if (!ids.length && !ports.length) continue;
    const slots = ctx.presentation.slots[z.id];
    const placed = new Set<NodeId>();
    const stacks = new Map<string, ReturnType<typeof flow>>();
    if (ids.every((id) => !known(ctx, id)) && ports.every((p) => !slots.ports[p.id])) {
      const take = (target: NodeId, key?: string): NodeId[] => ctx.machine.wires.flatMap((w) => {
        const from = w.from.node;
        if (w.to.node !== target || (key !== undefined && portKey(w.to.port) !== key) || w.from.port.kind !== 'out' || !ids.includes(from) || placed.has(from)) return [];
        placed.add(from);
        return [from, ...take(from)];
      });
      for (const p of ports) stacks.set(p.id, flow(ctx, z.id, take(z.id, `type:${p.id}`)));
    }
    const stackHeight = Math.max(0, ...[...stacks.values()].map((s) => s.h));
    const py0 = ports.find((p) => slots.ports[p.id]) ? Math.max(...ports.map((p) => slots.ports[p.id]?.y ?? 0))
      : G.HH + PORT.REACH + (stackHeight ? stackHeight + G.GAPY : 0);
    let next = Math.max(G.PAD, ...ports.flatMap((p) => {
      const slot = slots.ports[p.id];
      return slot ? [slot.x + reachRight(sized(slot.chars)) + G.PORT_GAP] : [];
    }));
    for (const p of ports) {
      const text = portType(ctx, z, p.id);
      if (!slots.ports[p.id]) {
        const stack = stacks.get(p.id);
        const px = next + Math.max(reachLeft(text), (stack?.w ?? 0) - reachRight(text));
        slots.ports[p.id] = { x: px, y: py0, chars: charsOf(text), field: true };
        if (stack) for (const q of stack.place) adopt(ctx, q.id, { x: next + q.x, y: G.HH + stackHeight - stack.h + G.GAPY / 3 + q.y });
        next = px + reachRight(text) + G.PORT_GAP;
      }
      const slot = slots.ports[p.id], { x: px, y: py } = slot;
      const deck = portDeck(ctx.decks, z.id, { kind: 'port', port: p.id });
      const shown = wallSlotText(text, slot, ports.flatMap(q => slots.ports[q.id] ?? []), next), geo = labelled(frontPort(px, py, shown, PORT.FACE), text);
      const plug: Plug = { key: `port:${p.id}`, label: p.name, outlet: { kind: 'port', port: p.id }, geo, at: { x: px, y: py }, outAt: { x: px, y: py }, enter: 'down' };
      if (z.kind === 'lambda' && !typedPort(z, p.id)) Object.assign(plug, { key: `gap:${p.id}`, socket: { kind: 'gap', port: p.id }, at: { x: px, y: 0 }, geo: labelled(backPort(px, 0, shown), text) });
      owner.rows.push({ ...rowFor(ctx, z, plug, x, y, deck), type: text });
      if (typedPort(z, p.id)) owner.right.push(rowFor(ctx, z, { key: `type:${p.id}`, socket: { kind: 'type', port: p.id }, label: `${p.name} type`, geo, at: socketTop(geo), enter: 'down' }, x, y, deck));
    }
    const top = ports.length ? py0 + G.GAPY : G.HH + G.GAPY / 2;
    const floor = ids.filter((id) => !placed.has(id));
    if (floor.every((id) => !known(ctx, id))) {
      for (const p of flow(ctx, z.id, floor, 5 * G.W + 2 * G.GAPX).place) adopt(ctx, p.id, { x: G.PAD + p.x, y: top + p.y });
    }
    const extent = (wrap: boolean): Field => {
      const footprints = ids.filter(id => known(ctx, id)).map(id => {
        if (wrap) shape(ctx, id);
        const b = ctx.presentation.boxes[id];
        return wrap ? sideFootprint(ctx, id, b) ?? b : b;
      });
      const left = wrap ? Math.min(0, ...footprints.map(b => b.x - G.SW)) : 0;
      const above = wrap ? Math.min(0, ...footprints.map(b => b.y - G.HH)) : 0;
      return {
        owner: z.id, origin: { x, y }, x: x + left, y: y + above,
        ...(ports.length && py0 - PORT.REACH > G.HH ? { inputsY: y + py0 - PORT.REACH } : {}),
        w: Math.max(2 * G.W, next - G.PORT_GAP + G.PAD, ...footprints.map(b => b.x + b.w + G.PAD)) - left,
        h: Math.max(top + G.BW, ...footprints.map(b => b.y + b.h + G.BW + G.GAPY / 2)) - above,
      };
    };
    placeNew(ctx, extent(false), ids, top, false);
    const field = extent(true);
    for (const id of ids) {
      const b = ctx.presentation.boxes[id];
      position(ctx, id, x + b.x, y + b.y, owner.depth + 1);
    }
    fields.push(field);
    y = field.y + field.h + G.GAPY;
  }
  return fields;
}

function portType(ctx: Ctx, z: Zone, id: string): string {
  const t = ctx.elab.outlets.get(z.id)?.find((o) => o.outlet.kind === 'port' && o.outlet.port === id)?.type;
  return t ? fmt(ctx.elab, t) : '?';
}

const TYPE_SOCKETS = new Set(['type', 'resultType', 'domain', 'codomain', 'motive', 'index']);

// What a wire carries, from the socket it enters and the type of its value.
function carries(elab: BoardAnalysis, core: Core, to: Socket, type: Term | undefined): WireView['carries'] {
  if (TYPE_SOCKETS.has(to.kind)) return 'type';
  if (!type) return 'data';
  try {
    const t = elab.metas.instantiate(type);
    if (core.whnf(t).tag === 'sort') return 'type';
    const s = core.whnf(core.infer(t, elab.metas.scope(t)));
    return s.tag === 'sort' && s.level === 0 ? 'proof' : 'data';
  } catch { return 'data'; }
}

export function buildScene(machine: Machine, elab: BoardAnalysis, core: Core, problems: readonly ElabError[], presentation = blankPresentation(), mode: DeckMode = 'terraces', requiredInputs: ReadonlySet<PortId> = new Set(), statement: ReadonlySet<string> = new Set()): Scene {
  const nodes = new Map(machine.nodes.map((n) => [n.id, n]));
  const children = new Map<NodeId | undefined, NodeId[]>();
  for (const n of machine.nodes) {
    const up = container(n);
    if (up === undefined) continue;
    if (!children.has(up)) children.set(up, []);
    children.get(up)!.push(n.id);
  }
  const errorAt = new Map<string, string>();
  const loose: string[] = [];
  for (const e of problems) {
    const key = e.at.kind === 'wire' ? `wire:${e.at.wire}` : e.at.kind === 'socket' ? `socket:${e.at.node}/${portKey(e.at.socket)}` : e.at.kind === 'node' ? `node:${e.at.node}` : '';
    if (key && !errorAt.has(key)) errorAt.set(key, e.message);
    else if (!key) loose.push(e.message);
  }
  const decks = assignDecks(machine, elab), root = rootOf(machine);
  const hallInputs = new Set<string>();
  const showInput = (id: NodeId, p: Outlet) => {
    if (p.kind === 'port' && deckOf(decks, id) === 0 && portDeck(decks, id, p) > 0) hallInputs.add(portDeckKey(id, p));
  };
  if (mode === 'side') {
    if (root) for (const port of requiredInputs) showInput(root.id, { kind: 'port', port });
    // Alternative proofs can bring other inputs into the Hall as soon as
    // their value is used there. Loading an editable reference unlocks the
    // statement too; those unchanged connections are still not proof inputs.
    for (const { from, to, locked } of machine.wires) if (!locked && from.port.kind === 'port' &&
      portDeck(decks, to.node, to.port) === 0 && !statement.has(`${endKey(from)}>${endKey(to)}`)) showInput(from.node, from.port);
  }
  const ctx: Ctx = { machine, presentation, elab, core, nodes, children, shapes: new Map(), views: new Map(), errorAt, decks, mode, hallInputs };
  if (mode === 'side') for (const n of machine.nodes) {
    const box = presentation.boxes[n.id];
    if (box?.w && !!box.field !== detached(ctx, n)) delete presentation.boxes[n.id];
    if (isZone(n)) for (const p of n.ports) {
      const slots = presentation.slots[n.id]?.ports;
      const slot = slots?.[p.id];
      if (slot && (!!slot.field !== fieldPort(ctx, n, p.id) || !!slot.hallRaised !== hallRaised(ctx, n, p.id))) delete slots[p.id];
    }
  }
  if (root) {
    // The first layout of a board freezes; from then on only the player moves things.
    if (!known(ctx, root.id)) {
      adopt(ctx, root.id, { x: 40, y: 40 });
      // Spare room to build in.
      const r = presentation.boxes[root.id];
      if (!machine.wires.some(w => w.to.node === root.id && w.to.port.kind === 'result')) r.h += 304;
      forget(ctx, root.id);
    }
    shape(ctx, root.id);
    const b = presentation.boxes[root.id];
    position(ctx, root.id, b.x, b.y, 0);
  }
  const fields = root && mode === 'side' ? placeFields(ctx) : [];
  const views = [...ctx.views.values()].sort((a, b) => a.depth - b.depth);
  placeSidePorts(ctx, views);
  for (const v of views) for (const r of v.rows) {
    if (!r.port || !r.outAt) continue;
    const terraced = mode === 'terraces' && ctx.decks.max > 0 && v.kind === 'machine';
    r.nameBoard = nameBoard(r.port, r.label, terraced || r.hallRaised ? r.deck : undefined);
  }
  const wires: WireView[] = [];
  const linkLabels = new Map<string, string>();
  for (const w of machine.wires) {
    const from = ctx.views.get(w.from.node), to = ctx.views.get(w.to.node);
    if (!from || !to) continue;
    const fromRow = w.from.port.kind === 'port' ? from.rows.find((r) => r.outlet && samePort(r.outlet, w.from.port)) : undefined;
    const outlet = w.from.port.kind === 'out' ? from.out : undefined;
    const a = outlet?.side ?? outlet?.at ?? fromRow?.outAt;
    const sk = portKey(w.to.port);
    const target = [...to.rows, ...to.right].find((r) => r.key === sk);
    if (!a || !target) continue;
    const b = target.side ?? target.at;
    const deck = fromRow?.hallRaised ? 0 : fromRow?.deck ?? from.deck;
    // Only the ports located in the side field use their upper deck for routing.
    const tp = w.to.port;
    const inHall = isZone(to.node) && (tp.kind === 'type' || tp.kind === 'gap') && hallRaised(ctx, to.node, tp.port);
    const toDeck = inHall ? 0 : tp.kind === 'type' || tp.kind === 'gap' ? target.deck : to.deck;
    const lift = fromRow?.hallRaised && toDeck === 0 ? fromRow.deck : 0;
    const crossField = mode === 'side' && (deck === 0) !== (toDeck === 0);
    const docked = !crossField && presentation.docks[w.id] === true;
    const end = (at: Pt, dir: Dir, dk: number, distance: number): LinkEnd => ({ at, dir, deck: dk, tip: dir === 'down' ? { x: at.x, y: at.y + distance } : { x: at.x + distance, y: at.y } });
    let link: WireView['link'];
    if (crossField) {
      const key = `${w.from.node}/${portKey(w.from.port)}`;
      const label = linkLabels.get(key) ?? `T${linkLabels.size + 1}`;
      linkLabels.set(key, label);
      link = { label, ends: [end(a, fromRow ? 'down' : from.out?.exit ?? 'down', deck, 24), end(b, target.enter, toDeck, -24)] };
    }
    const err = errorAt.get(`wire:${w.id}`);
    const type = ctx.elab.outlets.get(w.from.node)?.find((o) => samePort(o.outlet, w.from.port))?.type;
    const carry = carries(elab, core, tp, type);
    wires.push({ wire: w, docked, from: a, to: b, path: link ? [] : [a, b], ...(link ? { link } : {}), deck, ...(lift ? { lift } : {}), ...(err ? { error: err } : {}), ...(type ? { type: fmt(elab, type) } : {}), carries: carry, locked: !!w.locked });
  }
  const scene: Scene = { nodes: views, byId: ctx.views, wires, w: 0, h: 0, decks: ctx.decks, mode, fields, errors: loose };
  routeWires(scene, nodes);
  scene.w = Math.max(0, ...views.map((v) => v.x + v.w), ...fields.map((v) => v.x + v.w)) + 40;
  scene.h = Math.max(0, ...views.map((v) => v.y + v.h), ...fields.map((v) => v.y + v.h)) + 40;
  return scene;
}

export type { Port };
