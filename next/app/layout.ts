// Layout: turns a machine and its elaboration into a scene, a list of boxes
// with rows, plugs and wires at their places in the picture (project.ts).
//
// Flow runs top to bottom. A block's sockets sit on its top edge and its
// outlet at the bottom of its front; a Build takes its function on its left
// side, and a blueprint's outlet leaves on its right. A block is stepped: the
// part with a socket on a higher deck is that much taller.
//
// A zone is a room. Its inputs open onto its floor at their own decks: the
// highest through the top wall onto the highest step, and each lower deck's
// through the front of the step above it. The blocks that build an input's
// type stand on that step, behind its type slot. The result leaves through
// the bottom wall. The rest stands on the floor in dependency rows; what is
// above its floor stands on posts. Nothing is drawn over a block or stands
// under one. Wires are routed orthogonally in the gutters (routing.ts).
import { blockLabel } from '../../core/notation.mjs';
import type { Core } from '../../core/checker.mjs';
import type { Term } from '../../core/terms.mjs';
import type { BoardAnalysis, ElabError, SocketInfo } from '../elaborate.ts';
import { addBlock } from '../edit.ts';
import type { Template } from '../edit.ts';
import { fixedSockets, isAbstracted, isZone, abstractedName, portKey, rootOf, samePort, typedPort } from '../graph.ts';
import type { Machine, Node, NodeId, Outlet, Port, Socket, Wire, Zone } from '../graph.ts';
import { assignDecks, deckOf, portDeck } from './decks.ts';
import type { Decks } from './decks.ts';
import { RISE, rise } from './project.ts';
import { routeWires } from './routing.ts';
import { clearOffset, uncovered } from './clearance.ts';
import { blankPresentation } from './board.ts';
import type { Presentation, Pt, Size } from './board.ts';
import { FACE, LANDING, PLATE, TYPE_FS, frontPort, hood, landingBox, plateWidth, reachLeft, reachRight, shiftFitting, socketTop } from './ports.ts';
import type { Fitting } from './ports.ts';

export const G = {
  RH: 34, // a text row inside a block
  HH: 44, // a Match's header
  WALL: RISE, // a zone's top wall, one deck high
  FRONT: 40, // a block's front
  BW: 40, // a zone's bottom wall
  SW: 12, // a zone's side wall
  W: 220, // a standard block
  PAD: 26, // a zone's inner margin, wide enough for a wire
  GAPX: 32, // the vertical gutter between blocks in a row
  GAPY: 30, // the horizontal gutter between rows, including a north hood and landing
  DOCK: 18, // the gap under a docked block
  STEP: 36, // the least depth of a step of floor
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
  outAt?: Pt; // a port's outlet, at the foot of the wall or step it opens through
  text?: Rect; // where the row's label and type are written
  fitting?: Fitting; // the socket, or the value outlet when this row has no socket
  valueFitting?: Fitting; // a zone input, including when it also has an external gap
  mouth?: Pt; // a separate type connection
  wired: boolean;
  capped: boolean; // abstracted by a blueprint
  wireable: boolean;
  missing: boolean;
  filled?: string;
  error?: string;
  deck: number;
}
export interface Terrace extends Rect { deck: number; down: number } // the top of a step of floor; its front is `down` decks high
export interface Solid extends Rect { level: number } // a part of a block: its top, and its front `level` decks taller than the block's
export interface NodeView {
  id: NodeId;
  node: Node;
  x: number; y: number; w: number; h: number;
  depth: number;
  deck: number;
  lift: number; // how many decks above the floor under it
  top: number; // how far its lowest part starts below y
  front: number; // how tall its lowest part's front is
  solids: Solid[]; // lowest first
  plate?: Rect; // where a block's name goes
  title: string;
  kind: string; // the drawing style: const, ctor, sort, build, self, match, arrow, lambda, pi, machine, arm
  isZone: boolean;
  rows: Row[]; // sockets on the top edge (a Build's function on its left), or a zone's ports
  right: Row[]; // a zone's own sockets: its ports' types, its result type and its result
  out?: { at: Pt; exit: Dir; outlet: Outlet; type?: string; deck: number; fitting?: Fitting };
  interior?: Rect; // where a zone's blocks stand, or a Match's arms
  terraces: Terrace[]; // a zone's steps of floor, lowest deck first
  wallFoot: number; // where a zone's lowest floor meets its top wall
  workBay?: Rect; // clear floor reserved for a new block
  minSize?: Size;
  blueprint: boolean;
  locked: boolean;
  unused: boolean;
  error?: string;
}
export interface WireView {
  wire: Wire;
  docked: boolean;
  from: Pt; to: Pt;
  path: Pt[]; // orthogonal, from `from` to `to`
  wall?: { side?: number; south: number }; // supports for a room result service
  deck: number;
  drop: number; // how many decks it goes down at its end
  error?: string;
  type?: string;
  carries: 'proof' | 'data' | 'type'; // a proof rides a pipe, data a belt, a type a dashed line
  locked: boolean;
}
export interface Scene {
  nodes: NodeView[]; // outermost first, so inner zones draw over their parents
  byId: Map<NodeId, NodeView>;
  wires: WireView[];
  w: number; h: number;
  decks: Decks;
  errors: string[]; // errors that sit on no block or wire
  flowWidth: number;
  refusedDrop: boolean;
}

const charW = (s: string, fs: number) => s.length * fs * 0.56;
const WT = 34;
const LIP = 12; // the north hood overlaps its host's top edge
const OUTSIDE = 14; // blueprint enclosure thickness
const BUILD_PLATE_MAX = 114; // width of the left-side function plate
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
interface Plug { key: string; socket?: Socket; outlet?: Outlet; port?: string; label: string; at: Pt; enter: Dir; outAt?: Pt; text?: Rect; fitting?: Fitting; valueFitting?: Fitting; mouth?: Pt }
interface Placement { id: NodeId; x: number; y: number }
interface Shape {
  w: number; h: number;
  rows: Plug[]; right: Plug[];
  out?: { at: Pt; exit: Dir; fitting?: Fitting };
  kids: Placement[];
  interior?: Rect;
  top: number;
  front: number;
  solids: Solid[];
  plate?: Rect;
  terraces: { level: number; r: Rect; down: number }[]; // level relative to the zone
  wallFoot?: number;
  workBay?: Rect;
  minSize?: Size;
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
  lifts: Map<NodeId, number>;
  width: number; // how wide a row of blocks gets
  widenedBay: boolean;
  workshop?: NodeId;
  previous?: Scene;
  dragging: ReadonlySet<NodeId>;
  resizing: boolean;
  localZone?: NodeId;
  refusedDrop: boolean;
}

const fmt = (elab: BoardAnalysis, t: Term) => elab.metas.show(t).replace(/\?/g, '…');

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

function outletAt(ctx: Ctx, n: Node, w: number, h: number, x = w / 2, face = FACE): NonNullable<Shape['out']> {
  const t = ctx.elab.outlets.get(n.id)?.find(o => o.outlet.kind === 'out')?.type;
  const width = plateWidth(t ? fmt(ctx.elab, t) : '…');
  if ('blueprint' in n && n.blueprint) {
    const at = { x: w, y: h / 2 };
    return { at, exit: 'right', fitting: frontPort(w + OUTSIDE + reachLeft(width), Math.max(PLATE + FACE, at.y), width) };
  }
  return { at: { x, y: h }, exit: 'down', fitting: frontPort(x, h, width, face) };
}

// A dock keeps its mechanical joint. Free carriers use the exposed fittings.
export const inletPoint = (row: Row) => row.mouth ?? row.fitting?.at ?? row.at;
export const outletPoint = (v: NodeView, key: string) => key === 'out' ? v.out?.fitting?.at ?? v.out?.at
  : v.rows.find(r => r.outlet?.kind === 'port' && `port:${r.outlet.port}` === key)?.valueFitting?.at;

function shape(ctx: Ctx, id: NodeId): Shape {
  const memo = ctx.shapes.get(id);
  if (memo) return memo;
  const n = ctx.nodes.get(id)!;
  const s = isZone(n) ? zoneShape(ctx, n) : n.kind === 'match' ? matchShape(ctx, n) : blockShape(ctx, n);
  ctx.shapes.set(id, s);
  return s;
}

// Each socket gets its own casting, as many decks taller as the socket is
// higher than the block. The hood attaches to the north edge of that casting.
function blockShape(ctx: Ctx, n: Node, reserveBuild = false): Shape {
  const socks = socketsOf(ctx, n);
  if (reserveBuild) for (let index = 0; index < 2; index++) socks.push({ socket: { kind: 'arg', index }, label: '' });
  const side = (s: Socket) => n.kind === 'build' && s.kind === 'fn';
  const top = socks.filter((s) => !side(s.socket));
  const k = top.length;
  const level = (socket: Socket) => portDeck(ctx.decks, n.id, socket) - deckOf(ctx.decks, n.id);
  const tagW = top.map((t) => {
    const width = plateWidth(socketType(ctx, n, t.socket));
    return Math.max(48, infoOf(ctx, n.id, t.socket)?.inferable ? Math.min(width, 68) : width);
  });
  const plateW = n.kind === 'build' ? 78 : Math.min(128, charW(title(n), TYPE_FS) + 44);
  const colW = tagW.map(w => reachLeft(w) + reachRight(w) + 10);
  const span = colW.reduce((a, w) => a + w, 0);
  const least = Math.max(span + 20, n.kind === 'sort' && !k ? 150 : G.W);
  const columns = (w: number) => {
    let x = w - span - 8;
    return colW.map((cw, i) => { const at = x + reachLeft(tagW[i]) + 5; x += cw; return at; });
  };
  // The parts of the block by height, left to right. What is left of the
  // tags is a part of its own when it holds the name or the side inlet.
  const parts = (w: number) => {
    const out: { x0: number; x1: number; level: number }[] = [];
    columns(w).forEach((x, i, at) => out.push({ x0: x - reachLeft(tagW[i]) - 5, x1: i + 1 < k ? at[i + 1] - reachLeft(tagW[i + 1]) - 5 : w, level: level(top[i].socket) }));
    const left = out[0]?.x0 ?? w;
    if (left >= plateW || n.kind === 'build' || !k) out.unshift({ x0: 0, x1: left, level: 0 });
    else out[0].x0 = 0;
    return out.reduce<typeof out>((a, p) => { const q = a.at(-1); if (q && q.level === p.level) q.x1 = p.x1; else a.push({ ...p }); return a; }, []);
  };
  const roomy = (ps: ReturnType<typeof parts>) => ps.some((p) => p.x1 - p.x0 >= plateW);
  let w = Math.max(least, ctx.presentation.anchors[n.id]?.minW ?? 0);
  if (!roomy(parts(w)) || (n.kind === 'build' && columns(w).length && columns(w)[0] - reachLeft(tagW[0]) - 5 < plateW)) w = Math.max(w, span + 24 + plateW);
  const ps = parts(w), at = columns(w);
  const depth = k ? 84 : 56, h0 = depth + G.FRONT;
  const T = rise(Math.max(0, ...ps.map((p) => p.level)));
  const rows = socks.map(({ socket, label }): Plug => {
    const ti = top.findIndex((t) => t.socket === socket);
    const y = T - rise(level(socket));
    if (side(socket)) {
      const width = reserveBuild ? BUILD_PLATE_MAX : Math.min(BUILD_PLATE_MAX, plateWidth(socketType(ctx, n, socket)));
      return { key: portKey(socket), socket, label, at: { x: 0, y: y + G.HH / 2 }, enter: 'right',
        fitting: hood(-reachRight(width) - ('blueprint' in n && n.blueprint ? OUTSIDE : 0), y + G.HH, width) };
    }
    const x = at[ti];
    return {
      key: portKey(socket), socket, label, at: { x, y }, enter: 'down',
      fitting: hood(x, y + LIP, tagW[ti]),
      text: { x: x - tagW[ti] / 2, y: y + LIP + 2, w: tagW[ti], h: G.RH - 8 },
    };
  });
  const named = ps.filter((p) => p.x1 - p.x0 >= plateW).sort((a, b) => a.level - b.level || b.x1 - b.x0 - a.x1 + a.x0)[0] ?? ps[0];
  const py = T - rise(named.level);
  const plate = { x: named.x0 + 8, y: py + 10, w: named.x1 - named.x0 - 16, h: depth - PLATE - 14 };
  const h = Math.max(T + h0, ctx.presentation.anchors[n.id]?.minH ?? 0);
  const out = outletAt(ctx, n, w, h, w / 2, G.FRONT);
  const solids: Solid[] = [{ x: 0, y: T, w, h: h0, level: 0 }];
  for (const p of ps) if (p.level > 0) solids.push({ x: p.x0, y: T - rise(p.level), w: p.x1 - p.x0, h: h0 + rise(p.level), level: p.level });
  return { w, h, rows, right: [], out, kids: [], terraces: [], top: T, front: G.FRONT, solids, plate };
}

// The type a socket shows: what it expects, or the type of what is wired into it.
function socketType(ctx: Ctx, n: Node, socket: Socket): string {
  const t = infoOf(ctx, n.id, socket)?.expected;
  const s = t ? fmt(ctx.elab, t) : '…';
  if (s !== '…') return s;
  const w = ctx.machine.wires.find((x) => x.to.node === n.id && samePort(x.to.port, socket));
  const o = w && ctx.elab.outlets.get(w.from.node)?.find((q) => samePort(q.outlet, w.from.port))?.type;
  return o ? fmt(ctx.elab, o) : s;
}

// A Match: its sockets over the dispatch band, the scrutinee last so its
// sleeve runs down into the sorter; the arms side by side, then the collect
// band. A socket on a higher deck stands on a tower over the band.
const TOWER = 34;
function matchShape(ctx: Ctx, n: Node): Shape {
  const socks = socketsOf(ctx, n).sort((a, b) => Number(a.socket.kind === 'scrutinee') - Number(b.socket.kind === 'scrutinee'));
  const k = socks.length;
  const level = (socket: Socket) => portDeck(ctx.decks, n.id, socket) - deckOf(ctx.decks, n.id);
  const T = rise(Math.max(0, ...socks.map((s) => level(s.socket))));
  const band = 80;
  const colWidth = 146;
  const titleX = 12 + k * colWidth + 22;
  const headerW = titleX + 112;
  const arms = ctx.children.get(n.id) ?? [];
  const inset = G.SW + 6;
  const armTop = T + band + G.GAPY / 2;
  let x = inset;
  const kids = arms.map((a) => {
    const s = shape(ctx, a), anchor = anchorOf(ctx, a, n.id);
    const p = { id: a, x: anchor?.x ?? x, y: anchor?.y ?? armTop };
    x += s.w + G.GAPX / 2;
    return p;
  });
  if (ctx.previous) settleGroups(ctx, n.id, kids.map(p => [p]), () => [], inset, armTop);
  const size = ctx.presentation.anchors[n.id];
  const w = Math.max(headerW, G.W, size?.minW ?? 0, ...kids.map(p => p.x + shape(ctx, p.id).w + inset));
  const h = Math.max(size?.minH ?? 0, armTop + 40 + G.GAPY / 2 + G.HH,
    ...kids.map(p => p.y + shape(ctx, p.id).h + G.GAPY / 2 + G.HH));
  const colX = (i: number) => 12 + (i + .5) * colWidth + 8;
  const rows = socks.map(({ socket, label }, i): Plug => ({
    key: portKey(socket), socket, label, at: { x: colX(i), y: T - rise(level(socket)) }, enter: 'down',
    fitting: hood(colX(i), T - rise(level(socket)) + LIP, Math.min(116, plateWidth(socketType(ctx, n, socket)))),
  }));
  const solids: Solid[] = [{ x: 0, y: T, w, h: h - T, level: 0 }];
  socks.forEach(({ socket }, i) => { const l = level(socket); if (l > 0) solids.push({ x: colX(i) - TOWER / 2, y: T - rise(l), w: TOWER, h: rise(l) + 24, level: l }); });
  const plate = { x: titleX, y: T + 22, w: 102, h: WT };
  return { w, h, rows, right: [], out: outletAt(ctx, n, w, h), kids, interior: { x: 0, y: T + band, w, h: h - T - band - G.HH }, terraces: [], top: T, front: 0, solids, plate };
}

const anchorOf = (ctx: Ctx, id: NodeId, parent: NodeId) => {
  const a = ctx.presentation.anchors[id];
  return a?.parent === parent ? a : undefined;
};

function inletFitting(ctx: Ctx, id: NodeId, p: Plug): Fitting | undefined {
  const f = p.fitting;
  if (!f || !ctx.machine.wires.some(w => ctx.presentation.docks[w.id] && w.to.node === id && portKey(w.to.port) === p.key)) return f;
  return p.enter === 'right' ? undefined : shiftFitting(f, 0, p.at.y - f.at.y);
}

function outletFitting(ctx: Ctx, id: NodeId, out: Shape['out']): Fitting | undefined {
  if (out?.exit === 'right' && ctx.machine.wires.some(w => ctx.presentation.docks[w.id] && w.from.node === id && w.from.port.kind === 'out')) return;
  return out?.fitting;
}

const fittingRects = (f: Fitting | undefined) => f ? [f.top, f.face ?? landingBox(f)] : [];
const rowRects = (p: Pick<Plug, 'fitting' | 'valueFitting'>) => [...fittingRects(p.fitting), ...fittingRects(p.valueFitting)];
const translate = (r: Rect, p: Pt): Rect => ({ ...r, x: r.x + p.x, y: r.y + p.y });

// Posts reserve the picture down to the deck on which the block stands.
function casing(s: Pick<Shape, 'w' | 'h' | 'top'>, lift: number, blueprint: boolean): Rect {
  const t = blueprint ? OUTSIDE : 0;
  const y = Math.min(0, s.top - t);
  return { x: -t, y, w: s.w + 2 * t, h: s.h + Math.max(t, rise(lift)) - y };
}

export function nodeClearance(v: NodeView): Rect[] {
  return [translate(casing(v, v.lift, v.blueprint), v), ...v.rows.flatMap(rowRects), ...v.right.flatMap(rowRects), ...fittingRects(v.out?.fitting)];
}

// Model the carried part without checking a trial edit or finding any routes.
// A Build reserves room for its wide function fitting and two compact arguments.
export function templateFootprint(machine: Machine, elab: BoardAnalysis, core: Core, t: Template) {
  const trial = { ...machine, nodes: [...machine.nodes], wires: [] };
  const [id] = addBlock(trial, t, rootOf(machine)!.id);
  const node = trial.nodes.find(n => n.id === id)!;
  const ctx: Ctx = {
    machine: trial, elab, core, presentation: blankPresentation(), decks: { node: new Map(), port: new Map(), max: 0 },
    nodes: new Map([[id, node]]), children: new Map(), views: new Map(), shapes: new Map(), errorAt: new Map(),
    lifts: new Map(), width: WIDTHS[0], widenedBay: false, dragging: new Set(), resizing: false, refusedDrop: false,
  };
  const s = t.kind === 'build' ? blockShape(ctx, node, true) : shape(ctx, id);
  const body = { x: 0, y: 0, w: s.w, h: s.h };
  const parts = [casing(s, 0, 'blueprint' in node && !!node.blueprint),
    ...s.rows.flatMap(rowRects), ...s.right.flatMap(rowRects), ...fittingRects(s.out?.fitting)];
  return { body, parts };
}

function settleGroups(ctx: Ctx, parent: NodeId, groups: Placement[][], keepOut: (p: Placement) => Rect[], left: number, top: number) {
  const oldParent = ctx.previous?.byId.get(parent);
  const same = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  const parts = (p: Placement) => {
    const s = shape(ctx, p.id), n = ctx.nodes.get(p.id)!;
    return [casing(s, ctx.lifts.get(p.id) ?? 0, 'blueprint' in n && !!n.blueprint),
      ...s.rows.flatMap(r => rowRects({ ...r, fitting: inletFitting(ctx, p.id, r) })),
      ...s.right.flatMap(rowRects), ...fittingRects(outletFitting(ctx, p.id, s.out))].map(r => translate(r, p));
  };
  const stayed = (p: Placement) => {
    const old = ctx.previous?.byId.get(p.id);
    return old && oldParent && container(old.node) === parent && !ctx.dragging.has(p.id) &&
      same(p.x, old.x - oldParent.x) && same(p.y, old.y - oldParent.y) ? old : undefined;
  };
  const previousParts = (old: NodeView) => nodeClearance(old).map(r => translate(r, { x: -oldParent!.x, y: -oldParent!.y }));
  const changed = (p: Placement) => {
    const old = stayed(p);
    if (!old) return true;
    const before = previousParts(old), after = parts(p);
    return after.length !== before.length || after.some((r, i) => {
      const b = before[i];
      return !same(r.x, b.x) || !same(r.y, b.y) || !same(r.w, b.w) || !same(r.h, b.h);
    });
  };
  const occupied: Rect[] = [], moving: Placement[][] = [];
  for (const group of groups) {
    if (!group.some(changed) || (!ctx.resizing && group.some(p => ctx.nodes.get(p.id)?.locked))) occupied.push(...group.flatMap(parts));
    else moving.push(group);
  }
  const dragged = (group: Placement[]) => group.some(p => ctx.dragging.has(p.id));
  const stationaryRoom = (group: Placement[]) => {
    const zone = ctx.localZone;
    return zone !== undefined && !dragged(group) && group.some(p => {
      const old = stayed(p);
      return old?.isZone && old.blueprint && (p.id === zone || childOf(ctx, p.id, zone) !== undefined);
    });
  };
  // Local construction can grow its enclosing blueprint, not relocate it.
  // Reserve that growth before settling other changes, or refuse the edit.
  const priority = (group: Placement[]) => stationaryRoom(group) ? 0 :
    dragged(group) || group.some(p => !ctx.previous?.byId.has(p.id)) ? 2 : 1;
  moving.sort((a, b) => priority(a) - priority(b));
  for (const group of moving) {
    const fixed = stationaryRoom(group);
    const clearance = group.flatMap(p => {
      const old = fixed && stayed(p);
      return old ? uncovered(parts(p), previousParts(old)) : parts(p);
    });
    const offset = clearOffset(clearance, [...occupied, ...group.flatMap(keepOut)], left, top,
      fixed || ctx.resizing || dragged(group));
    if (!offset) ctx.refusedDrop = true;
    else for (const p of group) { p.x += offset.x; p.y += offset.y; }
    occupied.push(...group.flatMap(parts));
  }
}

// What a block needs of the picture and of the floor: `h` is drawn, and it
// stands `lift` below that, from `back` on.
interface Box { w: number; h: number; back: number; lift: number; left: number; right: number }
function boxOf(ctx: Ctx, id: NodeId): Box {
  const s = shape(ctx, id), lift = rise(ctx.lifts.get(id) ?? 0);
  const left = Math.max(0, -(s.rows.find(r => r.enter === 'right')?.fitting?.top.x ?? 0));
  const side = s.out?.exit === 'right' ? s.out.fitting?.top : undefined;
  const right = side ? side.x + side.w - s.w : 0;
  return { w: s.w, h: s.h, back: s.top + s.front + lift, lift, left, right };
}
// How far below the top of `a` the top of `b` is, when `b` stands in front of it.
const inFront = (a: Box, b: Box, gap: number) => Math.max(a.h + gap, a.h + a.lift + 12 - b.back);
const clash = (a: Placement, p: Box, b: Placement, q: Box, gapX: number, gap: number) =>
  a.x - p.left < b.x + q.w + q.right + gapX && b.x - q.left < a.x + p.w + p.right + gapX && b.y < a.y + inFront(p, q, gap) && a.y < b.y + inFront(q, p, gap);

// Dependency rows on the floor of one level: a block sits below the blocks that feed it.
function flow(ctx: Ctx, zone: NodeId, ids: NodeId[], level = 0): { w: number; h: number; place: Placement[] } {
  for (const id of ids) ctx.lifts.set(id, Math.max(0, deckOf(ctx.decks, id) - deckOf(ctx.decks, zone) - level));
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
  const width = Math.max(ctx.width, ...ids.map(id => { const b = boxOf(ctx, id); return b.left + b.w + b.right; }));
  const place: Placement[] = [];
  const at = new Map<NodeId, Placement>();
  let h = 0, w = 0;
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
    for (const id of row) {
      const s = boxOf(ctx, id);
      const pref = want(id);
      const left = Math.max(s.left, Math.min(Number.isFinite(pref) ? pref : s.left, width - s.w - s.right));
      const gap = dockedFrom.has(id) ? G.DOCK : G.GAPY;
      // Below what feeds it, or right of a blueprint, whose outlet leaves there.
      const top = (col: number) => Math.max(0, ...[...sources.get(id)!].flatMap((q) => {
        const p = at.get(q);
        if (!p) return [];
        const out = shape(ctx, q).out;
        const sock = out?.exit === 'right' && col >= p.x + shape(ctx, q).w + G.GAPX ? shape(ctx, id).rows.filter((r) => feeds.some((f) => f.from === q && f.to === id && f.key === r.key)) : [];
        if (!sock.length) return [p.y + inFront(boxOf(ctx, q), s, gap)];
        const free = dockedFrom.get(id)?.from.node !== q;
        const exitY = (free ? out!.fitting?.at : undefined)?.y ?? out!.at.y;
        const inletY = Math.min(...sock.map(r => (free ? r.fitting?.at : undefined)?.y ?? r.at.y));
        return [p.y + exitY + 2 * G.STUB - inletY];
      }));
      // A tall zone does not reserve the entire row below it. Pack the
      // next block at the first free height downstream of its producers.
      const xs = new Set([s.left, left, ...place.map((p) => { const b = boxOf(ctx, p.id); return p.x + b.w + b.right + G.GAPX + s.left; })]);
      let x = left, y = Infinity;
      for (const col of xs) {
        if (col + s.w + s.right > width) continue;
        let cy = top(col);
        for (let hit: Placement | undefined; (hit = place.find((p) => clash(p, boxOf(ctx, p.id), { id, x: col, y: cy }, s, G.GAPX, gap))); ) cy = hit.y + inFront(boxOf(ctx, hit.id), s, gap);
        if (cy < y || (cy === y && Math.abs(col - left) < Math.abs(x - left))) { x = col; y = cy; }
      }
      const p = { id, x, y };
      place.push(p); at.set(id, p);
      w = Math.max(w, x + s.w + s.right); h = Math.max(h, y + s.h + s.lift);
    }
  }
  return { w, h, place };
}

// Keep enough bare floor for one new block and its carrier stubs. The bay
// can reuse an existing gap, extend a row, or go below the current work.
function workBay(ctx: Ctx, floor: Placement[], top: number, w: number, ry: number, south: number, feeder: Placement | undefined, rx: number,
  limitW = Infinity, limitY = Infinity) {
  const bayW = G.W, bayH = 132;
  const blocks = floor.map(p => {
    const b = boxOf(ctx, p.id);
    return { x: p.x - b.left, y: p.y, w: b.left + b.w + b.right, h: b.h + b.lift };
  });
  const out = feeder && shape(ctx, feeder.id).out;
  if (feeder && out?.exit === 'down' && feeder.x + (out.fitting?.at.x ?? out.at.x) === rx) {
    // Leave the straight run to the result free, even as the bottom wall moves.
    blocks.push({ x: rx, y: feeder.y + out.at.y, w: 0, h: Infinity });
  }
  const xs = [G.PAD, ...blocks.map(b => b.x + b.w + G.GAPX)];
  const ys = [top, ...blocks.flatMap(b => Number.isFinite(b.h) ? [Math.max(top, b.y + b.h + G.GAPY)] : [])];
  let best: { w: number; ry: number; bay: Rect; cost: number } | undefined;
  for (const x of xs) for (const y of ys) {
    if (blocks.some(b => x < b.x + b.w + G.GAPX && b.x < x + bayW + G.GAPX && y < b.y + b.h + G.GAPY && b.y < y + bayH + G.GAPY)) continue;
    const wide = Math.max(w, x + bayW + G.PAD), deep = Math.max(ry, y + bayH + south + G.STUB);
    if (wide > limitW || deep > limitY) continue;
    // A taller zone pushes its consumers south; a wider one may fit beside them.
    const cost = Math.max(wide / SCREEN.w, (deep + G.BW) / SCREEN.h) + (wide - w) / SCREEN.w + 2 * (deep - ry) / SCREEN.h;
    if (!best || cost < best.cost) best = { w: wide, ry: deep, bay: { x, y, w: bayW, h: bayH }, cost };
  }
  return best;
}

// A zone: its inputs along the top, the steps of floor between them, the
// floor's rows, and the result in the bottom wall.
function zoneShape(ctx: Ctx, z: Zone): Shape {
  const kids = ctx.children.get(z.id) ?? [];
  const zdeck = deckOf(ctx.decks, z.id);
  const rel = (id: NodeId) => Math.max(0, deckOf(ctx.decks, id) - zdeck);
  const prel = (p: string) => portDeck(ctx.decks, z.id, { kind: 'port', port: p }) - zdeck;
  // Where each child's value goes: another child, or one of the zone's own sockets.
  const uses = new Map<NodeId, { to: NodeId | 'self'; key: string }[]>(kids.map((k) => [k, []]));
  for (const w of ctx.machine.wires) {
    const a = childOf(ctx, z.id, w.from.node);
    if (a === undefined || (w.from.port.kind === 'port' && w.from.node === a)) continue;
    const self = w.to.node === z.id && w.to.port.kind !== 'gap';
    const b = self ? 'self' : childOf(ctx, z.id, w.to.node);
    if (b === undefined || b === a) continue;
    uses.get(a)?.push({ to: b, key: portKey(w.to.port) });
  }
  // The blocks that build the value of one of the zone's own sockets, on the
  // decks above its floor.
  const assigned = new Set<NodeId>();
  const grow = (key: string): NodeId[] => {
    const ids: NodeId[] = [];
    const feeds = (k: NodeId, t: NodeId | 'self', tk?: string) => uses.get(k)!.some((u) => u.to === t && (tk === undefined || u.key === tk));
    for (let frontier = kids.filter((k) => !assigned.has(k) && rel(k) > 0 && feeds(k, 'self', key)); frontier.length; ) {
      for (const k of frontier) { assigned.add(k); ids.push(k); }
      const now = frontier;
      frontier = kids.filter((k) => !assigned.has(k) && rel(k) > 0 && now.some((c) => feeds(k, c)));
    }
    return ids;
  };
  const typed = new Set(z.ports.filter((p) => typedPort(z, p.id)).map((p) => p.id));
  const stackIds = new Map<string, NodeId[]>();
  for (const p of z.ports) if (typed.has(p.id)) { const ids = grow(`type:${p.id}`); if (ids.length) stackIds.set(p.id, ids); }
  const typeIds = grow('resultType');
  const floorIds = kids.filter((k) => !assigned.has(k));

  // The inputs open onto the floor of their own deck, each deck's behind the
  // next lower one's. The highest step has no inputs of its own when it only
  // holds what types the inputs under it.
  const D = Math.max(0, ...z.ports.map((p) => prel(p.id)));
  const at = (d: number) => z.ports.filter((p) => prel(p.id) === d);
  const top = at(D).some((p) => stackIds.has(p.id)) ? D + 1 : D;
  const stacks = new Map([...stackIds].map(([p, ids]) => [p, flow(ctx, z.id, ids, prel(p) + 1)]));
  const stacked = (d: number) => at(d - 1).some((p) => stacks.has(p.id));
  const levels = Array.from({ length: top }, (_, i) => top - i).filter((d) => d === top || at(d).length || stacked(d));
  const back: number[] = [], edge: number[] = []; // a step's back, and the front edge of its top
  const wall = G.WALL + (z.kind === 'lambda' && z.ports.some(p => !typed.has(p.id)) ? PLATE : 0);
  back[top] = wall;
  levels.forEach((d, i) => {
    const need = Math.max(0, ...at(d - 1).map((p) => { const s = stacks.get(p.id); return s ? s.h + G.STUB + 8 : 0; }));
    edge[d] = back[d] + Math.max(G.STEP, need && need + (at(d).length ? G.STUB + G.RH : 4));
    const next = levels[i + 1] ?? 0;
    back[next] = edge[d] + rise(d - next);
  });
  const portWidth = (p: string) => {
    const t = ctx.elab.outlets.get(z.id)?.find(o => o.outlet.kind === 'port' && o.outlet.port === p)?.type;
    return plateWidth(t ? fmt(ctx.elab, t) : '…');
  };
  const ports: { p: Zone['ports'][number]; d: number; x: number; px: number; width: number }[] = [];
  const groupEnd: number[] = [];
  let previousPortX = -Infinity;
  for (let d = D; d >= 0; d--) {
    // The zone's own name is on the top wall.
    let x = G.PAD + (d === top ? z.kind === 'arm' ? Math.min(180, charW(shortCtor(z.ctor), 22) + 30) : z.kind === 'machine' ? 0 : 44 : 0);
    for (const p of at(d)) {
      const s = stacks.get(p.id);
      const width = portWidth(p.id);
      const left = Math.max(0, (s?.w ?? 0) - reachLeft(width) - reachRight(width));
      x = Math.max(x, previousPortX + G.OPEN - left - reachLeft(width));
      const px = x + left + reachLeft(width);
      previousPortX = px;
      ports.push({ p, d, x, px, width });
      x = px + reachRight(width) + G.GAPX / 2;
    }
    groupEnd[d] = x;
  }
  const ends: number[] = []; // how far right each step goes: no less than the one above it
  levels.forEach((d, i) => { ends[d] = Math.max(ends[levels[i - 1]] ?? 0, groupEnd[d] ?? 0, groupEnd[levels[i + 1] ?? 0] ?? 0); });

  const portsEnd = z.ports.length ? Math.max(...groupEnd.filter((v) => v !== undefined)) + G.PAD : 0;
  const wallFoot = wall + rise(top); // where the floor meets the top wall, right of the steps
  const rows: Plug[] = [], right: Plug[] = [];
  const kidsAt: Placement[] = [];
  const proof = floorIds.length === 1 ? ctx.nodes.get(floorIds[0]) : undefined;
  const emptyBlueprint = proof?.kind === 'lambda' && proof.blueprint && !proof.locked && !ctx.children.get(proof.id)?.length;
  const newWorkshop = z.kind === 'machine' && ctx.presentation.flowWidth === undefined && emptyBlueprint;
  let workshopOrigin: { x: number; y: number } | undefined;

  // Use the exposed end of deck 1 for a compact fixed result-type stack.
  // Leave the upper steps and their ports alone, and keep a lane past the cliff.
  let onTerrace = false;
  let f: ReturnType<typeof flow> | undefined;
  if (levels.includes(1) && typeIds.length && typeIds.every(id => rel(id) === 1 && ctx.nodes.get(id)?.locked)) {
    const t = flow(ctx, z.id, typeIds, 1);
    const x = portsEnd, end = x + t.w + G.STUB;
    const frontGutter = 2 * G.STUB;
    const y = Math.max(wall + rise(top - 1) + G.GAPY, Math.min(back[1] + G.GAPY, edge[1] - t.h - frontGutter));
    const front = y + t.h + frontGutter;
    const landed = t.place.every(q => {
      const a = anchorOf(ctx, q.id, z.id);
      return a?.support === 1 && a.x === x + q.x && a.y === y + q.y;
    });
    // Put the workshop beside a short, narrow statement bank rather than below it.
    if (newWorkshop && end <= 2 * G.W + 3 * G.PAD && t.place.length === 1) {
      ctx.workshop = proof!.id;
      workshopOrigin = { x: end + 2 * G.PAD + G.STUB, y: wallFoot + 2 * G.PAD };
    }
    f = flow(ctx, z.id, floorIds);
    // Don't deepen the terrace on an empty floor unless its locked stack is already there.
    if (workshopOrigin || landed || ((front <= edge[1] || floorIds.length > 0) && end + G.GAPX <= Math.max(ctx.width + 2 * G.PAD, portsEnd, f.w + 2 * G.PAD))) {
      edge[1] = Math.max(edge[1], front);
      back[0] = edge[1] + RISE;
      ends[1] = end;
      for (const q of t.place) kidsAt.push({ id: q.id, x: x + q.x, y: y + q.y });
      onTerrace = true;
    }
  }
  for (const { p, d, x, px, width } of ports) {
    const py = back[d];
    const valueFitting = frontPort(px, py, width);
    const plug: Plug = { key: `port:${p.id}`, outlet: { kind: 'port', port: p.id }, port: p.id, label: p.name, at: { x: px, y: py }, enter: 'down', outAt: valueFitting.at, valueFitting };
    // A λ used in place takes its argument through a gap in the top wall.
    if (z.kind === 'lambda' && !typed.has(p.id)) Object.assign(plug, { key: `gap:${p.id}`, socket: { kind: 'gap', port: p.id }, at: { x: px, y: 0 }, fitting: hood(px, LIP, width) });
    rows.push(plug);
    if (typed.has(p.id)) {
      const mouth = socketTop(valueFitting);
      right.push({ key: `type:${p.id}`, socket: { kind: 'type', port: p.id }, port: p.id, label: `${p.name} type`, at: { x: mouth.x, y: py - RISE }, mouth, enter: 'down' });
    }
    const s = stacks.get(p.id);
    if (s) for (const q of s.place) kidsAt.push({ id: q.id, x: x + q.x, y: py - RISE - G.STUB - 8 - s.h + q.y });
  }
  const floorTop = back[0] + (z.ports.length ? G.GAPY : G.GAPY * 0.75);
  f ??= flow(ctx, z.id, floorIds);
  const floor: Placement[] = f.place.map((p) => ({ id: p.id, x: (workshopOrigin?.x ?? G.PAD) + p.x, y: (workshopOrigin?.y ?? floorTop) + p.y }));
  const right0 = () => Math.max(G.PAD, ...floor.map((p) => { const b = boxOf(ctx, p.id); return p.x + b.w + b.right; }));
  const bottom0 = () => Math.max(floorTop, ...floor.map((p) => { const b = boxOf(ctx, p.id); return p.y + b.h + b.lift; }));

  // Keep the result hood below its producer, including a lateral outlet.
  const feeder = floor.find((p) => uses.get(p.id)?.some((u) => u.to === 'self' && u.key === 'result'));
  const fs = feeder && shape(ctx, feeder.id);
  const RTAG = plateWidth(socketType(ctx, z, { kind: 'result' }));
  const resultX = () => Math.max(G.PAD + reachLeft(RTAG), feeder && fs?.out ? feeder.x + (fs.out.fitting?.at.x ?? fs.out.at.x) : (right0() + G.PAD) / 2);
  const size = ctx.presentation.anchors[z.id];
  let rx = resultX();

  // What builds the result's type stands beside or below the proof, or
  // between the steps and the right wall, where it enlarges the room least.
  if (typeIds.length && !onTerrace) {
    const t = flow(ctx, z.id, typeIds);
    const R = right0(), B = bottom0(), xs = [G.PAD, R + G.GAPX, portsEnd, ...floor.map((p) => p.x + boxOf(ctx, p.id).w + G.GAPX)], ys = [floorTop, wallFoot + G.STUB, B + G.GAPY, ...floor.map((p) => { const b = boxOf(ctx, p.id); return p.y + b.h + b.lift + G.GAPY; })];
    const free = (x: number, y: number) => y >= (x < portsEnd ? floorTop : wallFoot + G.STUB)
      && t.place.every((q) => floor.every((p) => !clash({ id: q.id, x: x + q.x, y: y + q.y }, boxOf(ctx, q.id), p, boxOf(ctx, p.id), G.GAPX, G.GAPY)));
    // A starter blueprint and its statement should share the width of a laptop board.
    const frame = newWorkshop ? { w: 1050, h: 684 } : SCREEN;
    const score = (x: number, y: number, down: number) => Math.max(Math.max(R, portsEnd, x + t.w) / frame.w, Math.max(B + down, y + t.h) / frame.h);
    // Put the type above the proof when a wide proof leaves no side gutter.
    // Only the part right of the terraces is available before the floor.
    const x = Math.max(G.PAD, portsEnd), y = wallFoot + G.STUB;
    const above = { x, y, down: Math.max(0, y + t.h + G.GAPY - floorTop) };
    const choices = xs.flatMap((x) => ys.filter((y) => free(x, y)).map((y) => ({ x, y, down: 0 })));
    choices.push(above);
    const best = choices.reduce((a, b) => score(b.x, b.y, b.down) < score(a.x, a.y, a.down) ? b : a);
    for (const p of floor) p.y += best.down;
    for (const q of t.place) floor.push({ id: q.id, x: best.x + q.x, y: best.y + q.y });
  }

  // Automatic flow proposes positions for new parts. Established parts
  // instead start at their saved place, regardless of dependency rows.
  const placements = [...kidsAt, ...floor];
  const positions = new Map(placements.map(p => [p.id, p]));
  const incoming = new Map(ctx.machine.wires.filter(w => ctx.presentation.docks[w.id] === true && positions.has(w.from.node) && positions.has(w.to.node)).map(w => [w.to.node, w]));
  for (const p of placements) {
    const a = anchorOf(ctx, p.id, z.id);
    if (a && !ctx.dragging.has(p.id)) {
      p.x = a.x; p.y = a.y;
      ctx.lifts.set(p.id, Math.max(0, rel(p.id) - a.support));
      continue;
    }
    const pin = ctx.presentation.pins[p.id];
    if (!pin) continue;
    const r = rel(p.id);
    p.x = Math.max(G.SW, pin.x); p.y = pin.y - rise(r);
    const b = boxOf(ctx, p.id);
    const under = levels.find(d => p.x < ends[d] && p.y + b.back - b.lift + rise(r - d) < edge[d]) ?? 0;
    if (under > r && !ctx.dragging.has(p.id)) p.y = (back[r] ?? back[0] - rise(r)) + G.STUB;
    p.y = Math.max(p.y, G.WALL);
    ctx.lifts.set(p.id, r - Math.min(under, r));
  }
  const settled = new Set<NodeId>();
  const resolve = (p: Placement) => {
    if (settled.has(p.id)) return;
    settled.add(p.id);
    const wire = incoming.get(p.id);
    if (!wire) return;
    const up = positions.get(wire.from.node)!;
    resolve(up);
    const out = shape(ctx, up.id).out, row = shape(ctx, p.id).rows.find(r => r.key === portKey(wire.to.port));
    if (out && row) {
      const x = up.x + out.at.x - row.at.x + (row.enter === 'right' ? G.DOCK : 0);
      const y = up.y + out.at.y - row.at.y + (row.enter === 'down' ? G.DOCK : 0);
      if (Math.abs(x - p.x) > 1e-6) p.x = x;
      if (Math.abs(y - p.y) > 1e-6) p.y = y;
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
  const groups = [...columns.values()];
  // When the dragged source snaps to an established receiver, align to
  // that receiver, not to the pre-elaboration preview of the source.
  for (const group of groups) if (group.some(p => ctx.dragging.has(p.id))) {
    const fixed = group.find(p => !ctx.dragging.has(p.id) && ctx.dragging.has(incoming.get(p.id)?.from.node ?? ''));
    const a = fixed && anchorOf(ctx, fixed.id, z.id);
    if (fixed && a) {
      const dx = a.x - fixed.x, dy = a.y - fixed.y;
      for (const p of group) { p.x += dx; p.y += dy; }
    }
  }
  const wallFittings = rows.flatMap(rowRects);
  if (ctx.previous) {
    settleGroups(ctx, z.id, groups, p => [...wallFittings, ...levels.filter(d => d > rel(p.id)).map(d => ({
      x: G.SW, y: wall, w: ends[d] - G.SW, h: edge[d] + rise(d) - wall,
    }))], G.SW, wall);
  } else if (ctx.presentation.flowWidth === undefined) {
    const occupied: Placement[] = [];
    const manual = (group: Placement[]) => group.length > 1 || group.some(p => ctx.presentation.pins[p.id]);
    for (const group of groups.filter(manual)) {
      // Legacy pins and seams were resolved before reserving automatic parts.
      const dx = Math.max(0, G.SW + 6 - Math.min(...group.map(p => p.x - boxOf(ctx, p.id).left)));
      const dy = Math.max(0, G.WALL - Math.min(...group.map(p => p.y)));
      for (const p of group) { p.x += dx; p.y += dy; occupied.push(p); }
    }
    if (occupied.length) for (const [p] of groups.filter(g => !manual(g))) {
      const b = boxOf(ctx, p.id);
      for (const q of [...occupied].sort((a, c) => a.y - c.y)) {
        const c = boxOf(ctx, q.id);
        if (clash(q, c, p, b, 0, 0)) p.y = q.y + inFront(c, b, G.GAPY);
      }
      occupied.push(p);
    }
  }
  rx = size?.resultX ?? resultX();
  const all = placements;
  const maxX = Math.max(0, ...all.map((p) => { const b = boxOf(ctx, p.id); return p.x + b.w + b.right; }));
  const maxY = Math.max(floorTop, ...all.map((p) => { const b = boxOf(ctx, p.id); return p.y + b.h + b.lift; }));
  const terminal = z.kind === 'lambda' || z.kind === 'pi';
  let ry = maxY + (terminal ? PLATE + LANDING : G.GAPY);
  // The floor leaves room to build on: a machine at least two blocks wide.
  let w = Math.max(z.kind === 'machine' ? 2 * G.W + 3 * G.PAD : 300, portsEnd, onTerrace ? ends[1] + G.GAPX : 0, maxX + G.PAD, rx + Math.max(reachRight(RTAG), terminal ? 76 : 0) + G.PAD);
  ry = Math.max(ry, floorTop + (z.kind === 'machine' ? 260 : 120));
  const missing = (id: NodeId, local: (s: Socket) => boolean) =>
    ctx.elab.sockets.get(id)?.some(s => s.missing && !s.wire && !s.capped && local(s.socket));
  const needsBay = z.kind !== 'machine' && !z.locked && (missing(z.id, s => s.kind !== 'gap') || kids.some(id =>
    missing(id, s => isZone(ctx.nodes.get(id)!) ? s.kind === 'gap' : true)));
  // Reserve a bay when laying out a room, but don't enlarge a settled room
  // just to replace bare floor the player has put to use.
  const requested = ctx.presentation.sizes[z.id];
  const limitW = size ? Math.max(w, size.minW ?? 0, requested?.w ?? 0) : Infinity;
  const limitY = size ? Math.max(ry, Math.max(size.minH ?? 0, requested?.h ?? 0) - G.BW) : Infinity;
  const work = needsBay ? workBay(ctx, floor, floorTop, w, ry, terminal ? PLATE + LANDING : G.GAPY, feeder, rx, limitW, limitY) : undefined;
  if (work) {
    ctx.widenedBay ||= work.w > w;
    ({ w, ry } = work);
  }
  const minSize = { w, h: ry + G.BW };
  if (ctx.workshop === z.id) {
    // Two Builds with left-side function fittings, plus a carrier lane between them.
    const fitting = reachLeft(BUILD_PLATE_MAX) + reachRight(BUILD_PLATE_MAX);
    w = Math.max(w, 2 * (G.W + fitting + G.PAD) + G.GAPX);
    ry = Math.max(ry, floorTop + 220);
  }
  if (!size && !requested && needsBay && !kids.length && z.kind === 'lambda' && z.blueprint && z.ports.length > 1) {
    // Leave room between the parameter outlets and a new Build for pipes
    // to change order before reaching its argument mouths.
    ry = Math.max(ry, floorTop + 132 + 3 * G.GAPY + PLATE + LANDING);
  }
  w = Math.max(w, size?.minW ?? 0, requested?.w ?? 0);
  ry = Math.max(ry, Math.max(size?.minH ?? 0, requested?.h ?? 0) - G.BW);
  const h = ry + G.BW;
  const result = hood(rx, ry + (terminal ? 0 : LIP), RTAG);
  if (z.kind === 'machine') {
    const mouth = socketTop(result);
    right.push({ key: 'resultType', socket: { kind: 'resultType' }, label: 'result type', at: { x: mouth.x, y: ry }, mouth, enter: 'down' });
  }
  right.push({ key: 'result', socket: { kind: 'result' }, label: 'result', at: { x: rx, y: ry }, enter: 'down', fitting: result });
  const terraces: Shape['terraces'] = [];
  for (const d of [...levels].reverse()) {
    const y = wall + rise(top - d);
    terraces.push({ level: d, r: { x: G.SW, y, w: ends[d] - G.SW, h: edge[d] - y }, down: d - (levels[levels.indexOf(d) + 1] ?? 0) });
  }
  return {
    w, h, minSize, rows, right, kids: all, terraces, top: 0, front: 0, solids: [{ x: 0, y: 0, w, h, level: 0 }], wallFoot,
    ...(work ? { workBay: work.bay } : {}),
    ...(z.kind === 'lambda' || z.kind === 'pi' ? { out: outletAt(ctx, z, w, h, rx, G.BW - PLATE) } : {}),
    interior: { x: G.SW, y: G.WALL, w: w - 2 * G.SW, h: h - G.WALL - G.BW },
  };
}

function rowFor(ctx: Ctx, n: Node, p: Plug, ox: number, oy: number, deck: number): Row {
  const shift = (q: Pt) => ({ x: q.x + ox, y: q.y + oy });
  const base = {
    key: p.key, label: p.label, at: shift(p.at), enter: p.enter,
    ...(p.outlet ? { outlet: p.outlet } : {}), ...(p.outAt ? { outAt: shift(p.outAt) } : {}),
    ...(p.text ? { text: { ...p.text, x: p.text.x + ox, y: p.text.y + oy } } : {}),
    ...(p.fitting ? { fitting: shiftFitting(p.fitting, ox, oy) } : {}),
    ...(p.valueFitting ? { valueFitting: shiftFitting(p.valueFitting, ox, oy) } : {}),
    ...(p.mouth ? { mouth: shift(p.mouth) } : {}), deck,
  };
  if (!p.socket) return { ...base, wired: false, capped: false, wireable: false, missing: false };
  const socket = p.socket;
  const info = infoOf(ctx, n.id, socket);
  const wire = ctx.machine.wires.find((w) => w.to.node === n.id && samePort(w.to.port, socket));
  const err = ctx.errorAt.get(`socket:${n.id}/${portKey(socket)}`) ?? (wire ? ctx.errorAt.get(`wire:${wire.id}`) : undefined);
  const capped = isAbstracted(n, socket);
  return {
    ...base, socket, label: capped ? (abstractedName(n, socket) ?? p.label) : p.label,
    ...(info?.expected || wire ? { type: socketType(ctx, n, socket) } : {}),
    wired: !!wire, capped,
    wireable: !capped && !wire?.locked && (!n.locked || (n.kind === 'machine' && socket.kind === 'result'))
      && !(socket.kind === 'type' && info?.filled && !wire),
    missing: !!info?.missing && !wire,
    ...(info?.filled ? { filled: fmt(ctx.elab, info.filled) } : {}),
    ...(err ? { error: err } : {}),
  };
}

function position(ctx: Ctx, id: NodeId, x: number, y: number, depth: number) {
  const n = ctx.nodes.get(id)!;
  const s = shape(ctx, id);
  const deck = deckOf(ctx.decks, id);
  const view: NodeView = {
    id, node: n, x, y, w: s.w, h: s.h, depth, deck, title: title(n), isZone: isZone(n) || n.kind === 'match',
    kind: n.kind, rows: [], right: [], terraces: s.terraces.map((t) => ({ ...t.r, x: t.r.x + x, y: t.r.y + y, deck: deck + t.level, down: t.down })),
    lift: ctx.lifts.get(id) ?? 0, top: s.top, front: s.front, solids: s.solids.map((q) => ({ ...q, x: q.x + x, y: q.y + y })),
    ...(s.plate ? { plate: { ...s.plate, x: s.plate.x + x, y: s.plate.y + y } } : {}), wallFoot: y + (s.wallFoot ?? 0),
    blueprint: 'blueprint' in n && !!n.blueprint, locked: 'locked' in n && !!n.locked, unused: ctx.elab.unused.includes(id),
    ...(s.interior ? { interior: { ...s.interior, x: s.interior.x + x, y: s.interior.y + y } } : {}),
    ...(s.workBay ? { workBay: { ...s.workBay, x: s.workBay.x + x, y: s.workBay.y + y } } : {}),
    ...(s.minSize ? { minSize: s.minSize } : {}),
    ...(ctx.errorAt.get(`node:${id}`) ? { error: ctx.errorAt.get(`node:${id}`) } : {}),
  };
  if (n.kind === 'const') {
    try { if (ctx.core.declaration(n.name).kind === 'constructor') view.kind = 'ctor'; } catch { /* unknown */ }
  }
  ctx.views.set(id, view);
  const plugDeck = (p: Plug) => portDeck(ctx.decks, id, p.socket ?? p.outlet ?? { kind: 'out' });
  for (const p of s.rows) {
    const row = rowFor(ctx, n, { ...p, fitting: inletFitting(ctx, id, p) }, x, y, plugDeck(p));
    if (p.outlet?.kind === 'port') {
      const info = ctx.elab.outlets.get(id)?.find((o) => o.outlet.kind === 'port' && o.outlet.port === p.port);
      Object.assign(row, { label: p.label, outlet: p.outlet, deck: portDeck(ctx.decks, id, p.outlet), ...(info?.type ? { type: fmt(ctx.elab, info.type) } : {}) });
    }
    view.rows.push(row);
  }
  for (const p of s.right) view.right.push(rowFor(ctx, n, p, x, y, plugDeck(p)));
  if (s.out) {
    const outType = ctx.elab.outlets.get(id)?.find((o) => o.outlet.kind === 'out')?.type;
    const fitting = outletFitting(ctx, id, s.out);
    view.out = { at: { x: x + s.out.at.x, y: y + s.out.at.y }, exit: s.out.exit, outlet: { kind: 'out' }, deck,
      ...(fitting ? { fitting: shiftFitting(fitting, x, y) } : {}), ...(outType ? { type: fmt(ctx.elab, outType) } : {}) };
  }
  for (const k of s.kids) position(ctx, k.id, x + k.x, y + k.y, depth + 1);
}

const WIDTHS = [4 * G.W + G.GAPX, 1050, 1200, 1350, 1450, 1550, 1650, 1750, 1850, 1950, 2050];
const SCREEN = { w: 2095, h: 2409 }; // room size at legible desktop Fit, after margins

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

interface SettleOptions {
  previous?: Scene;
  dragging?: ReadonlySet<NodeId>;
  resizing?: boolean;
  localZone?: NodeId;
}

export function buildScene(machine: Machine, elab: BoardAnalysis, core: Core, problems: readonly ElabError[], presentation = blankPresentation(), decks = assignDecks(machine, elab, presentation.decks),
  { previous, dragging = new Set(), resizing = false, localZone }: SettleOptions = {}): Scene {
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
  const root = rootOf(machine);
  const at = (width: number): Ctx => ({ machine, presentation, elab, core, nodes, children, shapes: new Map(), views: new Map(), errorAt, decks, lifts: new Map(), width, widenedBay: false, previous, dragging, resizing, localZone, refusedDrop: false });
  // A board too large to read whole takes the row width it shows largest with.
  let ctx = at(presentation.flowWidth ?? WIDTHS[0]);
  if (root) {
    const size = (c: Ctx) => shape(c, root.id);
    const cost = (s: Shape) => Math.max(s.w / SCREEN.w, s.h / SCREEN.h);
    let best = size(ctx);
    // A wider nested bay can force a wrap even in an otherwise small room.
    const widths = presentation.flowWidth !== undefined ? [] : cost(best) > 1 ? WIDTHS.slice(1) : ctx.widenedBay ? WIDTHS.slice(1, 4) : [];
    for (const width of widths) {
      const candidate = at(width), s = size(candidate);
      if (cost(s) < cost(best) || (ctx.widenedBay && s.w <= best.w && s.h < best.h)) { ctx = candidate; best = s; }
    }
    position(ctx, root.id, 24, 24, 0);
  }
  const views = [...ctx.views.values()].sort((a, b) => a.depth - b.depth);
  const wires: WireView[] = [];
  for (const w of machine.wires) {
    const from = ctx.views.get(w.from.node), to = ctx.views.get(w.to.node);
    if (!from || !to) continue;
    const fromRow = w.from.port.kind === 'port' ? from.rows.find((r) => r.outlet && samePort(r.outlet, w.from.port)) : undefined;
    const docked = presentation.docks[w.id] === true;
    const a = outletPoint(from, portKey(w.from.port));
    const sk = portKey(w.to.port);
    const toRow = [...to.rows, ...to.right].find((r) => r.key === sk);
    if (!a || !toRow || toRow.capped) continue;
    const b = inletPoint(toRow);
    const deck = w.from.port.kind === 'out' ? from.deck : (fromRow?.deck ?? from.deck);
    const err = errorAt.get(`wire:${w.id}`);
    const type = ctx.elab.outlets.get(w.from.node)?.find((o) => samePort(o.outlet, w.from.port))?.type;
    wires.push({ wire: w, docked, from: a, to: b, path: [a, b], deck, drop: Math.max(0, deck - toRow.deck), ...(err ? { error: err } : {}), ...(type ? { type: fmt(elab, type) } : {}), carries: carries(elab, core, w.to.port, type), locked: !!w.locked });
  }
  const scene: Scene = { nodes: views, byId: ctx.views, wires, w: 0, h: 0, decks: ctx.decks, errors: loose, flowWidth: ctx.width, refusedDrop: ctx.refusedDrop };
  routeWires(scene, nodes);
  scene.w = Math.max(0, ...views.map((v) => v.x + v.w)) + 24;
  scene.h = Math.max(0, ...views.map((v) => v.y + v.h)) + 24;
  return scene;
}

export type { Port };
