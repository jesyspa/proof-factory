// Layout: turns a machine and its elaboration into a scene, a list of boxes
// with rows, plugs and wires at fixed places. Positions come from the graph
// alone (dependency columns inside each zone), never from the decks, so the
// footprint stays fixed when decks change.
import { blockLabel } from '../../core/notation.mjs';
import type { Core } from '../../core/checker.mjs';
import type { Term } from '../../core/terms.mjs';
import type { Elaboration, SocketInfo } from '../elaborate.ts';
import { fixedSockets, isAbstracted, isZone, abstractedName, parentZone, portKey, rootOf, samePort, typedPort } from '../graph.ts';
import type { Machine, Node, NodeId, Outlet, Port, Socket, Wire, Zone } from '../graph.ts';
import { show } from '../show.ts';
import { assignDecks, deckOf, portDeckKey } from './decks.ts';
import type { Decks } from './decks.ts';

export const G = { RH: 34, HH: 44, W: 220, LW: 168, PAD: 22, GAPX: 64, GAPY: 24, RIGHT: 120, ARM_GAP: 22 } as const;

export interface Pt { x: number; y: number }
export interface Row {
  key: string;
  label: string; // the input's name
  type?: string; // the type the socket expects, with what is wired already substituted
  socket?: Socket;
  outlet?: Outlet;
  at: Pt; // the plug of the socket or, with no socket, of the outlet
  outAt?: Pt; // a port row's outlet, on the divider
  wired: boolean;
  capped: boolean; // abstracted by a blueprint
  missing: boolean;
  filled?: string;
  error?: string;
  deck: number;
}
export interface NodeView {
  id: NodeId;
  node: Node;
  x: number; y: number; w: number; h: number;
  depth: number;
  deck: number;
  title: string;
  kind: string; // the drawing style: const, ctor, sort, build, self, match, arrow, lambda, pi, machine, arm
  isZone: boolean;
  rows: Row[]; // the left column: sockets, or ports of a zone
  right: Row[]; // sockets on the inner right edge: a zone's result and result type
  out?: { at: Pt; outlet: Outlet; type?: string; deck: number };
  interior?: { x: number; y: number; w: number; h: number };
  blueprint: boolean;
  locked: boolean;
  unused: boolean;
  error?: string;
}
export interface WireView {
  wire: Wire;
  from: Pt; to: Pt;
  deck: number;
  error?: string;
  type?: string;
  locked: boolean;
}
export interface Scene {
  nodes: NodeView[]; // outermost first, so inner zones draw over their parents
  byId: Map<NodeId, NodeView>;
  wires: WireView[];
  w: number; h: number;
  decks: Decks;
  errors: string[]; // errors that sit on no block or wire
}

// The ports of a zone whose type is a socket, wired on the right edge.
const typedPorts = (z: Zone) => z.ports.filter((p) => z.kind === 'machine' || z.kind === 'pi' || (z.kind === 'lambda' && typedPort(z, p.id)));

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

interface Ctx {
  machine: Machine;
  elab: Elaboration;
  core: Core;
  nodes: Map<NodeId, Node>;
  children: Map<NodeId | undefined, NodeId[]>;
  size: Map<NodeId, { w: number; h: number }>;
  views: Map<NodeId, NodeView>;
  errorAt: Map<string, string>;
  decks: Decks;
}

const fmt = (elab: Elaboration, t: Term) => show(elab.metas.instantiate(t), elab.metas.isUnsolved).replace(/\?/g, '…');

function infoOf(ctx: Ctx, id: NodeId, socket: Socket): SocketInfo | undefined {
  return ctx.elab.sockets.get(id)?.find((s) => samePort(s.socket, socket));
}

// The socket list a block shows: always its fixed sockets, and the argument
// sockets elaboration found or the constant's type promises.
function socketsOf(ctx: Ctx, n: Node): { socket: Socket; label: string }[] {
  const out: { socket: Socket; label: string }[] = [];
  const names: Record<string, string> = { fn: 'function', domain: 'from', codomain: 'to', scrutinee: 'value', motive: 'motive', result: 'result', resultType: 'type' };
  const has = (s: Socket) => out.some((o) => samePort(o.socket, s));
  const wired = (s: Socket) => ctx.machine.wires.some((w) => w.to.node === n.id && samePort(w.to.port, s));
  const add = (socket: Socket, label: string) => { if (!has(socket)) out.push({ socket, label }); };
  if (n.kind === 'const') {
    let t: Term | undefined;
    try { t = ctx.core.declaration(n.name).type; } catch { /* unknown constant */ }
    for (let i = 0; t && t.tag === 'pi'; i++, t = t.body) add({ kind: 'arg', index: i }, t.v.hint === 'unused' || !t.v.hint ? '' : t.v.hint);
  } else if (n.kind === 'self') {
    const root = rootOf(ctx.machine);
    root?.ports.forEach((p, i) => add({ kind: 'arg', index: i }, p.name));
  } else if (n.kind === 'build') {
    add({ kind: 'fn' }, names.fn);
  } else if (n.kind === 'match') {
    add({ kind: 'scrutinee' }, names.scrutinee);
  } else if (!isZone(n)) {
    for (const s of fixedSockets(n)) add(s, names[s.kind] ?? s.kind);
  }
  for (const info of ctx.elab.sockets.get(n.id) ?? []) {
    if (isZone(n)) break;
    if (info.socket.kind === 'arg' || info.socket.kind === 'index') add(info.socket, info.socket.kind === 'index' ? `index ${info.socket.index + 1}` : (n.kind === 'build' ? `${info.socket.index + 1}` : ''));
  }
  for (const w of ctx.machine.wires) if (w.to.node === n.id && !isZone(n)) add(w.to.port, names[w.to.port.kind] ?? '');
  if (n.kind === 'match') add({ kind: 'motive' }, names.motive);
  void wired;
  return out.sort((a, b) => rank(a.socket) - rank(b.socket) || ('index' in a.socket && 'index' in b.socket ? a.socket.index - b.socket.index : 0));
}
const rank = (s: Socket) => ({ fn: 0, scrutinee: 0, domain: 0, codomain: 1, arg: 2, index: 2, motive: 3 } as Record<string, number>)[s.kind] ?? 4;

function rowFor(ctx: Ctx, n: Node, socket: Socket, label: string, at: Pt, deck: number): Row {
  const info = infoOf(ctx, n.id, socket);
  const wire = ctx.machine.wires.find((w) => w.to.node === n.id && samePort(w.to.port, socket));
  const err = ctx.errorAt.get(`socket:${n.id}/${portKey(socket)}`) ?? (wire ? ctx.errorAt.get(`wire:${wire.id}`) : undefined);
  const capped = isAbstracted(n, socket);
  return {
    key: portKey(socket), label: capped ? (abstractedName(n, socket) ?? label) : label,
    ...(info?.expected ? { type: fmt(ctx.elab, info.expected) } : {}),
    socket, at, wired: !!wire, capped, missing: !!info?.missing && !wire,
    ...(info?.filled ? { filled: fmt(ctx.elab, info.filled) } : {}),
    ...(err ? { error: err } : {}), deck,
  };
}

// Sizes, bottom up. A block is as wide as the standard block; a zone as wide
// as its columns need.
function measure(ctx: Ctx, id: NodeId): { w: number; h: number } {
  const memo = ctx.size.get(id);
  if (memo) return memo;
  const n = ctx.nodes.get(id)!;
  let size: { w: number; h: number };
  if (isZone(n) || n.kind === 'match') {
    const kids = ctx.children.get(id) ?? [];
    const sub = columns(ctx, id, kids);
    const rowsLeft = n.kind === 'match' ? socketsOf(ctx, n).length : (n as Zone).ports.length;
    const rowsRight = n.kind === 'match' ? 0 : typedPorts(n as Zone).length + (n.kind === 'machine' ? 2 : 1);
    const innerW = Math.max(160, sub.w);
    const innerH = Math.max(rowsLeft * G.RH, rowsRight * G.RH, sub.h, 70);
    size = { w: G.LW + G.PAD + innerW + (n.kind === 'match' ? 40 : G.RIGHT), h: G.HH + G.PAD + innerH + G.PAD };
    if (n.kind === 'match') size.w = Math.max(size.w, G.W);
  } else {
    const rows = socketsOf(ctx, n).length;
    size = { w: G.W, h: G.HH + rows * G.RH + (rows ? 8 : 0) };
    if (n.kind === 'sort') size = { w: 130, h: G.HH };
    if (n.kind === 'const' && !rows) size = { w: Math.max(130, Math.min(G.W, charW(title(n), 17) + 60)), h: G.HH };
  }
  ctx.size.set(id, size);
  return size;
}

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

interface Placement { id: NodeId; x: number; y: number }
// Dependency columns: a block sits right of the blocks that feed it.
function columns(ctx: Ctx, zone: NodeId, kids: NodeId[]): { w: number; h: number; place: Placement[] } {
  if (ctx.nodes.get(zone)?.kind === 'match') {
    // Arms stack, one under the other.
    let y = 0, w = 0;
    const place = kids.map((id) => {
      const s = measure(ctx, id);
      const p = { id, x: 0, y };
      y += s.h + G.ARM_GAP;
      w = Math.max(w, s.w);
      return p;
    });
    return { w, h: Math.max(0, y - G.ARM_GAP), place };
  }
  const index = new Map(kids.map((k, i) => [k, i]));
  const sources = new Map<NodeId, Set<NodeId>>(kids.map((k) => [k, new Set()]));
  for (const w of ctx.machine.wires) {
    const a = childOf(ctx, zone, w.from.node), b = childOf(ctx, zone, w.to.node);
    if (a === undefined || b === undefined || a === b) continue;
    if (index.has(a) && index.has(b)) sources.get(b)!.add(a);
  }
  const layer = new Map<NodeId, number>();
  for (let round = 0; round <= kids.length; round++) {
    let changed = false;
    for (const k of kids) {
      const want = Math.max(0, ...[...sources.get(k)!].map((s) => (layer.get(s) ?? 0) + 1));
      if (want !== (layer.get(k) ?? 0) && round < kids.length) { layer.set(k, want); changed = true; }
      else if (!layer.has(k)) layer.set(k, want);
    }
    if (!changed) break;
  }
  const count = Math.max(0, ...layer.values()) + 1;
  const byLayer: NodeId[][] = Array.from({ length: kids.length ? count : 0 }, () => []);
  const centre = new Map<NodeId, number>();
  const colH = (c: NodeId[]) => c.reduce((a, id) => a + measure(ctx, id).h, 0) + Math.max(0, c.length - 1) * G.GAPY;
  for (const k of kids) byLayer[layer.get(k)!].push(k);
  // A wiring cycle (a wire out of an arm into a block that feeds the arm)
  // leaves layers empty; they take no room.
  const cols = byLayer.filter((c) => c.length);
  // Order each column by where its sources sit, to keep wires short.
  let x = 0, maxH = 0;
  const place: Placement[] = [];
  // Blocks docked to the one before them sit close: the wire is a short tunnel.
  const dockedTo = new Set<NodeId>();
  for (const w of ctx.machine.wires) {
    const b = w.docked ? childOf(ctx, zone, w.to.node) : undefined;
    if (b !== undefined) dockedTo.add(b);
  }
  const tight = cols.map((c) => c.length > 0 && c.every((id) => dockedTo.has(id)));
  for (const [ci, c] of cols.entries()) {
    c.sort((a, b) => {
      const mean = (id: NodeId) => { const s = [...sources.get(id)!].map((q) => centre.get(q)).filter((v): v is number => v !== undefined); return s.length ? s.reduce((p, q) => p + q, 0) / s.length : Infinity; };
      return mean(a) - mean(b) || index.get(a)! - index.get(b)!;
    });
    let y = 0;
    const w = Math.max(...c.map((id) => measure(ctx, id).w));
    for (const id of c) {
      place.push({ id, x, y });
      centre.set(id, y + measure(ctx, id).h / 2);
      y += measure(ctx, id).h + G.GAPY;
    }
    maxH = Math.max(maxH, colH(c));
    x += w + (tight[ci + 1] ? 20 : G.GAPX);
  }
  return { w: Math.max(0, x - (tight[cols.length] ? 20 : G.GAPX)), h: maxH, place };
}

function position(ctx: Ctx, id: NodeId, x: number, y: number, depth: number) {
  const n = ctx.nodes.get(id)!;
  const size = measure(ctx, id);
  const deck = deckOf(ctx.decks, id);
  const rows: Row[] = [], right: Row[] = [];
  const view: NodeView = {
    id, node: n, x, y, w: size.w, h: size.h, depth, deck, title: title(n), isZone: isZone(n) || n.kind === 'match',
    kind: n.kind, rows, right, blueprint: 'blueprint' in n && !!n.blueprint,
    locked: 'locked' in n && !!n.locked, unused: ctx.elab.unused.includes(id),
    ...(ctx.errorAt.get(`node:${id}`) ? { error: ctx.errorAt.get(`node:${id}`) } : {}),
  };
  if (n.kind === 'const') {
    try { if (ctx.core.declaration(n.name).kind === 'constructor') view.kind = 'ctor'; } catch { /* unknown */ }
  }
  ctx.views.set(id, view);
  const outType = ctx.elab.outlets.get(id)?.find((o) => o.outlet.kind === 'out')?.type;
  if (n.kind !== 'machine' && n.kind !== 'arm') {
    view.out = { at: { x: x + size.w, y: y + G.HH / 2 }, outlet: { kind: 'out' }, deck, ...(outType ? { type: fmt(ctx.elab, outType) } : {}) };
  }
  if (isZone(n) || n.kind === 'match') {
    const ix = x + G.LW + G.PAD, iy = y + G.HH + G.PAD;
    view.interior = { x: ix, y: iy, w: size.w - G.LW - G.PAD - G.RIGHT, h: size.h - G.HH - 2 * G.PAD };
    if (n.kind === 'match') {
      socketsOf(ctx, n).forEach(({ socket, label }, i) => rows.push(rowFor(ctx, n, socket, label, { x, y: y + G.HH + G.RH * (i + 0.5) }, deck)));
    } else {
      const z = n as Zone;
      const typed = new Set(typedPorts(z).map((p) => p.id));
      z.ports.forEach((p, i) => {
        const py = y + G.HH + G.RH * (i + 0.5);
        const pdeck = ctx.decks.port.get(portDeckKey(z.id, { kind: 'port', port: p.id })) ?? 0;
        // Terraces: a port on a higher deck steps in from the wall.
        const step = pdeck * 10;
        const outAt = { x: x + G.LW, y: py };
        const outletInfo = ctx.elab.outlets.get(z.id)?.find((o) => o.outlet.kind === 'port' && o.outlet.port === p.id);
        // A λ's applied input takes its argument from outside, on the left edge.
        const gap: Socket | undefined = z.kind === 'lambda' && !typed.has(p.id) ? { kind: 'gap', port: p.id } : undefined;
        const base: Row = gap ? rowFor(ctx, n, gap, p.name, { x: x + step, y: py }, pdeck)
          : { key: `port:${p.id}`, label: p.name, at: { x: x + step, y: py }, wired: false, capped: false, missing: false, deck: pdeck };
        const typeText = outletInfo?.type ? fmt(ctx.elab, outletInfo.type) : undefined;
        rows.push({ ...base, label: p.name, outlet: { kind: 'port', port: p.id }, outAt, ...(typeText ? { type: typeText } : {}) });
      });
      let r = 0;
      const rightRow = (s: Socket, label: string, rdeck: number) => right.push(rowFor(ctx, n, s, label, { x: x + size.w, y: y + G.HH + G.RH * (r++ + 0.5) }, rdeck));
      for (const p of typedPorts(z)) rightRow({ kind: 'type', port: p.id }, `${p.name} type`, ctx.decks.port.get(portDeckKey(z.id, { kind: 'port', port: p.id })) ?? 0);
      if (n.kind === 'machine') rightRow({ kind: 'resultType' }, 'result type', deck);
      rightRow({ kind: 'result' }, 'result', deck);
    }
  } else {
    socketsOf(ctx, n).forEach(({ socket, label }, i) => rows.push(rowFor(ctx, n, socket, label, { x, y: y + G.HH + G.RH * (i + 0.5) + 4 }, deck)));
  }
  if (isZone(n) || n.kind === 'match') {
    const kids = ctx.children.get(id) ?? [];
    const sub = columns(ctx, id, kids);
    for (const p of sub.place) position(ctx, p.id, view.interior!.x + p.x, view.interior!.y + p.y, depth + 1);
  }
}

export function buildScene(machine: Machine, elab: Elaboration, core: Core): Scene {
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
  for (const e of elab.errors) {
    const key = e.at.kind === 'wire' ? `wire:${e.at.wire}` : e.at.kind === 'socket' ? `socket:${e.at.node}/${portKey(e.at.socket)}` : e.at.kind === 'node' ? `node:${e.at.node}` : '';
    if (key && !errorAt.has(key)) errorAt.set(key, e.message);
    else if (!key) loose.push(e.message);
  }
  const ctx: Ctx = { machine, elab, core, nodes, children, size: new Map(), views: new Map(), errorAt, decks: assignDecks(machine, elab) };
  const root = rootOf(machine);
  if (root) position(ctx, root.id, 40, 40, 0);
  const views = [...ctx.views.values()].sort((a, b) => a.depth - b.depth);
  const wires: WireView[] = [];
  for (const w of machine.wires) {
    const from = ctx.views.get(w.from.node), to = ctx.views.get(w.to.node);
    if (!from || !to) continue;
    const a = w.from.port.kind === 'out' ? from.out?.at : from.rows.find((r) => r.outlet && samePort(r.outlet, w.from.port))?.outAt;
    const sk = portKey(w.to.port);
    const b = [...to.rows, ...to.right].find((r) => r.key === sk)?.at;
    if (!a || !b) continue;
    const fromDeck = w.from.port.kind === 'out' ? from.deck : (from.rows.find((r) => r.outlet && samePort(r.outlet, w.from.port))?.deck ?? 0);
    const err = errorAt.get(`wire:${w.id}`);
    const type = ctx.elab.outlets.get(w.from.node)?.find((o) => samePort(o.outlet, w.from.port))?.type;
    wires.push({ wire: w, from: a, to: b, deck: fromDeck, ...(err ? { error: err } : {}), ...(type ? { type: fmt(elab, type) } : {}), locked: !!w.locked });
  }
  const w = Math.max(0, ...views.map((v) => v.x + v.w)) + 40, h = Math.max(0, ...views.map((v) => v.y + v.h)) + 40;
  return { nodes: views, byId: ctx.views, wires, w, h, decks: ctx.decks, errors: loose };
}

export type { Port };
