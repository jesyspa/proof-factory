// What the board shows of each node, before geometry: its name, drawing
// style, and plugs with their labels, types, layers and state. Read from the
// machine and its elaboration only.
import { armLabel, blockLabel, blockSymbol, shownName } from '../../../core/notation.ts';
import type { Core } from '../../../core/checker.ts';
import { app, constant, occurs, spine } from '../../../core/terms.ts';
import type { Term, Var } from '../../../core/terms.ts';
import { askedNow, boardDeclaration } from '../../elaborate.ts';
import type { BoardAnalysis, ElabError } from '../../elaborate.ts';
import { abstractedName, fixedSockets, isAbstracted, isZone, lambdaTitle, portKey, rootOf, samePort, typedPort } from '../../graph.ts';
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
  later?: boolean; // empty, but not asked for until other sockets are wired
  showName?: boolean; // a zone's input, or a binding another type refers to
  filled?: string; // an inferred value
  typeSlot?: boolean; // reserve room for the inset's terminal without moving the value plug
  error?: string;
  makes?: string; // the type a tag names: what a type block builds, or what an input of → is fed
  bare?: boolean; // drawn without text: the tag across the zone's wall says it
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
  armless?: boolean; // a Match on a type with no cases to handle
}

export interface WireInfo {
  id: string;
  carries: 'proof' | 'data' | 'type'; // a proof is a pipe, data a belt, a type a thin line
  tool?: true; // what it carries is a function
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

const NAMES: Record<string, string> = { fn: 'function', domain: 'from', codomain: 'to', scrutinee: 'value', motive: 'result type', result: 'result', resultType: 'result type' };

export const holderOf = (n: Node): NodeId | undefined => n.kind === 'machine' ? undefined : n.kind === 'arm' ? n.match : n.zone;

function title(n: Node): string {
  switch (n.kind) {
    case 'const': return blockLabel(n.name);
    case 'sort': return sortName(n.level);
    case 'arrow': return '→';
    case 'self': return 'Self';
    case 'build': return 'Build';
    case 'match': return 'Match';
    case 'lambda': return lambdaTitle(n.blueprint);
    case 'pi': return 'Π';
    case 'arm': return armLabel(n.ctor);
    case 'machine': return '';
  }
}

// The propositions of a block's `Or` outlet, as far as they are printable.
function disjuncts(elab: BoardAnalysis, n: Node): (Term | undefined)[] {
  const type = elab.outlets.get(n.id)?.find(o => o.outlet.kind === 'out')?.type;
  return type ? spine(elab.metas.whnf(type))[1].map(p => elab.metas.hasMeta(p) ? undefined : p) : [];
}

function isTheorem(core: Core, name: string): boolean {
  try { const d = boardDeclaration(core, name); return d.kind === 'definition' && d.theorem; } catch { return false; }
}

// `q ∨ ¬q` for a `Classical.em` block whose input is `q`.
function appliedLabel(elab: BoardAnalysis, n: Node): string | undefined {
  if (n.kind !== 'const' || n.name !== 'Classical.em') return;
  // An empty input has no proposition, even where the board implies one.
  if (elab.sockets.get(n.id)?.some(s => s.missing)) return;
  const [p] = disjuncts(elab, n);
  if (!p) return;
  return elab.metas.show(app(constant('Or'), p, app(constant('Not'), p)));
}

const rank = (s: Socket) => ({ fn: 0, scrutinee: 0, domain: 0, codomain: 1, arg: 2, index: 2, motive: 3 } as Record<string, number>)[s.kind] ?? 4;

// The names a declaration's inputs show: an input that a later type refers
// to, or one its job declares.
export function named(type: Term, declared: readonly string[] = []): string[] {
  const names: string[] = [];
  for (; type.tag === 'pi'; type = type.body) names.push((occurs(type.v, type.body) || declared.includes(type.v.hint)) && type.v.hint !== '_' && type.v.hint !== 'unused' ? type.v.hint : '');
  return names;
}

const mentioned = (elab: BoardAnalysis, node: NodeId, port: Parameters<typeof samePort>[0]) =>
  elab.mentions.some(m => m.node === node && m.on.some(p => samePort(p, port)));

// The words of every type the board shows.
function typeWords(elab: BoardAnalysis): Set<string> {
  const words = new Set<string>();
  const add = (t: Term | undefined) => { for (const w of t ? elab.metas.show(t).match(/[\w']+/g) ?? [] : []) words.add(w); };
  for (const list of elab.outlets.values()) for (const o of list) add(o.type);
  for (const list of elab.sockets.values()) for (const s of list) add(s.expected);
  return words;
}

// The inputs of the player's machine whose names show: those a job declares,
// and those another input's type or the output's type mentions.
function shownInputs(machine: Machine, elab: BoardAnalysis, declared: readonly string[]): Set<string> {
  const root = rootOf(machine);
  const shown = new Set(declared);
  if (!root) return shown;
  const types = [...(elab.outlets.get(root.id) ?? []).filter(o => o.outlet.kind === 'port').flatMap(o => o.type ? [elab.metas.show(o.type)] : []),
    ...(elab.sockets.get(root.id) ?? []).flatMap(s => s.expected ? [elab.metas.show(s.expected)] : [])];
  for (const p of root.ports) if (p.name && types.some(t => new RegExp(`(?<![\\w'])${p.name}(?![\\w'])`).test(t))) shown.add(p.name);
  return shown;
}

// The sockets a block shows: its fixed ones, and the arguments elaboration
// found or the constant's type promises.
function blockSockets(machine: Machine, elab: BoardAnalysis, core: Core, n: Node, shown: ReadonlySet<string>, declared: readonly string[]): { socket: Socket; label: string }[] {
  const out: { socket: Socket; label: string }[] = [];
  const add = (socket: Socket, label: string) => { if (!out.some((o) => samePort(o.socket, socket))) out.push({ socket, label }); };
  if (n.kind === 'const') {
    let t: Term | undefined;
    try { t = boardDeclaration(core, n.name).type; } catch { /* unknown constant */ }
    if (t) named(t, declared).slice(0, n.applyCount).forEach((label, i) => add({ kind: 'arg', index: i }, label));
  } else if (n.kind === 'self') {
    const root = rootOf(machine);
    root?.ports.forEach((p, i) => {
      const s = { kind: 'arg', index: i } as const;
      add(s, shown.has(p.name) || mentioned(elab, n.id, s) ? p.name : '');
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

function isTool(elab: BoardAnalysis, core: Core, type: Term): boolean {
  try { return core.whnf(elab.metas.instantiate(type)).tag === 'pi'; } catch { return false; }
}

export function readParts(machine: Machine, elab: BoardAnalysis, core: Core, problems: readonly ElabError[], layers: Layers, flat = false, zones: ReadonlyMap<string, string> = new Map(), declared: ReadonlyMap<string, readonly string[]> = new Map()): Parts {
  const own = shownInputs(machine, elab, declared.get(machine.name) ?? []);
  // A λ zone's input shows its name only where a type on the board mentions it; the board draws no name the player did not give it.
  const typed = typeWords(elab);
  const errorAt = new Map<string, string>();
  const errors: string[] = [];
  for (const e of problems) {
    const key = e.at.kind === 'wire' ? `wire:${e.at.wire}` : e.at.kind === 'socket' ? `socket:${e.at.node}/${portKey(e.at.socket)}` : e.at.kind === 'node' ? `node:${e.at.node}` : '';
    if (key && !errorAt.has(key)) errorAt.set(key, e.message);
    else if (!key) errors.push(e.message);
  }
  const outletType = (id: NodeId, o: Outlet) => elab.outlets.get(id)?.find(x => samePort(x.outlet, o))?.type;
  const describeType = (t: Term | undefined, type: string | undefined): Pick<PlugInfo, 'type' | 'sort'> => {
    if (!t) return {};
    const head = elab.metas.whnf(t);
    return { type, ...(head.tag === 'sort' ? { sort: head.level } : {}) };
  };
  const displayType = (t: Term | undefined, fallback?: Term) => {
    const type = t && elab.metas.show(t);
    if ((!type || type === '?') && fallback) return describeType(fallback, elab.metas.show(fallback));
    return describeType(t, type);
  };
  const appliedType = (id: NodeId): Term | undefined => {
    const w = machine.wires.find((x) => x.to.node === id && x.to.port.kind === 'fn');
    const t = w && elab.outlets.get(w.from.node)?.find((x) => samePort(x.outlet, w.from.port))?.type;
    if (!t || elab.metas.hasMeta(t)) return;
    return elab.metas.instantiate(t);
  };
  const asked = new Set(askedNow(elab, [...elab.sockets].flatMap(([node, list]) => list
    .filter((info) => info.missing && !machine.wires.some((w) => w.to.node === node && samePort(w.to.port, info.socket)))
    .map((info) => ({ node, info })))).map((m) => m.info));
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
      ...(info?.missing && !wire && !asked.has(info) ? { later: true } : {}),
      ...(info?.filled ? { filled: elab.metas.show(info.filled) } : {}),
      ...(error ? { error } : {}),
    };
  };
  const outletPlug = (n: Node, outlet: Outlet, label: string): PlugInfo => {
    return { key: portKey(outlet), outlet, label, ...displayType(outletType(n.id, outlet)), layer: portLayer(layers, n.id, outlet), wired: false, capped: false, wireable: true, missing: false };
  };

  const byId = new Map<NodeId, PartInfo>();
  for (const n of machine.nodes) {
    // A block a zone placed is named as the zone; the statement's own are not.
    const zoned = n.kind === 'const' && !n.locked ? zones.get(shownName(n.name)) : undefined;
    const label = zoned ?? appliedLabel(elab, n) ?? title(n);
    const zone = isZone(n);
    const sockets: PlugInfo[] = [], outs: PlugInfo[] = [];
    if (zone) {
      for (const p of n.ports) {
        const value = { kind: 'port', port: p.id } as const;
        const outlet = { ...outletPlug(n, value, p.name), showName: !!p.name && (n.kind === 'machine' ? own.has(p.name) : n.kind !== 'lambda' || typed.has(p.name)) };
        if (typedPort(n, p.id)) sockets.push(socketPlug(n, { kind: 'type', port: p.id }, `${p.name} type`));
        else if (n.kind === 'lambda') {
          const gap = socketPlug(n, { kind: 'gap', port: p.id }, p.name);
          sockets.push({ ...gap, bare: true, showName: !!p.name && typed.has(p.name), type: gap.type ?? outlet.type, sort: gap.type ? gap.sort : outlet.sort });
        }
        outs.push(outlet);
      }
      if (n.kind === 'machine') sockets.push(socketPlug(n, { kind: 'resultType' }, NAMES.resultType));
      sockets.push(socketPlug(n, { kind: 'result' }, NAMES.result));
      if (n.kind === 'lambda') outs.push({ ...outletPlug(n, { kind: 'out' }, title(n)), bare: !n.blueprint });
      if (n.kind === 'pi') outs.push(outletPlug(n, { kind: 'out' }, title(n)));
    } else {
      for (const { socket, label } of blockSockets(machine, elab, core, n, own, n.kind === 'const' ? declared.get(shownName(n.name)) ?? [] : [])) sockets.push(socketPlug(n, socket, label));
      // The inputs of → show the types wired into them, as other type blocks' do.
      if (n.kind === 'arrow') for (const q of sockets) {
        const fed = q.sort === undefined ? undefined : elab.sockets.get(n.id)?.find(s => portKey(s.socket) === q.key)?.fed;
        const text = fed && elab.metas.show(fed);
        if (text && text !== '?') q.makes = text;
      }
      const out = outletPlug(n, { kind: 'out' }, label);
      const value = out.sort === undefined ? undefined : elab.outlets.get(n.id)?.find(x => samePort(x.outlet, out.outlet!))?.value;
      outs.push(value && sockets.length && !elab.metas.hasMeta(value) ? { ...out, makes: elab.metas.show(elab.metas.instantiate(value)) } : out);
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
    // A type socket shows the type wired to it or read there, never the
    // declaration's letter, which may name another of the job's types.
    for (const q of args) {
      if (q.sort === undefined || q.capped) continue;
      if (q.wired) {
        const fed = elab.sockets.get(n.id)?.find(s => portKey(s.socket) === q.key)?.fed;
        const text = fed && elab.metas.show(fed);
        if (text && text !== '?') q.label = text;
        q.showName = !!text && text !== '?';
        continue;
      }
      if (q.filled) q.label = q.filled;
      // The block's own letter means nothing among the job's types.
      else if ([...q.label].length === 1 || elab.sockets.get(n.id)?.find(s => portKey(s.socket) === q.key)?.inferable) q.showName = false;
      // A solved implicit data type is already named on its value's inlet. A
      // claim is named on both: `∧ both` would otherwise show two blank tags.
      if (q.sort !== 0 && q.filled && args.some(s => s !== q && s.type === q.filled)) q.showName = false;
    }
    // The claim sockets of `∨ left` and `∨ right` name their claims, not the declaration's letters.
    if (n.kind === 'const' && (n.name === 'Or.inl' || n.name === 'Or.inr')) {
      const claims = disjuncts(elab, n);
      for (const [i, q] of args.slice(0, 2).entries()) {
        const p = q.missing ? undefined : claims[i];
        q.label = p ? elab.metas.show(p) : 'proposition';
        q.showName = true;
      }
    }
    // A theorem's block has no title: its output shows what it proves.
    const theorem = n.kind === 'const' && !zoned && isTheorem(core, n.name);
    byId.set(n.id, {
      id: n.id, node: n, shape: zone ? 'zone' : n.kind === 'match' ? 'match' : 'block', kind, title: n.kind === 'machine' ? machine.name : theorem ? '' : label,
      layer: layerOf(layers, n.id), holder: holderOf(n), sockets, outlets: outs,
      ...(n.kind === 'const' && !zoned && blockSymbol(n.name) ? { symbol: blockSymbol(n.name) } : {}),
      ...(n.kind === 'const' && !theorem && blockLabel(n.name) !== shownName(n.name) ? { lean: shownName(n.name) } : {}),
      blueprint: 'blueprint' in n && !!n.blueprint, locked: 'locked' in n && !!n.locked,
      unused: elab.unused.includes(n.id), ...(error ? { error } : {}), ...(signature ? { signature } : {}),
    });
  }
  // A shift without layers shows the floor alone. A value the claim mentions
  // counts as higher, so a floor zone's inputs and a floor Match's input come down.
  const lowered = new Set<string>();
  if (flat) for (const part of byId.values()) {
    if (part.layer > 0) continue;
    for (const q of [...part.outlets.filter(q => q.key.startsWith('port:') && q.sort === undefined),
      ...part.sockets.filter(q => q.key === 'scrutinee')]) {
      q.layer = 0;
      lowered.add(`${part.id}|${q.key}`);
    }
  }
  if (flat) for (const part of byId.values()) {
    if (part.layer > 0) { byId.delete(part.id); continue; }
    // An unfed Match's motive has no layer yet; it is a type input all the same.
    part.sockets = part.sockets.filter(q => q.layer === 0 && q.socket?.kind !== 'motive');
    part.outlets = part.outlets.filter(q => q.layer === 0);
    for (const q of [...part.sockets, ...part.outlets]) delete q.typeSlot;
    delete part.signature;
  }
  for (const part of byId.values()) {
    if (part.kind === 'arm') part.scrutinee = byId.get(part.holder!)?.sockets.find(s => s.key === 'scrutinee')?.type;
    if (part.kind !== 'match') continue;
    const split = part.sockets.find(s => s.key === 'scrutinee');
    if (split?.wired && split.type && split.type !== '?' && !split.error && !part.error && !machine.nodes.some(n => n.kind === 'arm' && n.match === part.id)) part.armless = true;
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
  for (const w of machine.wires) {
    const floor = lowered.has(`${w.to.node}|${portKey(w.to.port)}`);
    if (folded.has(w.id) || flat && !floor && portLayer(layers, w.to.node, w.to.port) > 0) continue;
    const t = outletType(w.from.node, w.from.port);
    const error = errorAt.get(`wire:${w.id}`);
    const kind = carries(elab, core, w.to.port, t);
    wires.set(w.id, {
      id: w.id, carries: kind, ...(kind !== 'type' && t && isTool(elab, core, t) ? { tool: true as const } : {}), layer: floor ? 0 : portLayer(layers, w.to.node, w.to.port),
      ...(t ? { type: elab.metas.show(t) } : {}), ...(error ? { error } : {}), locked: !!w.locked,
    });
  }
  return { byId, order, wires, errors };
}
