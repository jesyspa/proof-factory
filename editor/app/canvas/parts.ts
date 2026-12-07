// What the board shows of each node, before geometry: its name, drawing
// style, and plugs with their labels, types, layers and state. Read from the
// machine and its elaboration only.
import { armLabel, blockLabel, blockSymbol, shownName } from '../../../core/notation.ts';
import type { Core } from '../../../core/checker.ts';
import { app, constant, occurs, spine } from '../../../core/terms.ts';
import type { Term, Var } from '../../../core/terms.ts';
import { boardDeclaration } from '../../elaborate.ts';
import type { BoardAnalysis, ElabError } from '../../elaborate.ts';
import { abstractedName, fixedSockets, isAbstracted, isZone, portKey, rootOf, samePort, typedPort } from '../../graph.ts';
import type { Machine, Node, NodeId, Outlet, Socket } from '../../graph.ts';
import { layerOf, portLayer } from '../layers.ts';
import type { Layers } from '../layers.ts';

export interface PlugInfo {
  key: string;
  socket?: Socket;
  outlet?: Outlet;
  label: string; // the input's or parameter's name
  type?: string; // what the socket expects, or the outlet gives
  sort?: number; // the universe level, when the type itself is a sort
  folded?: boolean; // the fixed type socket has been replaced by a badge
  layer: number;
  wired: boolean;
  capped: boolean; // abstracted by a blueprint
  wireable: boolean;
  missing: boolean;
  showName?: boolean; // a binding referred to by another type
  echoed?: boolean; // every destination tag already shows the outlet's type
  filled?: string; // an inferred value
  opened?: { sockets: string[]; result: string }; // a function-valued input drawn as its machine
  typeSlot?: boolean; // reserve room for the inset's terminal without moving the value plug
  error?: string;
}

// How a node is drawn: a block, a container of arms, or a zone with a floor.
export type Shape = 'block' | 'match' | 'zone';

export interface PartInfo {
  id: NodeId;
  node: Node;
  shape: Shape;
  kind: string; // the drawing style: const, ctor, sort, build, self, match, arrow, lambda, pi, machine, arm
  title: string;
  symbol?: string; // the connective a constant belongs to
  lean?: string; // a constant's Lean name, where the title says something else
  layer: number;
  holder?: NodeId; // the zone or Match it stands in
  sockets: PlugInfo[]; // a block's on its top edge; a zone's gaps and types by port, then result
  outlets: PlugInfo[]; // a block's value; a zone's parameters, then its own value
  blueprint: boolean;
  locked: boolean;
  unused: boolean;
  error?: string;
  signature?: Term; // a declaration or dependent function, before applying the arguments
  result?: { type: string; level: number }; // a Match's, once inferred
  scrutinee?: string; // the type an arm's Match splits
}

export interface WireInfo {
  id: string;
  carries: 'proof' | 'data' | 'type'; // a proof is a pipe, data a belt, a type a dashed line
  layer: number; // its socket's
  type?: string;
  error?: string;
  locked: boolean;
}

export interface Parts {
  byId: Map<NodeId, PartInfo>;
  order: NodeId[]; // outermost first
  wires: Map<string, WireInfo>;
  errors: string[]; // errors on no part or wire
}

const NAMES: Record<string, string> = { fn: 'function', domain: 'from', codomain: 'to', scrutinee: 'value', motive: 'motive', result: 'result', resultType: 'result type' };

export const holderOf = (n: Node): NodeId | undefined => n.kind === 'machine' ? undefined : n.kind === 'arm' ? n.match : n.zone;

function title(n: Node): string {
  switch (n.kind) {
    case 'const': return blockLabel(n.name);
    case 'sort': return sortName(n.level);
    case 'arrow': return '→';
    case 'self': return 'Self';
    case 'build': return 'Build';
    case 'match': return 'Match';
    case 'lambda': return 'λ';
    case 'pi': return 'Π';
    case 'arm': return armLabel(n.ctor);
    case 'machine': return '';
  }
}

// `q or ¬q` for a `Classical.em` block whose input is `q`.
function appliedLabel(elab: BoardAnalysis, n: Node, onVar?: (v: Var) => void): string | undefined {
  if (n.kind !== 'const' || n.name !== 'Classical.em') return;
  // An empty input has no proposition, even where the board implies one.
  if (elab.sockets.get(n.id)?.some(s => s.missing)) return;
  const type = elab.outlets.get(n.id)?.find(o => o.outlet.kind === 'out')?.type;
  const p = type && spine(elab.metas.whnf(type))[1][0];
  if (!p || elab.metas.hasMeta(p)) return;
  // Printing the negation brackets the proposition as both sides need.
  const not = elab.metas.show(app(constant('Not'), p), onVar);
  return `${not.slice(1)} or ${not}`;
}

const rank = (s: Socket) => ({ fn: 0, scrutinee: 0, domain: 0, codomain: 1, arg: 2, index: 2, motive: 3 } as Record<string, number>)[s.kind] ?? 4;

// The names a declaration's inputs show: only an input that a later type
// refers to needs one.
function named(type: Term): string[] {
  const names: string[] = [];
  for (; type.tag === 'pi'; type = type.body) names.push(occurs(type.v, type.body) && type.v.hint !== '_' && type.v.hint !== 'unused' ? type.v.hint : '');
  return names;
}

const mentioned = (elab: BoardAnalysis, node: NodeId, port: Parameters<typeof samePort>[0]) =>
  elab.mentions.some(m => m.node === node && m.on.some(p => samePort(p, port)));

// The sockets a block shows: its fixed ones, and the arguments elaboration
// found or the constant's type promises.
function blockSockets(machine: Machine, elab: BoardAnalysis, core: Core, n: Node): { socket: Socket; label: string }[] {
  const out: { socket: Socket; label: string }[] = [];
  const add = (socket: Socket, label: string) => { if (!out.some((o) => samePort(o.socket, socket))) out.push({ socket, label }); };
  if (n.kind === 'const') {
    let t: Term | undefined;
    try { t = boardDeclaration(core, n.name).type; } catch { /* unknown constant */ }
    if (t) named(t).slice(0, n.applyCount).forEach((label, i) => add({ kind: 'arg', index: i }, label));
  } else if (n.kind === 'self') {
    rootOf(machine)?.ports.forEach((p, i) => {
      const s = { kind: 'arg', index: i } as const;
      add(s, mentioned(elab, n.id, s) ? p.name : '');
    });
  } else if (n.kind === 'build' || n.kind === 'match') {
    add(n.kind === 'build' ? { kind: 'fn' } : { kind: 'scrutinee' }, NAMES[n.kind === 'build' ? 'fn' : 'scrutinee']);
  } else {
    for (const s of fixedSockets(n)) add(s, NAMES[s.kind] ?? s.kind);
  }
  const fn = n.kind === 'build' && machine.wires.find(w => w.to.node === n.id && w.to.port.kind === 'fn');
  let applied = fn ? elab.outlets.get(fn.from.node)?.find(o => samePort(o.outlet, fn.from.port))?.type : undefined;
  const args = (elab.sockets.get(n.id) ?? []).filter(({ socket }) => socket.kind === 'arg')
    .toSorted((a, b) => ('index' in a.socket ? a.socket.index : 0) - ('index' in b.socket ? b.socket.index : 0));
  for (const { socket } of args) {
    const binder = applied && elab.metas.whnf(applied);
    if (binder?.tag === 'pi') applied = binder.body;
    add(socket, binder?.tag === 'pi' && mentioned(elab, n.id, socket) && !['_', 'unused'].includes(binder.v.hint) ? binder.v.hint : '');
  }
  for (const { socket } of elab.sockets.get(n.id) ?? []) {
    if (socket.kind === 'index') add(socket, `index ${socket.index + 1}`);
  }
  for (const w of machine.wires) if (w.to.node === n.id) add(w.to.port, NAMES[w.to.port.kind] ?? '');
  if (n.kind === 'match') add({ kind: 'motive' }, NAMES.motive);
  return out.sort((a, b) => rank(a.socket) - rank(b.socket) || ('index' in a.socket && 'index' in b.socket ? a.socket.index - b.socket.index : 0));
}

// Only binders exposed on the block can supply a value to the chart.
export function hasSignature(type: Term, count: number, requireDependency: boolean): boolean {
  let dependent = false;
  for (let i = 0; i < count; i++) {
    if (type.tag !== 'pi') return false;
    dependent ||= occurs(type.v, type.body);
    type = type.body;
  }
  return count > 0 && (!requireDependency || dependent);
}

export const sortName = (level: number) => level === 0 ? 'Prop' : level === 1 ? 'Type' : `Type ${level - 1}`;

const TYPE_SOCKETS = new Set(['type', 'resultType', 'domain', 'codomain', 'motive', 'index']);

function carries(elab: BoardAnalysis, core: Core, to: Socket, type: Term | undefined): WireInfo['carries'] {
  if (TYPE_SOCKETS.has(to.kind)) return 'type';
  if (!type) return 'data';
  try {
    const t = elab.metas.instantiate(type);
    if (core.whnf(t).tag === 'sort') return 'type';
    const s = core.whnf(core.infer(t, elab.metas.scope(t)));
    return s.tag === 'sort' && s.level === 0 ? 'proof' : 'data';
  } catch { return 'data'; }
}

// `open` names the zone inputs to draw as machines.
export function readParts(machine: Machine, elab: BoardAnalysis, core: Core, problems: readonly ElabError[], layers: Layers, open: readonly string[] = []): Parts {
  const referenced = new Set<Var>();
  const bindings = new Map<PlugInfo, Var>();
  const errorAt = new Map<string, string>();
  const errors: string[] = [];
  for (const e of problems) {
    const key = e.at.kind === 'wire' ? `wire:${e.at.wire}` : e.at.kind === 'socket' ? `socket:${e.at.node}/${portKey(e.at.socket)}` : e.at.kind === 'node' ? `node:${e.at.node}` : '';
    if (key && !errorAt.has(key)) errorAt.set(key, e.message);
    else if (!key) errors.push(e.message);
  }
  const outletInfo = (id: NodeId, o: Outlet) => elab.outlets.get(id)?.find(x => samePort(x.outlet, o));
  const outletType = (id: NodeId, o: Outlet) => outletInfo(id, o)?.type;
  const describeType = (t: Term | undefined, type: string | undefined): Pick<PlugInfo, 'type' | 'sort'> => {
    if (!t) return {};
    const head = elab.metas.whnf(t);
    return { type, ...(head.tag === 'sort' ? { sort: head.level } : {}) };
  };
  const displayType = (t: Term | undefined, fallback?: Term) => {
    const vars: Var[] = [];
    const type = t && elab.metas.show(t, v => vars.push(v));
    if ((!type || type === '?') && fallback) return describeType(fallback, elab.metas.show(fallback, v => referenced.add(v)));
    for (const v of vars) referenced.add(v);
    return describeType(t, type);
  };
  const asMachine = (t: Term | undefined): PlugInfo['opened'] => {
    if (!t) return;
    // Unfolded once, so `¬p` opens and a `¬q` it gives stays as written.
    let body = elab.metas.whnf(t);
    const sockets: string[] = [];
    for (; body.tag === 'pi'; body = body.body) {
      const named = occurs(body.v, body.body) && body.v.hint !== '_' && body.v.hint !== 'unused';
      sockets.push(`${named ? `${body.v.hint} : ` : ''}${elab.metas.show(body.domain)}`);
    }
    if (sockets.length) return { sockets, result: elab.metas.show(body) };
  };
  const appliedType = (id: NodeId): Term | undefined => {
    const w = machine.wires.find((x) => x.to.node === id && x.to.port.kind === 'fn');
    const t = w && elab.outlets.get(w.from.node)?.find((x) => samePort(x.outlet, w.from.port))?.type;
    if (!t || elab.metas.hasMeta(t)) return;
    return elab.metas.instantiate(t);
  };
  const socketPlug = (n: Node, socket: Socket, label: string): PlugInfo => {
    const info = elab.sockets.get(n.id)?.find((s) => samePort(s.socket, socket));
    const wire = machine.wires.find((w) => w.to.node === n.id && samePort(w.to.port, socket));
    const capped = isAbstracted(n, socket);
    const error = errorAt.get(`socket:${n.id}/${portKey(socket)}`) ?? (wire ? errorAt.get(`wire:${wire.id}`) : undefined);
    return {
      key: portKey(socket), socket, label: capped ? (abstractedName(n, socket) ?? label) : label,
      ...(socket.kind === 'arg' ? { showName: !!label } : {}),
      ...displayType(info?.expected, wire && outletType(wire.from.node, wire.from.port)),
      layer: portLayer(layers, n.id, socket),
      wired: !!wire, capped,
      wireable: !capped && !wire?.locked && (!n.locked || (n.kind === 'machine' && socket.kind === 'result'))
        && !(socket.kind === 'type' && info?.filled && !wire),
      missing: !!info?.missing && !wire,
      ...(info?.filled ? { filled: elab.metas.show(info.filled) } : {}),
      ...(error ? { error } : {}),
    };
  };
  const outletPlug = (n: Node, outlet: Outlet, label: string): PlugInfo => {
    return { key: portKey(outlet), outlet, label, ...displayType(outletType(n.id, outlet)), layer: portLayer(layers, n.id, outlet), wired: false, capped: false, wireable: true, missing: false };
  };

  const byId = new Map<NodeId, PartInfo>();
  for (const n of machine.nodes) {
    const label = appliedLabel(elab, n, v => referenced.add(v)) ?? title(n);
    const zone = isZone(n);
    const sockets: PlugInfo[] = [], outs: PlugInfo[] = [];
    if (zone) {
      for (const p of n.ports) {
        const value = { kind: 'port', port: p.id } as const;
        const outlet = outletPlug(n, value, p.name);
        const binding = outletInfo(n.id, value)?.value;
        if (binding?.tag === 'var') bindings.set(outlet, binding);
        if (typedPort(n, p.id)) sockets.push(socketPlug(n, { kind: 'type', port: p.id }, `${p.name} type`));
        else if (n.kind === 'lambda') {
          const gap = socketPlug(n, { kind: 'gap', port: p.id }, p.name);
          const input = { ...gap, type: gap.type ?? outlet.type, sort: gap.type ? gap.sort : outlet.sort };
          sockets.push(input);
          if (binding?.tag === 'var') bindings.set(input, binding);
        }
        const opened = open.includes(p.name) ? asMachine(outletType(n.id, value)) : undefined;
        if (opened) outlet.opened = opened;
        outs.push(outlet);
      }
      if (n.kind === 'machine') sockets.push(socketPlug(n, { kind: 'resultType' }, NAMES.resultType));
      sockets.push(socketPlug(n, { kind: 'result' }, NAMES.result));
      if (n.kind === 'lambda' || n.kind === 'pi') outs.push(outletPlug(n, { kind: 'out' }, title(n)));
    } else {
      for (const { socket, label } of blockSockets(machine, elab, core, n)) sockets.push(socketPlug(n, socket, label));
      outs.push(outletPlug(n, { kind: 'out' }, label));
    }
    let kind: string = n.kind;
    if (n.kind === 'const') {
      try { if (boardDeclaration(core, n.name).kind === 'constructor') kind = 'ctor'; } catch { /* unknown */ }
    }
    const error = errorAt.get(`node:${n.id}`);
    let type: Term | undefined;
    if (n.kind === 'build') type = appliedType(n.id);
    if (n.kind === 'const') {
      try { type = boardDeclaration(core, n.name).type; } catch { /* unknown constant */ }
    }
    const args = sockets.filter(s => s.socket?.kind === 'arg');
    for (const q of args) {
      // A solved implicit proposition is already named on its proof inlet.
      if (q.sort !== undefined && q.filled === q.label && args.some(s => s !== q && s.type === q.filled)) q.showName = false;
    }
    const signature = type && args.length && hasSignature(type, args.length, n.kind === 'build') ? type : undefined;
    if (signature) {
      let t = signature;
      for (const q of args) {
        if (t.tag !== 'pi') break;
        q.typeSlot = true;
        if (occurs(t.v, t.body) && t.v.hint !== '_' && t.v.hint !== 'unused') q.label = t.v.hint;
        t = t.body;
      }
      outs[0].typeSlot = true;
    }
    byId.set(n.id, {
      id: n.id, node: n, shape: zone ? 'zone' : n.kind === 'match' ? 'match' : 'block', kind, title: n.kind === 'machine' ? machine.name : label,
      layer: layerOf(layers, n.id), holder: holderOf(n), sockets, outlets: outs,
      ...(n.kind === 'const' && blockSymbol(n.name) ? { symbol: blockSymbol(n.name) } : {}),
      ...(n.kind === 'const' && blockLabel(n.name) !== shownName(n.name) ? { lean: shownName(n.name) } : {}),
      blueprint: 'blueprint' in n && !!n.blueprint, locked: 'locked' in n && !!n.locked,
      unused: elab.unused.includes(n.id), ...(error ? { error } : {}), ...(signature ? { signature } : {}),
    });
  }
  for (const [q, binding] of bindings) q.showName = referenced.has(binding);
  for (const part of byId.values()) {
    if (part.kind === 'arm') part.scrutinee = byId.get(part.holder!)?.sockets.find(s => s.key === 'scrutinee')?.type;
    if (part.kind !== 'match') continue;
    const type = outletType(part.id, { kind: 'out' }), shown = part.outlets[0].type;
    if (shown && shown !== '?') part.result = { type: shown, level: carries(elab, core, { kind: 'result' }, type) === 'proof' ? 0 : 1 };
  }

  // A locked sort literal used as a type annotation is already expressed by
  // the typed value's badge. Leave editable wires and actual sort operands visible.
  const folded = new Set<string>();
  const usedSorts = new Set<NodeId>();
  for (const w of machine.wires) {
    const source = byId.get(w.from.node), dest = byId.get(w.to.node);
    if (source?.node.kind !== 'sort' || !source.locked) continue;
    const to = w.to.port;
    if (!w.locked || dest?.shape !== 'zone' || (to.kind !== 'type' && to.kind !== 'resultType') || errorAt.has(`wire:${w.id}`)) {
      usedSorts.add(source.id);
      continue;
    }
    const socket = dest.sockets.find(q => q.key === portKey(to));
    const value = to.kind === 'type' ? dest.outlets.find(q => q.key === `port:${to.port}`) : dest.sockets.find(q => q.key === 'result');
    if (!socket || socket.error || value?.sort !== source.node.level) {
      usedSorts.add(source.id);
      continue;
    }
    socket.folded = true;
    folded.add(w.id);
  }
  for (const w of machine.wires) if (folded.has(w.id) && !usedSorts.has(w.from.node)) byId.delete(w.from.node);

  // Outermost first: a node after its holder.
  const order: NodeId[] = [];
  const seen = new Set<NodeId>();
  const visit = (id: NodeId, path = new Set<NodeId>()) => {
    if (seen.has(id) || path.has(id)) return;
    path.add(id);
    const up = byId.get(id)?.holder;
    if (up !== undefined && byId.has(up)) visit(up, path);
    seen.add(id);
    order.push(id);
  };
  for (const id of byId.keys()) visit(id);

  const wires = new Map<string, WireInfo>();
  const uses = new Map<PlugInfo, boolean>();
  for (const w of machine.wires) {
    if (folded.has(w.id)) continue;
    const o = byId.get(w.from.node)?.outlets.find(o => o.outlet && samePort(o.outlet, w.from.port));
    const s = byId.get(w.to.node)?.sockets.find(s => s.socket && samePort(s.socket, w.to.port));
    if (o?.outlet?.kind === 'out') {
      const embedded = w.to.port.kind === 'type' || w.to.port.kind === 'resultType';
      uses.set(o, (uses.get(o) ?? true) && !embedded && !!o.type && o.type !== '?' && s?.type === o.type && !s.error);
    }
    const t = outletType(w.from.node, w.from.port);
    const error = errorAt.get(`wire:${w.id}`);
    wires.set(w.id, {
      id: w.id, carries: carries(elab, core, w.to.port, t), layer: portLayer(layers, w.to.node, w.to.port),
      ...(t ? { type: elab.metas.show(t) } : {}), ...(error ? { error } : {}), locked: !!w.locked,
    });
  }
  for (const [o, echoed] of uses) o.echoed = echoed;
  return { byId, order, wires, errors };
}
