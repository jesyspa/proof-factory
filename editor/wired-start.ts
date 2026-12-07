// Starting blocks with their wiring, for a board no term can say: each block
// has an id, the zone it is in, and the source of each of its inputs.
//
// A source is a block's id (its value), `zone.k` (the k-th input of a λ, Π or
// `match/Ctor` arm), `@name` (a machine input) or `#k` (the statement's k-th
// block). `match/Ctor` also names the zone of an arm.
import type { StartingBlock, WiredBlock } from '../campaign/schema.mjs';
import { addWire, fresh } from './edit.ts';
import { isZone, rootOf } from './graph.ts';
import type { End, Machine, Node, NodeId, Outlet, Socket, ZonePort } from './graph.ts';

// A socket's name within its node, with a port by position, not id.
export function socketLabel(n: Node, s: Socket): string {
  if (s.kind === 'type' || s.kind === 'gap') return `${s.kind}:${isZone(n) ? n.ports.findIndex((p) => p.id === s.port) : 0}`;
  return s.kind === 'arg' || s.kind === 'index' ? `${s.kind}:${s.index}` : s.kind;
}

function socketAt(n: Node, label: string): Socket {
  const [kind, k] = label.split(':');
  if (kind === 'type' || kind === 'gap') return { kind, port: (isZone(n) && n.ports[Number(k)]?.id) || '' };
  if (kind === 'arg' || kind === 'index') return { kind, index: Number(k) };
  return { kind } as Socket;
}

const statementBlocks = (m: Machine) => m.nodes.filter((n) => n.locked && n.kind !== 'machine');

// Adds the wired blocks among `blocks` to the machine. `layers` takes theirs.
export function placeWired(m: Machine, blocks: readonly StartingBlock[], blockName: (name: string) => string, layers: Record<NodeId, number>) {
  const wired = blocks.filter((b): b is Extract<StartingBlock, WiredBlock> => b.id !== undefined);
  if (!wired.length) return;
  const root = rootOf(m)!;
  const statement = statementBlocks(m);
  const named = new Map<string, Node>();
  const ports = (names: string[]) => names.reduce<ZonePort[]>((all, name) => {
    const id = `d${Number(fresh(m, 'd').slice(1)) + all.length}`;
    return [...all, { id, name }];
  }, []);
  for (const b of wired) {
    const id = fresh(m, 'n');
    const kind = b.kind === 'built' ? 'build' : b.kind;
    const node = { kind, id, zone: root.id,
      ...(b.kind === 'const' ? { name: blockName(b.name!) } : {}),
      ...(b.kind === 'sort' ? { level: b.universe ?? 0 } : {}),
      ...(b.kind === 'lambda' || b.kind === 'pi' ? { ports: ports(b.ports ?? []) } : {}),
      ...(b.apply === undefined ? {} : { applyCount: b.apply }),
    } as Node;
    if (b.abstract) Object.assign(node, { blueprint: { abstract: Object.entries(b.abstract).map(([label, name]) => ({ socket: socketAt(node, label), name })) } });
    m.nodes.push(node);
    named.set(b.id, node);
    if (b.level) layers[id] = b.level;
    for (const [ctor, names] of Object.entries(b.arms ?? {})) {
      const arm: Node = { kind: 'arm', id: fresh(m, 'n'), match: id, ctor, ports: ports(names) };
      m.nodes.push(arm);
      named.set(`${b.id}/${ctor}`, arm);
    }
  }
  const find = (name: string) => {
    const node = name.startsWith('#') ? statement[Number(name.slice(1))] : named.get(name);
    if (!node) throw new Error(`startingBlocks: no block ${name}`);
    return node;
  };
  const source = (text: string): End<Outlet> => {
    const input = text.startsWith('@') ? root.ports.find((p) => p.name === text.slice(1)) : undefined;
    if (input) return { node: root.id, port: { kind: 'port', port: input.id } };
    // Constructor names have dots of their own, but none ends in a number.
    const [, name, k] = /^(.*?)(?:\.(\d+))?$/.exec(text)!;
    const node = find(name);
    return { node: node.id, port: k === undefined ? { kind: 'out' } : { kind: 'port', port: (isZone(node) && node.ports[Number(k)]?.id) || '' } };
  };
  const wire = (from: End<Outlet>, to: End<Socket>) => {
    const added = addWire(m, from, to);
    if (typeof added === 'string') throw new Error(`startingBlocks: ${added}`);
  };
  for (const b of wired) {
    const node = find(b.id);
    if (b.in !== undefined && 'zone' in node) node.zone = find(b.in).id;
  }
  for (const b of wired) {
    const node = find(b.id);
    for (const [label, from] of Object.entries(b.inputs ?? {})) {
      const [kind, ctor] = label.split(':');
      const target = kind === 'arm' ? find(`${b.id}/${ctor}`) : node;
      wire(source(from), { node: target.id, port: kind === 'arm' ? { kind: 'result' } : socketAt(target, label) });
    }
    if (b.delivers) wire({ node: node.id, port: { kind: 'out' } }, { node: root.id, port: { kind: 'result' } });
  }
}

// Every block the player placed, wired as it stands. The machine's output, when
// an input feeds it directly, is left to `start`.
export function wiredBlocks(m: Machine, constantName: (name: string) => string, layers: Readonly<Record<NodeId, number>>): StartingBlock[] {
  const root = rootOf(m)!;
  const byId = new Map(m.nodes.map((n) => [n.id, n]));
  const own = m.nodes.filter((n): n is Exclude<Node, { kind: 'machine' | 'arm' }> => !n.locked && n.kind !== 'machine' && n.kind !== 'arm');
  const statement = statementBlocks(m);
  const names = new Map<NodeId, string>(own.map((n, k) => [n.id, `b${k + 1}`]));
  statement.forEach((n, k) => names.set(n.id, `#${k}`));
  for (const n of m.nodes) if (n.kind === 'arm' && !n.locked) names.set(n.id, `${names.get(n.match)}/${n.ctor}`);
  const source = ({ node, port }: End<Outlet>) => {
    if (port.kind === 'out') return names.get(node)!;
    const zone = byId.get(node)!;
    const ports = isZone(zone) ? zone.ports : [];
    const k = ports.findIndex((p) => p.id === port.port);
    return zone === root ? `@${ports[k].name}` : `${names.get(node)}.${k}`;
  };
  const into = (n: Node) => m.wires.filter((w) => !w.locked && w.to.node === n.id)
    .map((w) => [socketLabel(n, w.to.port), source(w.from)]);
  return own.map((n) => {
    const arms = m.nodes.flatMap((a) => a.kind === 'arm' && a.match === n.id ? [a] : []);
    const inputs = Object.fromEntries([...into(n), ...arms.flatMap((a) => into(a).map(([, from]) => [`arm:${a.ctor}`, from]))]);
    const delivers = m.wires.some((w) => w.from.node === n.id && w.from.port.kind === 'out' && w.to.node === root.id && w.to.port.kind === 'result');
    return {
      kind: n.kind === 'build' ? 'built' : n.kind,
      ...(n.kind === 'const' ? { name: constantName(n.name) } : {}),
      id: names.get(n.id)!,
      ...(n.zone === root.id ? {} : { in: names.get(n.zone)! }),
      ...(n.kind === 'sort' ? { universe: n.level } : {}),
      ...(isZone(n) ? { ports: n.ports.map((p) => p.name) } : {}),
      ...(arms.length ? { arms: Object.fromEntries(arms.map((a) => [a.ctor, a.ports.map((p) => p.name)])) } : {}),
      ...('blueprint' in n && n.blueprint ? { abstract: Object.fromEntries(n.blueprint.abstract.map((a) => [socketLabel(n, a.socket), a.name])) } : {}),
      ...('applyCount' in n && n.applyCount !== undefined ? { apply: n.applyCount } : {}),
      ...(Object.keys(inputs).length ? { inputs } : {}),
      ...(delivers ? { delivers } : {}),
      x: 0, y: 0,
      ...(layers[n.id] ? { level: layers[n.id] } : {}),
    } as StartingBlock;
  });
}
