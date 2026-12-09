// A board as a job authors it: `start`, a term, with `startingBlocks` for the
// loose single blocks beside it, or all of it as wired `startingBlocks`. Whatever is written is opened again as the game
// opens a job, and kept only if it gives the same machine.
import { parseChapter } from '../campaign/schema.mjs';
import type { Chapter, Level, StartingBlock } from '../campaign/schema.mjs';
import { implicitInfo } from '../core/lean.ts';
import { Game, startMachine } from './app/state.ts';
import { syncArms } from './edit.ts';
import { isAbstracted, isZone, portKey, rootOf } from './graph.ts';
import type { End, Machine, Node, NodeId, Outlet, Socket, Zone, ZonePort } from './graph.ts';
import { Shift } from './level.ts';
import { socketLabel, wiredBlocks } from './wired-start.ts';

export type Start = Pick<Level, 'start' | 'startingBlocks'>;

function reader(m: Machine) {
  const byId = new Map(m.nodes.map((n) => [n.id, n]));
  const into = new Map(m.wires.map((w) => [`${w.to.node}|${portKey(w.to.port)}`, w.from]));
  const used = new Set(m.wires.filter((w) => w.from.port.kind === 'out').map((w) => w.from.node));
  return {
    byId,
    source: (node: NodeId, socket: Socket) => into.get(`${node}|${portKey(socket)}`),
    // The blocks in a zone whose value goes nowhere.
    loose: (zone: NodeId) => m.nodes.filter((n) => 'zone' in n && n.zone === zone && !used.has(n.id) && !n.locked),
  };
}

// What a machine is, whatever its ids: equal for two boards that a player
// could not tell apart, apart from layout.
export function shape(game: Pick<Game, 'machine' | 'analysis'>): string {
  const { machine } = game;
  const { byId, loose } = reader(machine);
  const depth = (id: NodeId): number => {
    const n = byId.get(id)!;
    return n.kind === 'machine' ? 0 : n.kind === 'arm' ? depth(n.match) + 1 : depth(n.zone) + 1;
  };
  const from = ({ node, port }: End<Outlet>): unknown => {
    const n = byId.get(node)!;
    if (port.kind === 'out') return describe(n);
    return ['port', depth(node), isZone(n) ? n.ports.findIndex((p) => p.id === port.port) : -1];
  };
  const describe = (n: Node): unknown => [
    n.kind, depth(n.id),
    n.kind === 'const' ? n.name : n.kind === 'sort' ? n.level : n.kind === 'arm' ? n.ctor : '',
    n.kind === 'build' ? game.analysis.applications.get(n.id)?.count ?? n.applyCount : '',
    isZone(n) ? n.ports.map((p) => p.name) : [],
    'blueprint' in n && n.blueprint ? n.blueprint.abstract.map((a) => socketLabel(n, a.socket)).sort() : [],
    machine.wires.filter((w) => w.to.node === n.id).map((w) => [socketLabel(n, w.to.port), from(w.from)]).sort(),
    isZone(n) ? loose(n.id).map((x) => JSON.stringify(describe(x))).sort() : [],
    n.kind === 'match' ? machine.nodes.filter((a) => a.kind === 'arm' && a.match === n.id).map((a) => JSON.stringify(describe(a))).sort() : [],
  ];
  // The counts tell a shared block from two copies of it.
  return JSON.stringify([machine.nodes.length, machine.wires.length, describe(rootOf(machine)!)]);
}

// The term for what a socket or a loose block holds, in the campaign's language.
function printer(shift: Shift, i: number, game: Pick<Game, 'machine' | 'analysis'>) {
  const { machine } = game;
  const { byId, source } = reader(machine);
  const job = shift.level(i);
  const jobName = (name: string) => shift.chapter.levels.slice(0, i).find((l) => shift.blockName(i, l.id) === name)?.id ?? name;
  const atom = (text: string) => /^[^\s()→]+$/.test(text) ? text : `(${text})`;
  const indent = (text: string) => text.replaceAll('\n', '\n  ');

  const at = (node: NodeId, socket: Socket): string => {
    const from = source(node, socket);
    if (!from) return '_';
    const n = byId.get(from.node)!;
    if (from.port.kind === 'out') return term(n);
    const { port } = from.port;
    return isZone(n) ? n.ports.find((p) => p.id === port)!.name : '_';
  };
  const apply = (head: string, args: string[]) => [head, ...args].join(' ');
  // An unused input called h was written `_`; naming it could hide another h.
  const bound = (zone: Zone, { id, name }: ZonePort) => name === 'h' &&
    !machine.wires.some((w) => w.from.node === zone.id && w.from.port.kind === 'port' && w.from.port.port === id) ? '_' : name;
  const binder = (zone: Zone, k: number) => {
    const { id } = zone.ports[k];
    const name = bound(zone, zone.ports[k]);
    return source(zone.id, { kind: 'type', port: id }) ? `(${name} : ${at(zone.id, { kind: 'type', port: id })})` : name;
  };

  // The arguments a block takes: up to the first one it is blueprinted over.
  const count = (n: Node, arity: number) => {
    let k = 0;
    while (k < arity && !isAbstracted(n, { kind: 'arg', index: k })) k++;
    return k;
  };
  const args = (n: Node, from: number, to: number) =>
    Array.from({ length: Math.max(0, to - from) }, (_, k) => atom(at(n.id, { kind: 'arg', index: from + k })));

  function term(n: Node): string {
    switch (n.kind) {
      case 'const': {
        const name = jobName(n.name);
        const arity = shift.arity(name) ?? 0;
        let skip = 0;
        const named: string[] = [];
        if (name === n.name && arity) {
          skip = implicitInfo(shift.core, name)?.skip ?? 0;
          let type = skip ? shift.core.declaration(name).type : undefined;
          for (let k = 0; k < skip && type?.tag === 'pi'; k++, type = type.body) {
            if (source(n.id, { kind: 'arg', index: k })) named.push(`(${type.v.hint} := ${at(n.id, { kind: 'arg', index: k })})`);
          }
        }
        return apply(name, [...named, ...args(n, skip, count(n, arity))]);
      }
      case 'self': return apply(job.id, args(n, 0, count(n, shift.arity(job.id) ?? 0)));
      case 'build': return apply(atom(at(n.id, { kind: 'fn' })), args(n, 0, game.analysis.applications.get(n.id)?.count ?? n.applyCount ?? 1));
      case 'sort': return n.level === 0 ? 'Prop' : 'Type';
      case 'arrow': return `${atom(at(n.id, { kind: 'domain' }))} → ${at(n.id, { kind: 'codomain' })}`;
      case 'pi': return `∀ ${n.ports.map((_, k) => binder(n, k)).join(' ')}, ${at(n.id, { kind: 'result' })}`;
      case 'lambda': {
        const fun = `fun ${n.ports.map((_, k) => binder(n, k)).join(' ')} => ${at(n.id, { kind: 'result' })}`;
        // Inputs not abstracted take their argument where the zone stands.
        const given = n.ports.filter((p) => !isAbstracted(n, { kind: 'gap', port: p.id }));
        return given.length ? apply(`(${fun})`, given.map((p) => atom(at(n.id, { kind: 'gap', port: p.id })))) : fun;
      }
      case 'match': {
        const arms = machine.nodes.flatMap((a) => a.kind === 'arm' && a.match === n.id ? [a] : []);
        const lines = arms.map((a, k) => {
          let body = at(a.id, { kind: 'result' });
          // A match inside an arm would take the arms that follow.
          if (k < arms.length - 1 && /\bmatch\b/.test(body) && !body.startsWith('(')) body = `(${body})`;
          return `\n  | ${[a.ctor, ...a.ports.map((p) => bound(a, p))].join(' ')} => ${indent(body)}`;
        });
        return `match ${at(n.id, { kind: 'scrutinee' })} with${lines.join('')}`;
      }
      default: throw new Error(`A term has no ${n.kind}`);
    }
  }
  return { at, term, jobName };
}

// The block as a starting block, if it is one: placed alone, with nothing in or on it.
function starter(m: Machine, n: Node, shift: Shift, i: number, jobName: (name: string) => string): { block: StartingBlock; uses: NodeId[] } | null {
  const { byId, source } = reader(m);
  const root = rootOf(m)!;
  const wired = m.wires.filter((w) => w.to.node === n.id);
  const empty = (zone: NodeId) => !m.nodes.some((x) => 'zone' in x && x.zone === zone) && !m.wires.some((w) => w.to.node === zone && w.to.port.kind !== 'type');
  const place = { x: 0, y: 0 };
  if (n.kind === 'lambda') {
    const type = source(n.id, { kind: 'type', port: n.ports[0].id });
    const input = type?.node === root.id && type.port.kind === 'port' ? root.ports.find((p) => type.port.kind === 'port' && p.id === type.port.port)?.name : undefined;
    if (!empty(n.id) || wired.length !== (input ? 1 : 0)) return null;
    return { block: { kind: 'lambda', ...(n.blueprint ? { blueprint: true } : {}), ...(input ? { inputType: input } : {}), ...place }, uses: [n.id] };
  }
  if (n.kind === 'const') {
    for (const kind of ['map', 'bind'] as const) {
      if (!shift.zones[i][kind]?.some((impl) => impl.name === n.name) || wired.length !== 1) continue;
      const fn = byId.get(wired[0].from.node)!;
      if (fn.kind === 'lambda' && empty(fn.id)) return { block: { kind, ...place }, uses: [n.id, fn.id] };
    }
  }
  if (wired.length) return null;
  if (n.kind === 'const') return { block: { kind: 'const', name: jobName(n.name), ...place }, uses: [n.id] };
  if (n.kind === 'build' || n.kind === 'match' || n.kind === 'self') return { block: { kind: n.kind === 'build' ? 'built' : n.kind, ...place }, uses: [n.id] };
  return null;
}

function withStart(chapter: Chapter, id: string, start: Start) {
  const levels = chapter.levels.map((job) => {
    if (job.id !== id) return job;
    const { start: _, startingBlocks: __, ...rest } = job;
    return { ...rest, ...start };
  });
  const shift = new Shift(parseChapter({ ...chapter, levels }, chapter.id));
  return { shift, i: shift.index.get(id)! };
}

// The job with this start, opened afresh in a game from `play`.
export function opened(chapter: Chapter, id: string, start: Start, play = (shifts: Shift[]) => new Game(shifts)) {
  const { shift, i } = withStart(chapter, id, start);
  const game = play([shift]);
  game.open(0, i, true);
  return game;
}

// The machine `opened` would show, checked but not laid out.
function checked(chapter: Chapter, id: string, start: Start) {
  const { shift, i } = withStart(chapter, id, start);
  const machine = startMachine(shift, i);
  for (let round = 0; ; round++) {
    const result = shift.check(i, machine);
    const { analysis } = result.machines.at(-1)!;
    if (round >= 4 || !syncArms(result.core, machine, analysis)) return { machine, analysis };
  }
}

// How job `id` would author the board in `game`, or why it cannot. A board that
// is still the job's own keeps the text it was written with.
export function startOf(chapter: Chapter, id: string, game: Pick<Game, 'machine' | 'analysis' | 'presentation'>): Start | { problem: string } {
  const wanted = shape(game);
  const { start, startingBlocks } = chapter.levels.find((job) => job.id === id)!;
  const authored: Start = { ...(startingBlocks ? { startingBlocks } : {}), ...(start === undefined ? {} : { start }) };
  const gives = (candidate: Start) => {
    try { return shape(checked(chapter, id, candidate)) === wanted; } catch { return false; }
  };
  if (gives(authored)) return authored;
  const shift = new Shift(parseChapter(chapter, chapter.id));
  const i = shift.index.get(id)!;
  const { machine } = game;
  const root = rootOf(machine)!;
  const { source, loose } = reader(machine);
  const write = printer(shift, i, game);
  const output = source(root.id, { kind: 'result' });
  const trees = loose(root.id).filter((n) => n.id !== output?.node);
  // A map or bind zone's λ feeds its constant, so it is not loose itself.
  const blocks = trees.map((n) => starter(machine, n, shift, i, write.jobName));
  const others = trees.filter((_, k) => !blocks[k]);
  const starters = blocks.flatMap((b, k) => {
    if (!b) return [];
    const level = game.presentation.layers[trees[k].id];
    return [{ ...b.block, ...(level ? { level } : {}) } as StartingBlock];
  });
  const term = output ? write.at(root.id, { kind: 'result' }) : undefined;
  const detached = (n: Node) => ({ detached: write.term(n) });
  const candidates: Start[] = [];
  const add = (value: Start['start'], extra: StartingBlock[]) =>
    candidates.push({ ...(extra.length ? { startingBlocks: extra } : {}), ...(value === undefined ? {} : { start: value }) });
  try {
    if (term !== undefined && !others.length) add(term, starters);
    if (!output && !others.length) add(undefined, starters);
    if (!output && trees.length === 1) add(detached(trees[0]), []);
    if (!output && others.length === 1) add(detached(others[0]), starters);
  } catch { /* A term cannot say it; the wired blocks below can. */ }
  const found = candidates.find(gives);
  if (found) return found;
  const input = output?.node === root.id && output.port.kind === 'port' ? term : undefined;
  const wired: Start = { startingBlocks: wiredBlocks(machine, write.jobName, game.presentation.layers), ...(input === undefined ? {} : { start: input }) };
  return gives(wired) ? wired : { problem: 'This board cannot be written to the level' };
}

// A board element as a comment names it. Ids and positions change; these do not.
export type Element = { port: string } | { block: string } | { zone: string };

// Where a node is: the sockets it feeds, from the machine down.
function pathOf(m: Machine, id: NodeId): string {
  const { byId, loose } = reader(m);
  const n = byId.get(id)!;
  if (n.kind === 'machine') return '';
  const join = (...parts: string[]) => parts.filter(Boolean).join('/');
  if (n.kind === 'arm') return join(pathOf(m, n.match), `arm:${n.ctor}`);
  const wire = m.wires.find((w) => w.from.node === id && w.from.port.kind === 'out');
  if (wire) return join(pathOf(m, wire.to.node), socketLabel(byId.get(wire.to.node)!, wire.to.port));
  const alike = loose(n.zone).filter((x) => kindOf(x) === kindOf(n));
  return join(pathOf(m, n.zone), `loose:${kindOf(n)}:${alike.indexOf(n)}`);
}
const kindOf = (n: Node) => n.kind === 'const' ? `const=${n.name}` : n.kind;

// The zones that bind this name, as a comment calls them.
const binding = (m: Machine, name: string) => m.nodes.filter((n) => n.kind !== 'machine' && isZone(n) && n.ports[0]?.name === name);

export function elementOf(m: Machine, id: NodeId, port?: Socket | Outlet): Element {
  const root = rootOf(m)!;
  const n = m.nodes.find((x) => x.id === id)!;
  if (n === root && port) {
    if (port.kind === 'port') return { port: root.ports.find((p) => p.id === port.port)!.name };
    if (port.kind === 'result') return { port: 'output' };
  }
  if (isZone(n) && n !== root && n.ports[0] && binding(m, n.ports[0].name).length === 1) return { zone: n.ports[0].name };
  return { block: pathOf(m, id) };
}

// The node an element names now, with the socket or outlet for a port.
export function findElement(m: Machine, element: Element): { node: NodeId; socket?: Socket; outlet?: Outlet } | undefined {
  const root = rootOf(m)!;
  if ('port' in element) {
    if (element.port === 'output') return { node: root.id, socket: { kind: 'result' } };
    const port = root.ports.find((p) => p.name === element.port);
    return port && { node: root.id, outlet: { kind: 'port', port: port.id } };
  }
  const node = 'zone' in element ? binding(m, element.zone)[0] : m.nodes.find((n) => pathOf(m, n.id) === element.block);
  return node && { node: node.id };
}

// What a comment on the element shows beside its id.
export const elementName = (element: Element) => Object.entries(element).map(([kind, name]) => `${kind} ${name || 'machine'}`).join();
