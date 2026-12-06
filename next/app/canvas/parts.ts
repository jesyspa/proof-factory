// What the board shows of each node, before geometry: its name, drawing
// style, and plugs with their labels, types, layers and state. Read from the
// machine and its elaboration only.
import { blockLabel } from '../../../core/notation.ts';
import type { Core } from '../../../core/checker.ts';
import { occurs } from '../../../core/terms.ts';
import type { Term } from '../../../core/terms.ts';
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
  layer: number;
  wired: boolean;
  capped: boolean; // abstracted by a blueprint
  wireable: boolean;
  missing: boolean;
  showName?: boolean; // a zone binding referred to by another type
  echoed?: boolean; // every destination tag already shows the outlet's type
  filled?: string; // an inferred value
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
  layer: number;
  holder?: NodeId; // the zone or Match it stands in
  sockets: PlugInfo[]; // a block's on its top edge; a zone's gaps and types by port, then result
  outlets: PlugInfo[]; // a block's value; a zone's parameters, then its own value
  blueprint: boolean;
  locked: boolean;
  unused: boolean;
  error?: string;
  signature?: Term; // a declaration or dependent function, before applying the arguments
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
const shortCtor = (name: string) => name.split('.').at(-1)!;

export const holderOf = (n: Node): NodeId | undefined => n.kind === 'machine' ? undefined : n.kind === 'arm' ? n.match : n.zone;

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
    try { t = core.declaration(n.name).type; } catch { /* unknown constant */ }
    if (t) named(t).forEach((label, i) => add({ kind: 'arg', index: i }, label));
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

export function readParts(machine: Machine, elab: BoardAnalysis, core: Core, problems: readonly ElabError[], layers: Layers): Parts {
  const fmt = (t: Term) => elab.metas.show(t).replace(/\?/g, '…');
  const errorAt = new Map<string, string>();
  const errors: string[] = [];
  for (const e of problems) {
    const key = e.at.kind === 'wire' ? `wire:${e.at.wire}` : e.at.kind === 'socket' ? `socket:${e.at.node}/${portKey(e.at.socket)}` : e.at.kind === 'node' ? `node:${e.at.node}` : '';
    if (key && !errorAt.has(key)) errorAt.set(key, e.message);
    else if (!key) errors.push(e.message);
  }
  const outletType = (id: NodeId, o: Outlet) => {
    const t = elab.outlets.get(id)?.find((x) => samePort(x.outlet, o))?.type;
    return t ? fmt(t) : undefined;
  };
  const socketType = (n: Node, socket: Socket) => {
    const t = elab.sockets.get(n.id)?.find((s) => samePort(s.socket, socket))?.expected;
    const s = t ? fmt(t) : undefined;
    if (s && s !== '…') return s;
    const w = machine.wires.find((x) => x.to.node === n.id && samePort(x.to.port, socket));
    return (w && outletType(w.from.node, w.from.port)) ?? s;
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
    const type = socketType(n, socket);
    return {
      key: portKey(socket), socket, label: capped ? (abstractedName(n, socket) ?? label) : label,
      ...(socket.kind === 'arg' ? { showName: !!label } : {}),
      ...(type ? { type } : {}), layer: portLayer(layers, n.id, socket),
      wired: !!wire, capped,
      wireable: !capped && !wire?.locked && (!n.locked || (n.kind === 'machine' && socket.kind === 'result'))
        && !(socket.kind === 'type' && info?.filled && !wire),
      missing: !!info?.missing && !wire,
      ...(info?.filled ? { filled: fmt(info.filled) } : {}),
      ...(error ? { error } : {}),
    };
  };
  const outletPlug = (n: Node, outlet: Outlet, label: string): PlugInfo => {
    const type = outletType(n.id, outlet);
    return { key: portKey(outlet), outlet, label, ...(type ? { type } : {}), layer: portLayer(layers, n.id, outlet), wired: false, capped: false, wireable: true, missing: false };
  };

  const byId = new Map<NodeId, PartInfo>();
  for (const n of machine.nodes) {
    const zone = isZone(n);
    const sockets: PlugInfo[] = [], outs: PlugInfo[] = [];
    if (zone) {
      for (const p of n.ports) {
        const value = { kind: 'port', port: p.id } as const;
        const showName = mentioned(elab, n.id, value);
        const outlet = { ...outletPlug(n, value, p.name), showName };
        if (typedPort(n, p.id)) sockets.push(socketPlug(n, { kind: 'type', port: p.id }, `${p.name} type`));
        else if (n.kind === 'lambda') {
          const gap = socketPlug(n, { kind: 'gap', port: p.id }, p.name);
          sockets.push({ ...gap, type: gap.type ?? outlet.type, showName });
        }
        outs.push(outlet);
      }
      if (n.kind === 'machine') sockets.push(socketPlug(n, { kind: 'resultType' }, NAMES.resultType));
      sockets.push(socketPlug(n, { kind: 'result' }, NAMES.result));
      if (n.kind === 'lambda' || n.kind === 'pi') outs.push(outletPlug(n, { kind: 'out' }, title(n)));
    } else {
      for (const { socket, label } of blockSockets(machine, elab, core, n)) sockets.push(socketPlug(n, socket, label));
      outs.push(outletPlug(n, { kind: 'out' }, title(n)));
    }
    let kind: string = n.kind;
    if (n.kind === 'const') {
      try { if (core.declaration(n.name).kind === 'constructor') kind = 'ctor'; } catch { /* unknown */ }
    }
    const error = errorAt.get(`node:${n.id}`);
    let type: Term | undefined;
    if (n.kind === 'build') type = appliedType(n.id);
    if (n.kind === 'const') {
      try { type = core.declaration(n.name).type; } catch { /* unknown constant */ }
    }
    const args = sockets.filter(s => s.socket?.kind === 'arg');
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
      id: n.id, node: n, shape: zone ? 'zone' : n.kind === 'match' ? 'match' : 'block', kind, title: n.kind === 'machine' ? machine.name : title(n),
      layer: layerOf(layers, n.id), holder: holderOf(n), sockets, outlets: outs,
      blueprint: 'blueprint' in n && !!n.blueprint, locked: 'locked' in n && !!n.locked,
      unused: elab.unused.includes(n.id), ...(error ? { error } : {}), ...(signature ? { signature } : {}),
    });
  }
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
  for (const n of machine.nodes) visit(n.id);

  const wires = new Map<string, WireInfo>();
  const uses = new Map<PlugInfo, boolean>();
  for (const w of machine.wires) {
    const o = byId.get(w.from.node)?.outlets.find(o => o.outlet && samePort(o.outlet, w.from.port));
    const s = byId.get(w.to.node)?.sockets.find(s => s.socket && samePort(s.socket, w.to.port));
    if (o?.outlet?.kind === 'out') {
      const embedded = w.to.port.kind === 'type' || w.to.port.kind === 'resultType';
      uses.set(o, (uses.get(o) ?? true) && !embedded && !!o.type && s?.type === o.type && !s.error);
    }
    const t = elab.outlets.get(w.from.node)?.find((o) => samePort(o.outlet, w.from.port))?.type;
    const error = errorAt.get(`wire:${w.id}`);
    wires.set(w.id, {
      id: w.id, carries: carries(elab, core, w.to.port, t), layer: portLayer(layers, w.to.node, w.to.port),
      ...(t ? { type: fmt(t) } : {}), ...(error ? { error } : {}), locked: !!w.locked,
    });
  }
  for (const [o, echoed] of uses) o.echoed = echoed;
  return { byId, order, wires, errors };
}
