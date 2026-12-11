// The Problems panel's content: a status line, the sockets still to wire with
// the job inputs that can feed them, and the checker's other errors, each
// with where it sits on the board. No DOM here; interact/problems.ts draws it.
import { zoneLabels } from '../../campaign/container-implementations.mjs';
import { alphaEqual } from '../../core/alpha-equal.ts';
import { implicitInfo } from '../../core/lean.ts';
import { shownNames } from '../../campaign/names.mjs';
import { takesType } from '../values.ts';
import { armLabel, blockLabel, shownName } from '../../core/notation.ts';
import type { Implementation } from '../../campaign/container-implementations.mjs';
import type { Core } from '../../core/checker.ts';
import type { Term } from '../../core/terms.ts';
import { boardDeclaration, sortWords } from '../elaborate.ts';
import { named } from './canvas/parts.ts';
import { askedNow, isGapError } from '../elaborate.ts';
import type { BoardAnalysis, ElabError, SocketInfo } from '../elaborate.ts';
import { lambdaWord, outletScope, portKey, rootOf, samePort, socketScope, zonesBetween } from '../graph.ts';
import type { Machine, Node, NodeId, Outlet, Socket, Wire, WireId } from '../graph.ts';
import { layerOf, portLayer } from './layers.ts';
import type { Layers } from './layers.ts';
import type { Game } from './state.ts';

// At most this many sockets are listed; the rest are counted.
export const MISSING_SHOWN = 6;

// Where pressing an entry goes: the socket, block, or wire, and its layer.
export type Target =
  | { kind: 'socket'; node: NodeId; socket: Socket; layer: number }
  | { kind: 'node'; node: NodeId; layer: number }
  | { kind: 'wire'; wire: WireId; layer: number };

// A job input that can feed a missing socket. `layer` is where it enters.
export interface Source { name: string; outlet: Outlet; layer: number }

export type Entry =
  | {
    kind: 'gap'; text: string; target: Target; sources: Source[];
    required: boolean; blueprint: boolean;
  }
  // `beside` is the socket or block the board shows the text next to.
  | { kind: 'error'; text: string; target?: Target; beside?: { node: NodeId; socket?: Socket } };

export type Status = 'unfinished' | 'invalid' | 'layers' | 'unproved' | 'solved';
export const STATUS_TEXT: Record<Status, string> = {
  unfinished: 'Still to pipe',
  invalid: 'The board has an error',
  layers: 'Your board has pipes between layers',
  unproved: 'Your board checks, but does not prove the target',
  solved: '✓ Level solved',
};

export interface ProblemList { status: Status; entries: Entry[]; unlisted: number }

export interface ProblemInput {
  core: Core;
  machine: Machine;
  analysis: BoardAnalysis;
  problems: ElabError[];
  layers: Layers;
  wireLayers: Map<WireId, number>;
  solved: boolean;
  blueprintAllowed: boolean;
  // The job's map and bind implementations, by name: their container
  // argument is the zone's container socket.
  containers?: ReadonlyMap<string, Implementation>;
  zoneNames?: ReadonlyMap<string, string>; // the palette's, by implementation
  cramped?: ReadonlySet<NodeId>; // Matches too small to show their arms
  // The job's inputs in order: whether the board writes the name, and whether it takes a type.
  inputs?: { shown: boolean; type: boolean }[];
}

// What a problem calls a block, as the palette lists it.
const armName = (ctor: string) => `the ${armLabel(ctor)} case`;
function blockName(n: Node, s: Socket, zones?: ReadonlyMap<string, string>): string {
  switch (n.kind) {
    case 'machine': return s.kind === 'result' ? 'the output' : 'the target';
    case 'arm': return armName(n.ctor);
    case 'const': {
      const zone = !n.locked && zones?.get(shownName(n.name));
      if (zone) return zone;
      return blockLabel(n.name);
    }
    case 'lambda': return `the ${lambdaWord(n.blueprint)}`;
    default: return { self: 'Self', build: 'Build', match: 'Match', pi: 'Π', sort: 'Type', arrow: '→' }[n.kind];
  }
}
// A name ending in s takes only the apostrophe: `both sides’ input`.
const possessive = (name: string) => name.endsWith('s') ? `${name}’` : `${name}’s`;
// Capitalizes `the`, leaving block names such as Π as the board writes them.
const capital = (s: string) => s.startsWith('the ') ? `The${s.slice(3)}` : s;

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth'];

// A declaration's inputs, with which of them take a type or a claim.
function inputsOf(t: Term): { name: string; type: boolean }[] {
  const out: { name: string; type: boolean }[] = [];
  for (; t.tag === 'pi'; t = t.body) out.push({ name: t.v.hint, type: t.domain.tag === 'sort' });
  return out;
}

function socketName(core: Core, machine: Machine, containers: ReadonlyMap<string, Implementation>, n: Node, s: Socket, inputs?: ProblemInput['inputs']): string {
  switch (s.kind) {
    case 'arg': {
      const zone = n.kind === 'const' ? containers.get(n.name) : undefined;
      if (zone && s.index === (zone.first ? 2 : 3)) return 'container';
      if (n.kind === 'self') {
        const name = rootOf(machine)?.ports[s.index]?.name;
        // The board names an input only where the level shows its name.
        const own = inputs?.[s.index];
        if (own && !own.shown && inputs) {
          const same = inputs.filter((d) => d.type === own.type), at = same.indexOf(own);
          if (own.type) return same.length > 1 ? `${ORDINALS[at]} type input` : 'type input';
          return same.length > 1 ? (ORDINALS[at] ? `${ORDINALS[at]} input` : `input ${at + 1}`) : 'input';
        }
        if (name) return `input \`${name}\``;
      }
      const skip = n.kind === 'const' ? implicitInfo(core, n.name)?.skip ?? 0 : 0;
      const all = n.kind === 'const' ? inputsOf(boardDeclaration(core, n.name).type).slice(0, n.applyCount) : [];
      if (s.index < skip) {
        const types = all.filter((b) => b.type), hidden = all[s.index];
        if (!hidden?.type) return hidden ? `input \`${hidden.name}\`` : `hidden input ${s.index + 1}`;
        return types.length > 1 ? `${ORDINALS[types.indexOf(hidden)]} type input` : 'type input';
      }
      // Type inputs stand apart on the board: they go by name, and the others
      // are counted without them.
      const binders = all.slice(skip);
      const own = binders[s.index - skip];
      // A type input named by one letter shows no name on the board.
      if (own?.type && binders.length > 1) {
        const types = binders.filter((b) => b.type);
        return [...own.name].length > 1 ? `input \`${own.name}\`` : types.length > 1 ? `${ORDINALS[types.indexOf(own)]} type input` : 'type input';
      }
      // An input the block's other types mention has its name on the board.
      const shown = own && !own.type && n.kind === 'const' ? named(boardDeclaration(core, n.name).type)[s.index] : '';
      if (shown) return `input \`${shown}\``;
      const items = binders.filter((b) => !b.type);
      const i = own ? items.indexOf(own) : s.index - skip;
      if (own && (own.type || items.length === 1)) return 'input';
      return ORDINALS[i] ? `${ORDINALS[i]} input` : `input ${i + 1}`;
    }
    case 'type': case 'gap': {
      const ports = 'ports' in n ? n.ports : [];
      const i = ports.findIndex((d) => d.id === s.port);
      const name = ports[i]?.name || `input ${i + 1}`;
      return s.kind === 'type' ? `type of ${name}` : name;
    }
    case 'index': return `index ${s.index + 1}`;
    case 'domain': return 'from';
    case 'codomain': return 'to';
    case 'fn': return 'function';
    case 'scrutinee': return 'value';
    case 'motive': return 'result type';
    case 'result': return 'result';
    case 'resultType': return 'result type';
  }
}

function scopeMessage(input: ProblemInput, nodes: ReadonlyMap<NodeId, Node>, root: NodeId, wire: Wire): string | undefined {
  const from = nodes.get(wire.from.node), to = nodes.get(wire.to.node);
  if (!from || !to) return;
  const socket = wire.to.port;
  const source = zonesBetween(nodes, outletScope(nodes, from, wire.from.port), root);
  const dest = zonesBetween(nodes, socketScope(to, socket), root);
  if (!source || !dest) return;
  const left = source.filter(id => !dest.includes(id)).map(id => nodes.get(id)!);
  const arm = left.findLast(n => n.kind === 'arm');
  const zone = arm ?? left.at(-1);
  if (!zone) return;

  const destArm = dest.map(id => nodes.get(id)).findLast(n => n?.kind === 'arm');
  const location = destArm?.kind === 'arm' && destArm !== to ? ` in ${armName(destArm.ctor)}` : '';
  const feeds = `cannot feed ${destination(input, to, socket)}${location}`;
  if (arm?.kind === 'arm') return `A pipe from ${armName(arm.ctor)} ${feeds}: what it carries exists only inside its own case.`;
  const word = zone.kind === 'lambda' ? lambdaWord(zone.blueprint) : 'zone';
  const name = zone.kind === 'lambda' ? word : `${blockName(zone, socket)} zone`;
  return `A pipe from inside a ${name} ${feeds}: what it carries exists only inside that ${word}. Only the ${word}’s own result leaves it.`;
}

type Naming = Pick<ProblemInput, 'core' | 'machine' | 'containers' | 'zoneNames' | 'analysis' | 'inputs'>;

// Why a block cannot feed a socket on another layer: what the socket takes and
// where, and where the block stands, with what it gives if that would not do
// either. Nothing for a wire from an input, or between parts not on the board.
export function layerRefusal(input: Naming, { from, to }: Pick<Wire, 'from' | 'to'>,
  layers: Layers, movable: boolean): string | undefined {
  const { machine, analysis } = input, { metas } = analysis;
  const source = machine.nodes.find((n) => n.id === from.node), target = machine.nodes.find((n) => n.id === to.node);
  const socket = analysis.sockets.get(to.node)?.find((s) => samePort(s.socket, to.port));
  if (from.port.kind !== 'out' || !source || !target) return;
  const a = portLayer(layers, from.node, from.port), b = portLayer(layers, to.node, to.port);
  const given = analysis.outlets.get(from.node)?.find((o) => samePort(o.outlet, from.port))?.type;
  const show = (t: typeof given) => {
    const label = t && metas.show(metas.instantiate(t));
    return label === '?' ? undefined : label;
  };
  const wanted = show(socket?.expected);
  const fits = !given || !socket?.expected || metas.mayUnify([given, socket.expected]);
  const needs = wanted ? `${capital(destination(input, target, to.port, true))} needs ${wants(analysis, socket!.expected!, wanted)} on layer ${b}`
    : `${capital(destination(input, target, to.port))} is on layer ${b}`;
  const name = blockName(source, to.port, input.zoneNames);
  const stands = !fits && show(given) ? `${capital(name)} gives ${sortWords(show(given)!) ?? show(given)}, on layer ${a}` : `${capital(name)} is on layer ${a}`;
  // Shown as plain text, so without the marks around names.
  return `${needs}. ${stands}${fits && movable ? `; ${a < b ? 'raise' : 'lower'} it first` : ''}`.replaceAll('`', '');
}

// A `?` left in a type is settled by what the player pipes.
const partly = (wanted: string, label: string) => label === '? = ?' ? 'an equality'
  : label.includes('?') ? `${wanted}; what you pipe sets ${label.indexOf('?') < label.lastIndexOf('?') ? 'each' : 'the'} \`?\`` : wanted;

// A bare type letter does not read as something to wire: `needs a value of type α`.
function wants({ metas }: BoardAnalysis, expected: Term, label: string): string {
  const t = metas.instantiate(expected);
  const of = t.tag === 'var' ? metas.types.get(t) : undefined;
  const data = of && metas.whnf(of);
  return sortWords(label) ?? (data?.tag === 'sort' && data.level === 1 ? `a value of type \`${label}\`` : `\`${label}\``);
}

// The socket a problem names: `Build's input 1`, `the output`. With `typed`, the
// type follows and tells an unnamed input apart, as on the board, which numbers no inputs.
function destination(input: Naming, n: Node, s: Socket, typed = false): string {
  if (n.kind === 'machine' && s.kind === 'result') return 'the output';
  // A Build's only input needs no number.
  const only = n.kind === 'build' && s.kind === 'arg' && input.analysis.sockets.get(n.id)?.filter((o) => o.socket.kind === 'arg').length === 1;
  const name = only ? 'input' : socketName(input.core, input.machine, input.containers ?? new Map(), n, s, input.inputs);
  const named = () => `${blockName(n, s, input.zoneNames)}${n.kind === 'arm' ? whichMatch(input, n) : ''}`;
  if ((n.kind === 'arm' && s.kind === 'result') || (typed && s.kind === 'arg' && /^(\w+ input|input|input \d+)$/.test(name))) return named();
  return `${possessive(named())} ${name}`;
}

// Where several Matches have an arm of this name, what the arm's own Match splits.
function whichMatch({ machine, analysis }: Naming, arm: Node & { kind: 'arm' }): string {
  if (!machine.nodes.some((n) => n.kind === 'arm' && n.ctor === arm.ctor && n.match !== arm.match)) return '';
  const wire = machine.wires.find((w) => w.to.node === arm.match && w.to.port.kind === 'scrutinee');
  const type = wire && analysis.outlets.get(wire.from.node)?.find((o) => samePort(o.outlet, wire.from.port))?.type;
  const label = type && analysis.metas.show(analysis.metas.instantiate(type));
  return label && label !== '?' ? ` of the Match on ${label}` : '';
}

// One of several sockets of a type: by the name its plug shows, else by position.
function twinName(input: Naming, n: Node, s: Socket & { kind: 'arg' }): string {
  const name = n.kind === 'const' ? named(boardDeclaration(input.core, n.name).type)[s.index] : '';
  return [...name].length > 1 ? `${possessive(blockName(n, s, input.zoneNames))} input \`${name}\`` : destination(input, n, s);
}

// The socket's type for the message, with `?` for what is not known yet;
// none when nothing is known or the socket takes a type.
function typeLabel(analysis: BoardAnalysis, info: SocketInfo): string | undefined {
  const t = info.expected && analysis.metas.instantiate(info.expected);
  if (!t || TYPE_SOCKETS.has(info.socket.kind)) return undefined;
  const label = analysis.metas.show(t);
  return label === '?' ? undefined : label;
}
const TYPE_SOCKETS = new Set<Socket['kind']>(['type', 'resultType', 'domain', 'codomain', 'motive', 'index']);

// Plumbing sockets: types, motives and indices, which inference usually fills.
const plumbing = (s: Socket) => s.kind === 'type' || s.kind === 'resultType' || s.kind === 'motive' || s.kind === 'index';

export function problemList(input: ProblemInput): ProblemList {
  const { core, machine, analysis, problems, layers, wireLayers } = input;
  const nodes = new Map(machine.nodes.map((n) => [n.id, n]));
  const root = rootOf(machine);

  // Sockets to wire come first: an unwired socket often causes the errors
  // below it, which clear once it is wired. Only the first step is listed.
  // Nothing is asked of what the board does not show.
  const hidden = (id: NodeId): boolean => {
    const n = nodes.get(id);
    if (!n || n.kind === 'machine') return false;
    return n.kind === 'arm' ? !!input.cramped?.has(n.match) || hidden(n.match) : hidden(n.zone);
  };
  const missing: { n: Node; info: SocketInfo }[] = [];
  const reported = new Set<string>();
  for (const p of problems) {
    const { at } = p;
    if (!isGapError(p) || at.kind !== 'socket') continue;
    const n = nodes.get(at.node);
    const info = analysis.sockets.get(at.node)?.find((s) => samePort(s.socket, at.socket));
    const key = `${at.node}/${portKey(at.socket)}`;
    if (!n || !info?.missing || reported.has(key) || hidden(n.id)) continue;
    reported.add(key);
    missing.push({ n, info });
  }
  const listed = askedNow(analysis, missing.map((m) => ({ ...m, node: m.n.id })));

  const inputs = root ? root.ports.map((d) => {
    const outlet: Outlet = { kind: 'port', port: d.id };
    const info = analysis.outlets.get(root.id)?.find((o) => samePort(o.outlet, outlet));
    return { name: d.name, outlet, type: info?.type, value: info?.value, layer: portLayer(layers, root.id, outlet) };
  }) : [];

  // Whether a Match around the block splits job input `index`, so that only
  // what the arm hands out is smaller.
  const recursesOn = (n: Node, index: number): boolean => {
    const from = (end: Wire['from']): number => {
      const source = nodes.get(end.node);
      if (source?.kind === 'machine' && end.port.kind === 'port') {
        const { port } = end.port;
        return source.ports.findIndex((d) => d.id === port);
      }
      return source?.kind === 'arm' ? split(source) : -1;
    };
    const split = (arm: Node): number => {
      const wire = arm.kind === 'arm' && machine.wires.find((w) => w.to.node === arm.match && w.to.port.kind === 'scrutinee');
      return wire ? from(wire.from) : -1;
    };
    return armsAround(n).some((arm) => split(arm) === index);
  };
  const armsAround = (n: Node): Node[] => {
    const arms: Node[] = [];
    for (let z = n.kind === 'machine' ? undefined : nodes.get(n.kind === 'arm' ? n.match : n.zone); z && z.kind !== 'machine';
      z = nodes.get(z.kind === 'arm' ? z.match : z.zone)) {
      if (z.kind === 'arm') arms.push(z);
    }
    return arms;
  };

  const entries: Entry[] = listed.slice(0, MISSING_SHOWN).map(({ n, info }) => {
    const s = info.socket;
    const layer = portLayer(layers, n.id, s);
    const required = s.kind === 'arg' && !info.inferable;
    const type = typeLabel(analysis, info);
    // The type when it is known, which is what a player matches against;
    // otherwise which socket. Both, where the block takes the type twice.
    const hiddenArgs = n.kind === 'const' ? implicitInfo(core, n.name)?.skip ?? 0 : 0;
    const twin = s.kind === 'arg' && analysis.sockets.get(n.id)!.some((o) => o.socket.kind === 'arg'
      && o.socket.index !== s.index && o.socket.index >= hiddenArgs && typeLabel(analysis, o) === type);
    // Without a type to go by: a raised input has its name on the board, and
    // one alone on the block's own layer needs no number to be found.
    const unnamed = () => {
      if (n.kind !== 'const' || s.kind !== 'arg' || s.index < hiddenArgs) return destination(input, n, s);
      const base = layerOf(layers, n.id), name = named(boardDeclaration(core, n.name).type)[s.index];
      if (layer > base && name) return `${possessive(blockName(n, s, input.zoneNames))} input \`${name}\``;
      const alone = !analysis.sockets.get(n.id)!.some((o) => o.socket.kind === 'arg'
        && o.socket.index !== s.index && portLayer(layers, n.id, o.socket) === layer);
      return layer === base && alone ? blockName(n, s, input.zoneNames) : destination(input, n, s);
    };
    const text = s.kind === 'scrutinee' && type === undefined ? 'Match needs a value to split'
      : type !== undefined ? `${capital(twin ? twinName(input, n, s as Socket & { kind: 'arg' }) : destination(input, n, s, true))} needs ${partly(wants(analysis, info.expected!, type), type)}`
      : `${capital(unnamed())} needs a pipe`;
    // Job inputs of the socket's type that enter on a higher layer, where
    // they are easy to miss. Not one an arm around the socket has split
    // apart, and none for the input Self recurses on.
    const known = type !== undefined && !analysis.metas.hasMeta(info.expected!);
    const fits = (type: Term | undefined) => !!type && !analysis.metas.hasMeta(type)
      && alphaEqual(analysis.metas.instantiate(type), analysis.metas.instantiate(info.expected!));
    const replaced = (value: Term | undefined) => value?.tag === 'var'
      && armsAround(n).some((arm) => analysis.refinements.get(arm.id)?.has(value));
    const sources: Source[] = !root?.locked || !known || plumbing(s) || (n.kind === 'self' && s.kind === 'arg' && recursesOn(n, s.index)) ? []
      : inputs.flatMap((x) => fits(x.type) && x.layer > layer && !replaced(x.value)
        ? [{ name: x.name, outlet: x.outlet, layer: x.layer }] : []);
    const blueprint = input.blueprintAllowed && n.kind === 'lambda' && s.kind === 'gap' && !n.blueprint;
    return { kind: 'gap', text, target: { kind: 'socket', node: n.id, socket: s, layer }, sources, required, blueprint };
  });

  // Sockets that read alike share a line, which goes to the first of them.
  const alike = new Map<string, number>();
  for (const e of entries) alike.set(e.text, (alike.get(e.text) ?? 0) + 1);
  for (const [text, count] of alike) {
    if (count === 1) continue;
    const [first, ...rest] = entries.filter((e) => e.text === text);
    for (const e of rest) entries.splice(entries.indexOf(e), 1);
    first.text = `${text} ×${count}`;
  }

  for (const id of input.cramped ?? []) entries.push({ kind: 'error', text: 'Match is too small to show its cases', target: { kind: 'node', node: id, layer: layerOf(layers, id) } });

  for (const p of problems) {
    if (isGapError(p)) continue;
    const at = p.at;
    const target: Target | undefined =
      at.kind === 'wire' ? { kind: 'wire', wire: at.wire, layer: wireLayers.get(at.wire) ?? 0 }
      : at.kind === 'socket' ? { kind: 'socket', node: at.node, socket: at.socket, layer: portLayer(layers, at.node, at.socket) }
      : at.kind === 'node' ? { kind: 'node', node: at.node, layer: layerOf(layers, at.node) }
      : undefined;
    const wire = p.code === 'wire-scope' && at.kind === 'wire' && machine.wires.find(w => w.id === at.wire);
    const beside = at.kind === 'wire' ? machine.wires.find(w => w.id === at.wire)?.to
      : at.kind === 'socket' ? { node: at.node, port: at.socket } : undefined;
    const block = at.kind === 'node' ? { node: at.node } : undefined;
    let text = wire && root ? scopeMessage(input, nodes, root.id, wire) ?? p.message : p.message;
    // The checker's words for a recursion that does not shrink.
    if (text.includes('smaller constructor field')) text = 'Self would run forever: none of its inputs is a smaller part that a Match case hands out';
    const to = beside && nodes.get(beside.node);
    // The checker says `This input`; a player needs to know which.
    if (to) text = text.replace(/^This input/, () => capital(destination(input, to, beside.port)));
    entries.push({ kind: 'error', text, target, ...(beside ? { beside: { node: beside.node, socket: beside.port } } : block ? { beside: block } : {}) });
  }

  const status: Status = problems.some(p => !isGapError(p) && p.code !== 'layer') ? 'invalid' : problems.some(p => p.code === 'layer') ? 'layers' : missing.length ? 'unfinished' : input.solved ? 'solved' : 'unproved';
  return { status, entries, unlisted: Math.max(0, listed.length - MISSING_SHOWN) };
}

function jobInputs({ shift, i, job }: Game): ProblemInput['inputs'] {
  const shown = shownNames(job.statement, job.showNames);
  return shift.boardTerms(i, job.statement, '_').docks.map((d) => ({ shown: shown.has(d.name), type: takesType(d.type) }));
}

export function gameProblems(game: Game): ProblemList {
  const { problems } = game;
  const { analysis } = game.result.machines.at(-1)!;
  return problemList({
    core: game.result.core, machine: game.machine, analysis, problems,
    layers: game.layers, wireLayers: new Map(game.machine.wires.map((w) => [w.id, portLayer(game.layers, w.from.node, w.from.port)])),
    solved: game.solved, blueprintAllowed: !!game.job.allows.blueprint,
    containers: new Map(Object.values(game.shift.zones[game.i]).flat().map((z) => [z.name, z])),
    zoneNames: zoneLabels(game.shift.zones[game.i]),
    inputs: jobInputs(game),
    cramped: new Set((game.scene.full ?? game.scene).nodes.flatMap((v) => v.cramped ? [v.id] : [])),
  });
}
