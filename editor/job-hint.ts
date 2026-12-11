// Find a step along the reference proof without replacing the player's work.
import { blockLabel, numeral } from '../core/notation.ts';
import type { Implementation } from '../campaign/container-implementations.mjs';
import { addBlock, addPort, addWire, fresh, freshName, moveNode, renamePort, stepNumber, toggleCap } from './edit.ts';
import type { Template } from './edit.ts';
import type { BoardAnalysis } from './elaborate.ts';
import { endKey, isAbstracted, isZone, lambdaTitle, portKey, rootOf, samePort } from './graph.ts';
import type { End, Machine, Node, NodeId, Outlet, Port, Socket, Wire } from './graph.ts';

type Block = Exclude<Node, { kind: 'machine' | 'arm' }>;
export type HintStep =
  | { kind: 'output'; to: End<Socket>; stray?: Stray }
  | { kind: 'socket'; to: End<Socket>; stray?: Stray }
  | { kind: 'wire'; from: End<Outlet>; to: End<Socket> }
  | { kind: 'block'; ref: Block; zone: NodeId; reuse?: NodeId; container?: Container; feeds?: End<Socket> }
  | { kind: 'number'; node: NodeId; delta: -1 | 1 }
  | { kind: 'trim-build'; node: NodeId }
  | { kind: 'dock'; node: NodeId; name: string; abstracted: boolean }
  | { kind: 'blueprint'; node: NodeId; ref: Node; sockets: Socket[] };

const nodesOf = (m: Machine) => new Map(m.nodes.map(n => [n.id, n]));
const parent = (n: Node) => n.kind === 'arm' ? n.match : n.kind === 'machine' ? undefined : n.zone;
const caps = (n: Node) => 'blueprint' in n ? n.blueprint?.abstract ?? [] : [];

// A zone's port IDs can change, but their order survives renames and automatic arm creation.
function translate<P extends Port>(p: P, from: Node, to: Node): P | undefined {
  if (!('port' in p)) return p;
  if (!isZone(from) || !isZone(to)) return undefined;
  const port = to.ports[from.ports.findIndex(d => d.id === p.port)];
  return port && { ...p, port: port.id };
}

function samePart(n: Node, r: Node, tune = false) {
  if (n.kind !== r.kind) return false;
  if (n.kind === 'const' && r.kind === 'const' && n.name !== r.name &&
      !(tune && numeral(n.name) && numeral(r.name))) return false;
  if (n.kind === 'sort' && r.kind === 'sort' && n.level !== r.level) return false;
  if (n.kind === 'arm' && r.kind === 'arm' && n.ctor !== r.ctor) return false;
  if (n.kind === 'build' && r.kind === 'build' && n.applyCount != null && n.applyCount !== r.applyCount &&
      !(tune && r.applyCount != null && r.applyCount < n.applyCount)) return false;
  if (isZone(n) && isZone(r) && (n.kind === 'lambda' || n.kind === 'pi' ? n.ports.length > r.ports.length : n.ports.length !== r.ports.length)) return false;
  return caps(n).every(({ socket }) => {
    const s = translate(socket, n, r);
    return s && isAbstracted(r, s);
  });
}

function correspondence(board: Machine, ref: Machine, loose: ReadonlySet<NodeId>, tunable?: ReadonlySet<NodeId>) {
  const live = nodesOf(board), target = nodesOf(ref);
  const parts = board.nodes.filter(n => !n.locked && n.kind !== 'machine');
  const mapping = new Map(board.nodes.filter(n => n.locked || n.kind === 'machine').map(n => [n.id, n.id]));
  const used = new Set(mapping.values());
  const into = new Map(ref.wires.map(w => [endKey(w.to), w.from]));
  const candidates = new Map(parts.map(n => [n.id, ref.nodes.filter(r => !r.locked && samePart(n, r, tunable?.has(n.id)))]));
  function mapEnd<P extends Port>({ node, port }: End<P>): End<P> | undefined {
    const r = target.get(mapping.get(node)!);
    const p = r && translate(port, live.get(node)!, r);
    return r && p && { node: r.id, port: p };
  }
  const consistent = () => board.wires.every(({ from, to }) => {
    if (!mapping.has(from.node) || !mapping.has(to.node)) return true;
    const a = mapEnd(from), b = mapEnd(to);
    const expected = b && into.get(endKey(b));
    return a && expected && endKey(expected) === endKey(a);
  });
  let budget = 2000;
  function search(left: Node[]): boolean {
    if (!left.length) return consistent();
    if (--budget < 0) return false;
    // Map parents first, then the parts with the fewest options. Wires break ties between identical parts.
    const ready = left.filter(n => mapping.has(parent(n)!)).map(n => ({ n, options: candidates.get(n.id)!
      .filter(r => parent(r) === mapping.get(parent(n)!) && !used.has(r.id)) }));
    ready.sort((a, b) => Number(loose.has(a.n.id)) - Number(loose.has(b.n.id)) || a.options.length - b.options.length);
    if (!ready.length) return false;
    const [{ n, options }] = ready;
    const rest = left.filter(p => p !== n);
    for (const r of options) {
      mapping.set(n.id, r.id);
      used.add(r.id);
      if (consistent() && search(rest)) return true;
      mapping.delete(n.id);
      used.delete(r.id);
    }
    return loose.has(n.id) && search(rest);
  }
  if (search(parts)) return { mapped: new Map([...mapping].map(([n, r]) => [r, live.get(n)!])),
    spare: parts.filter(n => loose.has(n.id) && !mapping.has(n.id)) };
}

// Only wired starter Builds are eligible; matching still checks all pipes and caps.
function trimmableBuilds(board: Machine, starter: Machine) {
  const fed = (m: Machine, id: NodeId) => m.wires.some(w => w.to.port.kind === 'fn' && w.to.node === id);
  return board.nodes.filter(n => n.kind === 'build' && n.applyCount != null && fed(board, n.id) && fed(starter, n.id) &&
    starter.nodes.some(s => s.id === n.id && s.kind === 'build' && s.applyCount != null && s.applyCount >= n.applyCount!)).map(n => n.id);
}

// The supplied parts by reference ID. Filling a hole can renumber everything
// after it, and starting Numbers and Builds can be adjusted in place.
export function starterParts(start: Machine, ref: Machine) {
  const numbers = start.nodes.filter(n => n.kind === 'const' && numeral(n.name)).map(n => n.id);
  return correspondence(start, ref, new Set(), new Set([...numbers, ...trimmableBuilds(start, start)]))?.mapped;
}

// What keeps the board off the reference path: one wire, else one block. With
// neither, the reference wires the board differently as a whole.
export type Stray = { wire?: Wire; node?: NodeId };

function strayPart(board: Machine, ref: Machine, loose: ReadonlySet<NodeId>): Stray {
  for (const wire of board.wires) {
    if (!wire.locked && correspondence({ ...board, wires: board.wires.filter(w => w !== wire) }, ref, loose)) return { wire };
  }
  const blocks = board.nodes.filter(n => !n.locked && n.kind !== 'machine' && n.kind !== 'arm');
  for (const { id } of blocks) {
    const gone = new Set([id]);
    // Parents come before what they hold, whatever the order of the nodes.
    for (let size = 0; size < gone.size;) {
      size = gone.size;
      for (const n of board.nodes) if (gone.has(parent(n)!)) gone.add(n.id);
    }
    const without = { ...board, nodes: board.nodes.filter(n => !gone.has(n.id)),
      wires: board.wires.filter(w => !gone.has(w.from.node) && !gone.has(w.to.node)) };
    if (correspondence(without, ref, loose)) return { node: id };
  }
  return { node: blocks.find(n => !ref.nodes.some(r => samePart(n, r)))?.id };
}

type Container = Extract<Template, { kind: 'map' | 'bind' }>;
export interface HintOptions {
  starter?: Machine;
  numerals?: boolean;
  moved?: ReadonlySet<NodeId>;
  unseen?: ReadonlySet<string>; // reference wires the board does not show
  zones?: Partial<Record<'map' | 'bind', Implementation[]>>;
}

export function nextJobHint(board: Machine, ref: Machine, analysis: Pick<BoardAnalysis, 'sockets'>,
  { starter, numerals, moved, zones, unseen }: HintOptions = {}): HintStep {
  const output = { kind: 'output', to: { node: rootOf(board)!.id, port: { kind: 'result' } } } as const;
  const into = new Set(board.wires.map(w => endKey(w.to)));
  const start = starter && nodesOf(starter);
  const loose = new Set(board.nodes.filter(n => {
    const s = start?.get(n.id);
    return s && !moved?.has(n.id) && samePart(n, s) && samePart(s, n) && parent(s) === parent(n) &&
      !board.wires.some(w => w.from.node === n.id || w.to.node === n.id) && !board.nodes.some(p => parent(p) === n.id);
  }).map(n => n.id));
  let match = correspondence(board, ref, loose);
  if (!match && starter) {
    // Only wired starter parts can be adjusted in place.
    const sources = (m: Machine) => new Set(m.wires.map(w => w.from.node));
    const before = sources(starter), now = sources(board);
    const numbers = numerals ? starter.nodes.filter(n => n.kind === 'const' && numeral(n.name) &&
      before.has(n.id) && now.has(n.id) && board.nodes.some(live => live.id === n.id && live.kind === 'const'))
      .map(n => n.id) : [];
    const tunable = new Set([...numbers, ...trimmableBuilds(board, starter)]);
    if (tunable.size) match = correspondence(board, ref, loose, tunable);
  }
  if (!match) {
    // Off the reference path, use the checker to point out an opening but don't edit anything.
    const stray = strayPart(board, ref, loose);
    for (const [node, infos] of analysis.sockets) for (const info of infos) {
      const to = { node, port: info.socket };
      if (info.missing && endKey(to) !== endKey(output.to) && !into.has(endKey(to))) return { kind: 'socket', to, stray };
    }
    return { ...output, stray };
  }
  const { mapped, spare } = match;
  const nodes = nodesOf(ref);
  const incoming = Map.groupBy(ref.wires.filter(w => !w.locked && !unseen?.has(w.id)), w => w.to.node);
  const visiting = new Set<NodeId>();
  function container(r: Node): Container | undefined {
    if (r.kind !== 'const') return;
    for (const kind of ['map', 'bind'] as const) {
      const impl = zones?.[kind]?.find(i => i.name === r.name);
      if (!impl) continue;
      const fn = incoming.get(r.id)?.find(w => w.to.port.kind === 'arg' && w.to.port.index === (impl.first ? 3 : 2));
      const lambda = fn?.from.port.kind === 'out' && nodes.get(fn.from.node);
      if (lambda && lambda.kind === 'lambda' && lambda.ports.length === 1 && lambda.zone === r.zone && caps(lambda).length === 1)
        return { kind, impl };
    }
  }
  function end<P extends Port>(e: End<P>): End<P> | undefined {
    const n = mapped.get(e.node);
    const p = n && translate(e.port, nodes.get(e.node)!, n);
    return n && p && { node: n.id, port: p };
  }
  function blueprint(r: Node, n: Node): HintStep | undefined {
    const sockets = caps(r).flatMap(({ socket }) => {
      const p = translate(socket, r, n);
      return p && !isAbstracted(n, p) ? [p] : [];
    });
    if (sockets.length) return { kind: 'blueprint', ref: r, node: n.id, sockets };
  }
  function scaffold(id: NodeId): HintStep | undefined {
    const r = nodes.get(id)!, n = mapped.get(id);
    if (!n) {
      if (r.kind === 'arm' || r.kind === 'machine' || !mapped.has(r.zone)) return output;
      const reuse = spare.find(p => samePart(p, r))?.id;
      return { kind: 'block', ref: r, zone: mapped.get(r.zone)!.id, reuse, container: reuse ? undefined : container(r) };
    }
    if (r.kind === 'const' && n.kind === 'const' && n.name !== r.name && numeral(n.name) && numeral(r.name)) {
      return { kind: 'number', node: n.id, delta: BigInt(n.name) < BigInt(r.name) ? 1 : -1 };
    }
    if (r.kind === 'build' && n.kind === 'build' && r.applyCount != null && n.applyCount != null && n.applyCount > r.applyCount) {
      return { kind: 'trim-build', node: n.id };
    }
    if ((r.kind === 'lambda' || r.kind === 'pi') && isZone(n) && n.ports.length < r.ports.length) {
      const { id: port, name } = r.ports[n.ports.length];
      return { kind: 'dock', node: n.id, name, abstracted: isAbstracted(r, { kind: 'gap', port }) };
    }
    if (r.kind !== 'const') return blueprint(r, n);
  }
  function follow({ from, to }: Wire): HintStep | undefined {
    const r = nodes.get(from.node)!;
    const dest = end(to);
    // Import can make an inferred input explicit. Don't build its producer if the input is already filled.
    const info = dest && analysis.sockets.get(dest.node)?.find(s => samePort(dest.port, s.socket));
    if (info?.filled && !info.missing) return;
    // Wire λ's output first so the receiving socket can infer its input types.
    const lambda = r.kind === 'lambda' && from.port.kind === 'out';
    const step = from.port.kind === 'out' && (lambda ? scaffold(r.id) : visit(r.id));
    if (step) return step.kind === 'block' && step.ref.id === r.id && dest ? { ...step, feeds: dest } : step;
    const a = end(from), b = dest;
    if (!a || !b) return output;
    if (!into.has(endKey(b))) return { kind: 'wire', from: a, to: b };
    if (lambda) return visit(r.id);
  }
  function visit(id: NodeId): HintStep | undefined {
    const r = nodes.get(id)!;
    if (visiting.has(id) || r.locked) return;
    visiting.add(id);
    const step = scaffold(id);
    if (step) return step;
    const impl = container(r)?.impl;
    const first = (w: Wire) => ['fn', 'scrutinee'].includes(w.to.port.kind) || (r.kind === 'lambda' && w.to.port.kind === 'gap') ||
      (impl && w.to.port.kind === 'arg' && w.to.port.index === (impl.first ? 2 : 3));
    for (const w of [...(incoming.get(id) ?? [])].sort((a, b) => Number(first(b)) - Number(first(a)))) {
      const step = follow(w);
      if (step) return step;
    }
    if (r.kind === 'const') return blueprint(r, mapped.get(id)!);
    if (r.kind === 'match') {
      for (const arm of ref.nodes.filter(a => a.kind === 'arm' && a.match === id)) {
        const step = visit(arm.id);
        if (step) return step;
      }
    }
  }
  const result = incoming.get(rootOf(ref)!.id)?.find(w => w.to.port.kind === 'result');
  return (result && follow(result)) || output;
}

// What to say about a stray part, naming a block as the board does.
export function strayText(board: Machine, { wire, node }: Stray): string {
  if (wire) return 'Hints follow one solution, and it does not use this pipe. They go on once it is removed.';
  const n = board.nodes.find(n => n.id === node);
  return n ? `Hints follow one solution, and it has no “${partLabel(n)}” here. They go on once it is removed.` : 'Hints follow one solution, and this board is piped differently.';
}

export const partLabel = (n: Node): string => n.kind === 'const' ? blockLabel(n.name) : n.kind === 'sort' ? (n.level === 0 ? 'Prop' : 'Type')
  : n.kind === 'lambda' ? lambdaTitle(n.blueprint)
  : { pi: 'Π zone', match: 'Match', self: 'Self', build: 'Build', arrow: '→', machine: 'level', arm: 'arm' }[n.kind];

// The outlets that could feed an open socket, by `fits`, which must not
// change the board.
export function hintSources(board: Machine, to: End<Socket>, outlets: End<Outlet>[], fits: (from: End<Outlet>) => boolean): End<Outlet>[] {
  return hasWireInto(board, to) ? [] : outlets.filter(fits);
}

const hasWireInto = (m: Machine, to: End<Socket>) => m.wires.some(w => endKey(w.to) === endKey(to));

// A λ that only abstracts a constant's inputs in socket order can be made
// from that block instead, on jobs without the λ tool.
export function blockBlueprintReference(ref: Machine, starter: Machine): Machine {
  // Retain λ zones already wired into the authored starter, even when the palette cannot place them.
  const existing = correspondence(starter, ref, new Set(starter.nodes.filter(n => !starter.wires.some(w =>
    w.from.node === n.id || w.to.node === n.id)).map(n => n.id)))?.mapped;
  const m = structuredClone(ref);
  for (const zone of m.nodes) {
    if (zone.locked || zone.kind !== 'lambda' || !zone.ports.length || existing?.has(zone.id)) continue;
    if (!zone.ports.every(dock => isAbstracted(zone, { kind: 'gap', port: dock.id }))) continue;
    const inside = m.nodes.filter(n => parent(n) === zone.id);
    if (inside.some(n => n.kind !== 'const' && n.kind !== 'build' && n.kind !== 'sort')) continue;
    const incoming = m.wires.filter(w => w.to.node === zone.id);
    if (incoming.length !== 1 || incoming[0].to.port.kind !== 'result' || incoming[0].from.port.kind !== 'out') continue;
    const result = incoming[0];
    const block = inside.find(n => n.id === result.from.node);
    if (block?.kind !== 'const' || block.blueprint || m.wires.some(w => w.from.node === block.id && w !== result)) continue;
    const binds = m.wires.filter(w => w.from.node === zone.id && w.from.port.kind !== 'out');
    if (binds.length !== zone.ports.length) continue;
    const abstract = zone.ports.flatMap(dock => {
      const uses = binds.filter(w => w.from.port.kind === 'port' && w.from.port.port === dock.id);
      if (uses.length !== 1 || uses[0].to.node !== block.id || uses[0].to.port.kind !== 'arg') return [];
      return [{ socket: uses[0].to.port, name: dock.name }];
    });
    // A block abstracts in socket order, not in the order its inputs were capped.
    if (abstract.length !== binds.length || abstract.some((a, i) => i > 0 && a.socket.index <= abstract[i - 1].socket.index)) continue;
    block.blueprint = { abstract };
    for (const n of inside) if ('zone' in n) n.zone = zone.zone;
    m.nodes = m.nodes.filter(n => n !== zone);
    m.wires = m.wires.filter(w => w !== result && !binds.includes(w)).map(w =>
      w.from.node === zone.id ? { ...w, from: { node: block.id, port: { kind: 'out' } } } : w);
  }
  return m;
}

export type HintEdit = Exclude<HintStep, { kind: 'output' | 'socket' | 'trim-build' }>;

// Apply one step to the caller's edit copy, returning a refusal or the placed block.
export function applyJobHint(m: Machine, step: HintEdit): { error?: string; placed?: NodeId } {
  if (step.kind === 'number') return { error: stepNumber(m, step.node, step.delta) };
  if (step.kind === 'wire') {
    if (hasWireInto(m, step.to)) return { error: 'This input is already piped' };
    const wire = addWire(m, step.from, step.to);
    return typeof wire === 'string' ? { error: wire } : {};
  }
  if (step.kind === 'dock') {
    const name = freshName(m, step.name), port = addPort(m, step.node);
    if (typeof port === 'string') return { error: port };
    const error = renamePort(m, step.node, port.id, name);
    if (error) return { error };
    const n = m.nodes.find(n => n.id === step.node)!;
    const gap = { kind: 'gap', port: port.id } as const;
    if (!step.abstracted && isAbstracted(n, gap)) return { error: toggleCap(m, step.node, gap) };
    return {};
  }
  if (step.kind === 'blueprint') {
    const n = nodesOf(m).get(step.node);
    if (!n || n.locked || n.kind === 'machine' || n.kind === 'arm' || n.kind === 'sort' || n.kind === 'pi') return { error: 'This block cannot be made a blueprint' };
    if (m.wires.some(w => w.to.node === n.id && step.sockets.some(p => samePort(p, w.to.port)))) return { error: 'This input is already piped' };
    n.blueprint ??= { abstract: [] };
    for (const socket of step.sockets) {
      if (isAbstracted(n, socket)) continue;
      const name = 'port' in socket && isZone(n) ? n.ports.find(p => p.id === socket.port)?.name : undefined;
      n.blueprint.abstract.push({ socket, name: name ?? freshName(m, undefined, n.blueprint.abstract.map(a => a.name)) });
    }
    return {};
  }
  if (step.reuse) {
    const error = moveNode(m, step.reuse, step.zone);
    return error ? { error } : { placed: step.reuse };
  }
  if (step.container) return { placed: addBlock(m, step.container, step.zone)[0] };
  const n = structuredClone(step.ref);
  n.id = fresh(m, 'n'); n.zone = step.zone;
  if ('blueprint' in n) delete n.blueprint;
  if (isZone(n)) n.ports = [];
  m.nodes.push(n);
  if (isZone(n) && isZone(step.ref)) for (const d of step.ref.ports) {
    const name = freshName(m, d.name), port = addPort(m, n.id);
    if (typeof port === 'string') return { error: port };
    port.name = name;
  }
  if (n.kind === 'lambda') {
    const abstract = caps(step.ref).flatMap(({ socket }) => {
      const p = translate(socket, step.ref, n);
      const port = p?.kind === 'gap' && n.ports.find(d => d.id === p.port);
      return p && port ? [{ socket: p, name: port.name }] : [];
    });
    if (abstract.length) n.blueprint = { abstract };
  }
  return { placed: n.id };
}
