import type { NoInferRule } from '../campaign/no-infer.mjs';
// The board graph: nodes, zone nesting, wires and blueprint flags. It holds
// no geometry, and nothing here checks terms.
import type { DeclaredType } from '../campaign/schema.mjs';

export type NodeId = string;
export type PortId = string;
export type WireId = string;

export interface ZonePort { id: PortId; name: string }

// Where a value enters a node.
export type Socket =
  | { kind: 'arg'; index: number } // a constant's, Self's or Build's argument
  | { kind: 'fn' } // the function a Build applies
  | { kind: 'domain' } | { kind: 'codomain' } // an arrow's two types
  | { kind: 'scrutinee' } | { kind: 'index'; index: number } | { kind: 'motive' }
  | { kind: 'type'; port: PortId } // a parameter's type
  | { kind: 'gap'; port: PortId } // the argument a λ zone used in place takes
  | { kind: 'result' } // a zone's result
  | { kind: 'resultType' }; // the board's result type

// Where a value leaves a node: its value, or a zone's parameter.
export type Outlet = { kind: 'out' } | { kind: 'port'; port: PortId };

export type Port = Socket | Outlet;

// Blueprint abstracts the listed sockets: each becomes a binder with the name.
export interface Blueprint { abstract: { socket: Socket; name: string }[] }

interface Placed { id: NodeId; zone: NodeId; locked?: boolean }
interface Blueprintable extends Placed { blueprint?: Blueprint }

// What the player calls a λ, as a title and inside a sentence.
export const lambdaWord = (blueprint: unknown) => blueprint ? 'blueprint' : 'zone';
export const lambdaTitle = (blueprint: unknown) => blueprint ? 'Blueprint' : 'Zone';

export interface MachineZone { kind: 'machine'; id: NodeId; ports: ZonePort[]; locked?: boolean }
export interface LambdaZone extends Blueprintable { kind: 'lambda'; ports: ZonePort[] }
export interface PiZone extends Placed { kind: 'pi'; ports: ZonePort[] }
export interface ArmZone { kind: 'arm'; id: NodeId; match: NodeId; ctor: string; ports: ZonePort[]; locked?: boolean }
export interface MatchNode extends Blueprintable { kind: 'match' }
// An imported call can stop at the declared inputs, leaving any function
// returned by the declaration for Build.
export interface ConstNode extends Blueprintable { kind: 'const'; name: string; applyCount?: number }
export interface SortNode extends Placed { kind: 'sort'; level: number }
export interface ArrowNode extends Blueprintable { kind: 'arrow' }
export interface SelfNode extends Blueprintable { kind: 'self' }
// applyCount: how many arguments it applies; all of the function's when absent.
export interface BuildNode extends Blueprintable { kind: 'build'; applyCount?: number }

// A saved count is not bounded by the function's arity while the function is
// absent. Limit how many provisional tags it can allocate.
export const provisionalArgs = (n: BuildNode) => Math.min(256, Math.max(1, n.applyCount ?? 1));

export type Zone = MachineZone | LambdaZone | PiZone | ArmZone;
export type Node = Zone | MatchNode | ConstNode | SortNode | ArrowNode | SelfNode | BuildNode;

export interface End<P> { node: NodeId; port: P }
export interface Wire { id: WireId; from: End<Outlet>; to: End<Socket>; locked?: boolean }

// A board is only the player's graph. Its job's rules, such as noInfer,
// come from the job each time it is checked, never from a saved board.
export interface Machine { name: string; nodes: Node[]; wires: Wire[] }

// Earlier boards are constants to later ones. `types` are declared first.
// `noInfer` holds each job's inputs the elaborator leaves for the player to
// wire, by board name.
export interface Workspace { types?: DeclaredType[]; machines: Machine[]; noInfer?: Record<string, NoInferRule[]> }

const ZONES = new Set(['machine', 'lambda', 'pi', 'arm']);
export const isZone = (n: Node): n is Zone => ZONES.has(n.kind);

export function portKey(p: Port): string {
  switch (p.kind) {
    case 'arg': case 'index': return `${p.kind}:${p.index}`;
    case 'type': case 'gap': case 'port': return `${p.kind}:${p.port}`;
    default: return p.kind;
  }
}
export const samePort = (a: Port, b: Port) => portKey(a) === portKey(b);
export const endKey = (e: End<Port>) => `${e.node}/${portKey(e.port)}`;

export const rootOf = (m: Machine) => m.nodes.find((n): n is MachineZone => n.kind === 'machine');

export const isAbstracted = (n: Node, s: Socket) =>
  'blueprint' in n && !!n.blueprint?.abstract.some((a) => samePort(a.socket, s));
export const abstractedName = (n: Node, s: Socket) =>
  'blueprint' in n ? n.blueprint?.abstract.find((a) => samePort(a.socket, s))?.name : undefined;

// A λ, Π or board parameter whose type is a socket: every board and Π
// parameter, and a λ parameter the blueprint abstracts instead of applying.
export const typedPort = (z: Zone, port: PortId) =>
  z.kind === 'machine' || z.kind === 'pi' || (z.kind === 'lambda' && isAbstracted(z, { kind: 'gap', port }));

export function parentZone(nodes: ReadonlyMap<NodeId, Node>, n: Node): NodeId | undefined {
  if (n.kind === 'machine') return undefined;
  if (n.kind === 'arm') {
    const m = nodes.get(n.match);
    return m && m.kind !== 'machine' && m.kind !== 'arm' ? m.zone : undefined;
  }
  return n.zone;
}

// The zone a socket reads from: a zone's own sockets read inside it, except a
// λ's gaps, which take arguments from outside.
export function socketScope(n: Node, s: Socket): NodeId | undefined {
  if (isZone(n) && s.kind !== 'gap') return n.id;
  return 'zone' in n ? n.zone : undefined;
}
export function outletScope(nodes: ReadonlyMap<NodeId, Node>, n: Node, o: Outlet): NodeId | undefined {
  return o.kind === 'port' ? n.id : parentZone(nodes, n);
}

// The zones a value enters going from zone `outer` into zone `inner`,
// outermost first, or undefined when `inner` is not inside `outer`.
export function zonesBetween(nodes: ReadonlyMap<NodeId, Node>, inner: NodeId | undefined, outer: NodeId | undefined): NodeId[] | undefined {
  const path: NodeId[] = [];
  const seen = new Set<NodeId>();
  for (let z = inner; z !== undefined && !seen.has(z); z = parentZone(nodes, nodes.get(z)!)) {
    if (z === outer) return path.reverse();
    if (!nodes.has(z)) return undefined;
    seen.add(z);
    path.push(z);
  }
  return undefined;
}

// The sockets a node has whatever is wired: a Build's arguments, an arrow's
// types and a Match's indices depend on types and are left to elaboration.
export function fixedSockets(n: Node): Socket[] {
  switch (n.kind) {
    case 'machine': return [...n.ports.map((d): Socket => ({ kind: 'type', port: d.id })), { kind: 'resultType' }, { kind: 'result' }];
    case 'pi': return [...n.ports.map((d): Socket => ({ kind: 'type', port: d.id })), { kind: 'result' }];
    case 'lambda': return [...n.ports.map((d): Socket => (typedPort(n, d.id) ? { kind: 'type', port: d.id } : { kind: 'gap', port: d.id })), { kind: 'result' }];
    case 'arm': return [{ kind: 'result' }];
    case 'match': return [{ kind: 'scrutinee' }, { kind: 'motive' }];
    case 'arrow': return [{ kind: 'domain' }, { kind: 'codomain' }];
    case 'build': return [{ kind: 'fn' }];
    default: return [];
  }
}

export function outlets(n: Node): Outlet[] {
  const ports = isZone(n) ? n.ports.map((d): Outlet => ({ kind: 'port', port: d.id })) : [];
  return n.kind === 'machine' || n.kind === 'arm' ? ports : [...ports, { kind: 'out' }];
}

// A deep copy, for edits that must not touch the original.
export const cloneMachine = (m: Machine): Machine => structuredClone(m);
