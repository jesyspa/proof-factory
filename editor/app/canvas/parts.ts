// What the board shows of each node, before geometry: its name, drawing
// style, and plugs with their labels, types, layers and state. Read from the
// board and its elaboration only.
import { armLabel, blockLabel, blockSymbol, shownName } from '../../../core/notation.ts';
import type { Core } from '../../../core/checker.ts';
import { app, constant, occurs, spine } from '../../../core/terms.ts';
import { implicitInfo } from '../../../core/lean.ts';
import type { Term, Var } from '../../../core/terms.ts';
import { askedNow, boardDeclaration } from '../../elaborate.ts';
import type { BoardAnalysis, ElabError } from '../../elaborate.ts';
import { abstractedName, fixedSockets, isAbstracted, isZone, lambdaTitle, portKey, provisionalArgs, rootOf, samePort, typedPort } from '../../graph.ts';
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
  folded?: boolean; // the fixed type is shown by the tag alone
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

// The inputs of the player's board whose names show: those a job declares,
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
  if (n.kind === 'build' && !fn) {
    for (let index = 0; index < provisionalArgs(n); index++) add({ kind: 'arg', index }, '');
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

// Whether the board has a name for a value: a variable, a constant, a numeral,
// or any type or claim, which is written out. Other values are workings.
function isNamed(elab: BoardAnalysis, core: Core, value: Term): boolean {
  const t = elab.metas.instantiate(value);
  if (elab.metas.hasMeta(t) || t.tag === 'lam') return false;
  if (t.tag === 'var' || t.tag === 'const' || t.tag === 'sort') return true;
  let [head, args] = spine(t);
  while (head.tag === 'const' && head.name === 'Nat.succ' && args.length === 1) [head, args] = spine(args[0]);
  if (head.tag === 'const' && head.name === 'Nat.zero') return true;
  try {
    const [h, a] = spine(t);
    if (h.tag === 'const' && (implicitInfo(core, h.name)?.skip ?? 0) >= a.length) return true;
    return core.whnf(core.infer(t, elab.metas.scope(t))).tag === 'sort';
  } catch { return false; }
}

// The labels of a block that applies a function: its signature's types, with
// each input the board names put in. The other inputs keep the signature's own
// names, and `referenced` says which of those some label writes. A type letter
// the board `taken` for its own gets a prime. A socket a flat board leaves out
// cannot show a name, so its input is written with whatever is known of it.
function signatureLabels(elab: BoardAnalysis, core: Core, n: Node, sockets: readonly PlugInfo[], taken: ReadonlySet<string>, flat: boolean) {
  const M = elab.metas;
  let type: Term | undefined = elab.signatures.get(n.id);
  if (n.kind === 'const') {
    try { type = boardDeclaration(core, n.name).type; } catch { /* unknown constant */ }
  }
  if (!type) return;
  const inputs: { plug: PlugInfo; name: string; domain: Term }[] = [];
  const caps: Var[] = [];
  for (const plug of sockets) {
    const socket = plug.socket!;
    if (socket.kind !== 'arg') continue;
    const binder: Term = M.whnf(type);
    if (binder.tag !== 'pi') break;
    const info = elab.sockets.get(n.id)?.find(s => samePort(s.socket, socket));
    const hidden = flat && plug.layer > 0;
    const value = plug.capped || plug.missing || plug.error ? undefined : info?.fed ?? info?.filled ?? (hidden ? info?.value : undefined);
    const written = !!value && (hidden ? !M.isUnsolved(M.instantiate(value)) : isNamed(elab, core, value));
    let name = (plug.capped && abstractedName(n, socket)) || binder.v.hint;
    if (!plug.capped && M.whnf(binder.domain).tag === 'sort') while (taken.has(name)) name += '′';
    // A marker stands for the name while printing, so that a use of it is told
    // from a board variable spelled alike, or from an argument left unwritten.
    const own = written ? undefined : M.local(`\u0001${inputs.length}\u0001`, binder.domain);
    if (own && plug.capped) caps.push(own);
    inputs.push({ plug, name, domain: binder.domain });
    type = M.instantiateBinder(binder, own ?? M.instantiate(value!));
  }
  const referenced = new Set<number>();
  const write = (t: Term) => M.show(t).replace(/\u0001(\d+)\u0001/g, (_, i) => {
    referenced.add(+i);
    return inputs[+i].name;
  });
  const domains = inputs.map(({ domain }) => write(domain));
  const out = write(caps.length ? M.pis(caps, type) : type);
  return { inputs, domains, out, referenced };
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

function isTool(elab: BoardAnalysis, core: Core, type: Term): boolean {
  try { return core.whnf(elab.metas.instantiate(type)).tag === 'pi'; } catch { return false; }
}

// A closed, locked input annotation needs only its label. Keep the graph for
// elaboration and saved boards, but leave its private work out of the picture.
function foldClosedInputTypes(machine: Machine, elab: BoardAnalysis, byId: Map<NodeId, PartInfo>, folded: Set<string>, errorAt: ReadonlyMap<string, string>) {
  const root = rootOf(machine);
  if (!root?.locked) return;
  const inputs = byId.get(root.id)!;
  const incoming = Map.groupBy(machine.wires, w => w.to.node);
  const children = Map.groupBy(machine.nodes, holderOf);
  for (const w of incoming.get(root.id) ?? []) {
    const to = w.to.port;
    if (!w.locked || to.kind !== 'type' || folded.has(w.id) || errorAt.has(`wire:${w.id}`)) continue;
    const socket = inputs.sockets.find(q => q.key === portKey(to));
    const outlet = elab.outlets.get(root.id)?.find(q => q.outlet.kind === 'port' && q.outlet.port === to.port);
    if (!socket || socket.error || !outlet?.type || elab.metas.hasMeta(outlet.type)) continue;
    const branch = new Set([w.from.node]);
    let closed = true;
    for (const id of branch) {
      const part = byId.get(id);
      if (id === root.id || !part?.locked || part.error || part.sockets.some(q => q.error || q.missing)) {
        closed = false;
        break;
      }
      if (part.holder !== undefined && part.holder !== root.id) branch.add(part.holder);
      for (const child of children.get(id) ?? []) branch.add(child.id);
      for (const wire of incoming.get(id) ?? []) {
        if (!wire.locked || errorAt.has(`wire:${wire.id}`)) closed = false;
        branch.add(wire.from.node);
      }
    }
    if (!closed || machine.wires.some(other => other !== w && branch.has(other.from.node) && !branch.has(other.to.node))) continue;
    socket.folded = true;
    folded.add(w.id);
    for (const id of branch) byId.delete(id);
    for (const id of branch) for (const wire of incoming.get(id) ?? []) folded.add(wire.id);
  }
}

export function readParts(machine: Machine, elab: BoardAnalysis, core: Core, problems: readonly ElabError[], layers: Layers, flat = false, zones: ReadonlyMap<string, string> = new Map(), declared: ReadonlyMap<string, readonly string[]> = new Map()): Parts {
  const own = shownInputs(machine, elab, declared.get(machine.name) ?? []);
  const taken = new Set(machine.nodes.flatMap((n) => isZone(n) ? n.ports.map((p) => p.name) : []));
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
    const zone = isZone(n), blueprint = 'blueprint' in n && !!n.blueprint;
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
      if (n.kind === 'lambda' || n.kind === 'pi') outs.push({ ...outletPlug(n, { kind: 'out' }, title(n)), bare: true });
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
      // The block's result type is not the type of the function on the sheet's edge.
      if (!blueprint) outs[0].typeSlot = true;
    }
    const labels = zone ? undefined : signatureLabels(elab, core, n, sockets, taken, flat);
    if (labels) {
      const jobs = declared.get(n.kind === 'const' ? shownName(n.name) : n.kind === 'self' ? machine.name : '') ?? [];
      for (const [i, { plug, name }] of labels.inputs.entries()) {
        if (labels.domains[i] !== '?') plug.type = labels.domains[i];
        // A name shows where a label writes it, and where a job declares it.
        plug.showName = plug.capped ? !!plug.label : labels.referenced.has(i) || plug.sort === undefined && jobs.includes(name);
        if (labels.referenced.has(i)) plug.label = name;
      }
      // An unwired “same” reads as the claim it proves (see elaboration).
      const claim = n.kind === 'const' && n.name === 'Eq.refl' && !sockets.some(q => q.wired) && !outs[0].type?.includes('?');
      if (!claim && labels.out !== '?') outs[0].type = labels.out;
    }
    // A theorem's block has no title: its output shows what it proves.
    const theorem = n.kind === 'const' && !zoned && isTheorem(core, n.name);
    byId.set(n.id, {
      id: n.id, node: n, shape: zone ? 'zone' : n.kind === 'match' ? 'match' : 'block', kind, title: n.kind === 'machine' ? machine.name : theorem ? '' : label,
      layer: layerOf(layers, n.id), holder: holderOf(n), sockets, outlets: outs,
      ...(n.kind === 'const' && !zoned && blockSymbol(n.name) ? { symbol: blockSymbol(n.name) } : {}),
      ...(n.kind === 'const' && !theorem && blockLabel(n.name) !== shownName(n.name) ? { lean: shownName(n.name) } : {}),
      blueprint, locked: 'locked' in n && !!n.locked,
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

  const folded = new Set<string>();
  if (!flat) foldClosedInputTypes(machine, elab, byId, folded, errorAt);
  // A locked sort literal used as a type annotation is already expressed by
  // the typed value's badge. Leave editable wires and actual sort operands visible.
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
