// Elaborates a board into a core definition. Every unknown is a
// metavariable of one store (metas.ts); every equation is a constraint that
// waits until it can be decided; work that needs a type first (a Build needs
// its function's type, a Match its scrutinee's family, an arm its
// refinement) is a task that waits the same way.
//
// An inferable socket (a constant's argument, a Match index, an unwired
// parameter type or motive) stands for a metavariable. A wire into one does
// not feed inference: it is checked against the inferred value once
// inference is stuck, and a disagreement is an error on that wire. Only
// when inference leaves the metavariable open does the wire supply it.
import { inferable } from '../campaign/no-infer.mjs';
import type { NoInferRule } from '../campaign/no-infer.mjs';
import type { Core, Definition } from '../core/checker.ts';
import { floorConstant, isFloorConstant, shownName } from '../core/notation.ts';
import { anyTerm, app, arm as mkArm, constant, match as mkMatch, occurs, pi as rawPi, self as mkSelf, spine, variable } from '../core/terms.ts';
import type { Arm, Term, Var } from '../core/terms.ts';
import { abstractedName, endKey, isAbstracted, isZone, outletScope, parentZone, rootOf, samePort, socketScope, typedPort, zonesBetween } from './graph.ts';
import type { ArmZone, BuildNode, End, Machine, MatchNode, Node, NodeId, Outlet, Port, Socket, Wire, WireId, Zone } from './graph.ts';
import { FAIL, Metas, OK, STUCK } from './metas.ts';
import type { Outcome } from './metas.ts';

// Old boards use bare names for boards. A qualified reference selects a
// board even when the board also has a prelude constant of that name.
export function boardDeclaration(core: Core, name: string) {
  try { return core.declaration(name); }
  catch (error) {
    if (!isFloorConstant(name)) {
      try { return core.declaration(floorConstant(name)); } catch { /* report the bare name */ }
    }
    throw error;
  }
}

export interface Val { term: Term; type: Term }

export type At =
  | { kind: 'wire'; wire: WireId }
  | { kind: 'socket'; node: NodeId; socket: Socket }
  | { kind: 'node'; node: NodeId }
  | { kind: 'machine' };

export interface ElabError { at: At; message: string; gap?: true; code?: 'wire-scope' | 'layer' | 'sort-wanted' }
export const isGapError = (error: ElabError) => error.gap === true;

// The empty sockets to ask for now: those inference cannot fill, then one whose
// whole type a neighbor's wire will tell, then those other sockets' types
// depend on, then types, motives and indices, which it
// usually fills.
export function askedNow<T extends { node: NodeId; info: SocketInfo }>({ mentions, metas }: Pick<BoardAnalysis, 'mentions' | 'metas'>, missing: readonly T[]): T[] {
  const type = ({ info }: T) => info.expected && metas.bare(metas.instantiate(info.expected));
  const told = (m: T) => {
    const t = type(m);
    return !!t && metas.isUnsolved(t) && missing.some((o) => {
      const other = o.node === m.node ? type(o) : undefined;
      return !!other && !metas.isUnsolved(other) && occurs(t, other);
    });
  };
  const step = (m: T) => {
    const { node, info } = m;
    if (!info.inferable) return 0;
    if (['type', 'resultType', 'motive', 'index'].includes(info.socket.kind)) return 2;
    if (mentions.some((o) => o.node === node && o.on.some((p) => samePort(p, info.socket)))) return 1;
    return told(m) ? 0.5 : 0;
  };
  const first = Math.min(...missing.map(step));
  return missing.filter((m) => step(m) === first);
}

// A bare sort in the game's words.
export const sortWords = (label: string) => label === 'Type' ? 'a type' : label === 'Prop' ? 'a proposition' : undefined;

export interface SocketInfo {
  socket: Socket;
  expected?: Term; // the type the socket expects
  wire?: WireId;
  filled?: Term; // an unwired inferable socket's inferred value
  fed?: Term; // what a wired socket is given
  value?: Term; // what the rest of the board makes an unwired inferable socket's value, if it says anything
  inferable: boolean;
  sort?: true; // the socket takes some type
  capped?: boolean;
  missing?: boolean; // unwired and not inferred
}

export interface OutletInfo { outlet: Outlet; type?: Term; value?: Term }

// `port`'s type mentions the values of the ports in `on`, all of one node.
export interface Mention { node: NodeId; port: Port; on: Port[] }

export interface BoardAnalysis {
  name: string;
  sockets: Map<NodeId, SocketInfo[]>;
  outlets: Map<NodeId, OutletInfo[]>;
  applications: Map<NodeId, { count: number; more: boolean }>;
  // The function type whose inputs a Self's or a Build's sockets are.
  signatures: Map<NodeId, Term>;
  errors: ElabError[];
  mentions: Mention[];
  // Constructors ruled out by the scrutinee's indices, by Match node.
  impossibleArms: Map<NodeId, Set<string>>;
  // Nodes left unelaborated in an unopened or impossible arm.
  waiting: NodeId[];
  // Nodes whose values the definition does not use.
  unused: NodeId[];
  metas: Metas;
  // What each opened arm substitutes for its Match's indices and scrutinee,
  // in values wired into the arm from outside.
  refinements: Map<NodeId, Map<Var, Term>>;
}

export interface Elaboration extends BoardAnalysis {
  // The board as a core definition when it has no errors and no unknowns,
  // with the values the player wired.
  definition?: Definition;
  // A complete board that has errors, with the values the player wired, so
  // its export can be compared with Lean's verdict.
  candidate?: Definition;
  // Preview only: never registered or used as a proof verdict.
  draft?: Definition;
}

// Why a Match cannot split a scrutinee whose type's head is `head`.
function noArms(head: Term, scrutinee: string, type: string) {
  if (head.tag === 'sort') return `“${scrutinee}” is ${head.level === 0 ? 'a proposition, not a proof' : 'a type, not a value of that type'}`;
  if (head.tag === 'pi') return `“${type}” is a function’s type, with no constructors to split on`;
  return `“${type}” is not a known inductive type, so Match cannot determine its constructors`;
}

class Fault extends Error {
  at: At;
  code?: ElabError['code'];
  constructor(at: At, message: string, code?: ElabError['code']) {
    super(message);
    this.at = at;
    this.code = code;
  }
}

interface UnifyConstraint {
  kind: 'unify';
  a: Term; b: Term;
  at?: At;
  // A wire's value checked against an inferable socket's metavariable.
  check?: { meta: Var; rank: number };
  demanded: boolean;
  done?: boolean;
}
interface Task {
  kind: 'task';
  step: () => 'done' | 'stuck';
  // Lets a stuck step finish with what it has; false if it cannot.
  close?: () => boolean;
  at: At;
  pendingMessage: string;
  // The socket whose being unwired explains the wait, and what to say then;
  // with no message the socket's own error is enough.
  unwired?: { socket: Socket; message?: string };
  early?: boolean; // waiting on something the player has not got to: no error
  demanded: boolean;
  done?: boolean;
}
type Constraint = UnifyConstraint | Task;

const piCount = (t: Term) => {
  let n = 0;
  for (; t.tag === 'pi'; t = t.body) n++;
  return n;
};

// The most nodes a value a wire carries, or its type, may have written out.
// Blocks that use a value twice double it, and every later step walks the whole
// term, so a short chain of them would stall the editor.
const MAX_TERM = 2000;

const conflicts = ({ errors }: Elaboration) => errors.some((e) => !isGapError(e));

// A board that elaborates without conflict means the same in any order. One
// with a conflict is elaborated again with its wires joining oldest first,
// so that what was already inferred stays and the newer wire takes the blame.
export function elaborateMachine(core: Core, machine: Machine, noInfer: readonly NoInferRule[] = []): Elaboration {
  const together = elaborate(core, machine, noInfer, false);
  if (!conflicts(together)) return together;
  const byAge = elaborate(core, machine, noInfer, true);
  return conflicts(byAge) ? byAge : together;
}

function elaborate(core: Core, machine: Machine, noInfer: readonly NoInferRule[], byAge: boolean): Elaboration {
  const M = new Metas(core);
  const nodes = new Map(machine.nodes.map((n) => [n.id, n]));
  const errors: ElabError[] = [];
  const sockets = new Map<NodeId, SocketInfo[]>();
  const outletInfo = new Map<NodeId, OutletInfo[]>();
  const applications = new Map<NodeId, { count: number; more: boolean }>();
  const signatures: BoardAnalysis['signatures'] = new Map();
  const constraints: Constraint[] = [];
  const fmt = M.show;
  const fail = (at: At, message: string, code?: ElabError['code']) => errors.push(code ? { at, message, code } : { at, message });

  const wiresTo = new Map<string, Wire>();
  for (const w of machine.wires) {
    const key = endKey(w.to);
    const target = nodes.get(w.to.node);
    if (target && isAbstracted(target, w.to.port)) {
      fail({ kind: 'wire', wire: w.id }, 'This input belongs to the function');
    } else if (wiresTo.has(key)) fail({ kind: 'wire', wire: w.id }, 'This input already has a pipe');
    else wiresTo.set(key, w);
  }
  const root = rootOf(machine);
  const rank = dataflowRank(machine);

  // ---------- scopes ----------

  const portVars = new Map<string, Var>();
  const portVar = (zone: NodeId, port: string, name: string) => {
    const key = `${zone}/${port}`;
    if (!portVars.has(key)) portVars.set(key, variable(name || 'x'));
    return portVars.get(key)!;
  };
  const ctxMemo = new Map<NodeId, Var[]>();
  function zoneCtx(id: NodeId | undefined): Var[] {
    if (id === undefined) return [];
    const memo = ctxMemo.get(id);
    if (memo) return memo;
    const z = nodes.get(id) as Zone | undefined;
    if (!z) return [];
    const ctx = [...zoneCtx(parentZone(nodes, z)), ...z.ports.map((d) => portVar(z.id, d.id, d.name))];
    ctxMemo.set(id, ctx);
    return ctx;
  }
  // Blueprint binders of each node, in the order its sockets were elaborated.
  const caps = new Map<NodeId, Var[]>();
  // A parameter's type sees only the parameters before it.
  const nodeCtx = (n: Node, s: Socket) => {
    let ctx = zoneCtx(socketScope(n, s));
    if (s.kind === 'type' && isZone(n)) {
      const i = n.ports.findIndex((d) => d.id === s.port);
      ctx = ctx.slice(0, ctx.length - n.ports.length + Math.max(0, i));
    }
    return [...ctx, ...(caps.get(n.id) ?? [])];
  };

  // ---------- constraints ----------

  const unify = (a: Term, b: Term, at?: At) => constraints.push({ kind: 'unify', a, b, at, demanded: demand });
  // Whether the value being elaborated is part of the definition; a task
  // keeps the demand of the elaboration that made it.
  let demand = true;
  const used = new Set<NodeId>();
  const task = (at: At, pendingMessage: string, run: () => 'done' | 'stuck', unwired?: Task['unwired']) => {
    const d = demand;
    const step = () => {
      const outer = demand;
      demand = d;
      try { return run(); } finally { demand = outer; }
    };
    const t: Task = { kind: 'task', step, at, pendingMessage, unwired, demanded: d };
    constraints.push(t);
    return t;
  };

  function mismatch(c: UnifyConstraint) {
    if (!c.at) return;
    const [expected, actual] = c.check ? [fmt(c.check.meta), fmt(c.b)] : M.showDifference(c.b, c.a);
    // Where a type itself is wanted, a wire of anything else says what it holds.
    const carried = sortWords(actual) ?? (sortWords(expected) ? `something of type ${actual}` : actual);
    fail(c.at, `This input takes ${sortWords(expected) ?? expected}, but the pipe carries ${carried}`, sortWords(expected) ? 'sort-wanted' : undefined);
  }

  function attempt(c: Constraint): boolean {
    const before = M.assignments;
    if (c.kind === 'task') {
      try {
        if (c.step() === 'done') c.done = true;
      } catch (e) {
        c.done = true;
        report(e, c.at);
      }
      return c.done === true || M.assignments !== before;
    }
    const r: Outcome = M.unify(c.a, c.b);
    if (r === STUCK) return M.assignments !== before;
    c.done = true;
    if (r === FAIL) mismatch(c);
    return true;
  }

  // A wire's age is its place in the board, which edits append to; what
  // does not come from a wire is as old as the board.
  const ages = new Map(machine.wires.map((w, i) => [w.id, i + 1]));
  const age = (c: Constraint) => (c.kind === 'unify' && c.at?.kind === 'wire' ? ages.get(c.at.wire)! : 0);

  // Inference first, to a fixpoint. When it is stuck, check one wire against
  // its inferable socket, upstream first, and infer again. When that is stuck
  // too, try a constant approximation. The constraints of the values the
  // definition uses go first, so a block it does not use cannot move the
  // blame for a conflict onto one it does. By age, the same steps run as
  // each wire joins, so it can only fill in what the older ones leave unknown.
  function solve() {
    run(true);
    run(false);
  }
  function run(demandedOnly: boolean) {
    const wanted = (c: Constraint) => !c.done && (c.demanded || !demandedOnly);
    for (let joined = byAge ? 0 : Infinity; ;) {
      const open = (c: Constraint) => wanted(c) && age(c) <= joined;
      for (let progress = true; progress;) {
        progress = false;
        for (let i = 0; i < constraints.length; i++) {
          const c = constraints[i];
          if (open(c) && !(c.kind === 'unify' && c.check)) progress = attempt(c) || progress;
        }
      }
      const checks = constraints.filter((c): c is UnifyConstraint => c.kind === 'unify' && !!c.check && open(c))
        .sort((a, b) => a.check!.rank - b.check!.rank);
      // A mistyped wire fills nothing: its value would spread to what follows.
      for (const c of checks) {
        if (errors.some((e) => e.at.kind === 'wire' && c.at?.kind === 'wire' && e.at.wire === c.at.wire)) c.done = true;
      }
      if (checks.some((c) => !c.done && attempt(c))) continue;
      const newer = constraints.filter((c) => wanted(c) && age(c) > joined).map(age);
      if (newer.length) { joined = Math.min(...newer); continue; }
      const stuck = constraints.filter((c): c is UnifyConstraint => c.kind === 'unify' && open(c) && !c.check);
      if (stuck.some((c) => M.constantApproximation(c.a, c.b))) continue;
      // Last of all, a task that can settle for what it has does so.
      const closing = !demandedOnly && constraints.find((c): c is Task => c.kind === 'task' && open(c) && !!c.close?.());
      if (closing && attempt(closing)) continue;
      return;
    }
  }

  function report(e: unknown, at: At) {
    if (e instanceof Fault) fail(e.at, e.message, e.code);
    else fail(at, e instanceof Error ? e.message : String(e));
  }

  // ---------- sockets ----------

  function record(n: Node, s: Socket, info: Omit<SocketInfo, 'socket'>): SocketInfo {
    const list = sockets.get(n.id) ?? [];
    sockets.set(n.id, list);
    const r: SocketInfo = { socket: s, ...info };
    list.push(r);
    return r;
  }

  // Overrides for export: each wired inferable socket's metavariable stands
  // for the wired value.
  const wiredValues = new Map<Var, Term>();
  const brokenWires = new Set<WireId>();
  const socketMetas: { node: Node; info: SocketInfo; meta: Var }[] = [];
  const gaps: { info: SocketInfo; term: Var; type: Term }[] = [];

  type Kind = 'inferable' | 'plain';
  // expected: the socket's type, if known; 'sort' when it takes some type.
  function socket(n: Node, s: Socket, expected: Term | 'sort' | undefined, kind: Kind): Val {
    const ctx = nodeCtx(n, s);
    const inferable = kind === 'inferable';
    const info = record(n, s, { inferable, ...(expected === 'sort' ? { sort: true as const } : expected ? { expected } : {}) });
    const w = wiresTo.get(endKey({ node: n.id, port: s }));
    if (w) info.wire = w.id;
    const exp = expected === 'sort' || expected === undefined ? undefined : expected;
    if (n.kind !== 'lambda' && isAbstracted(n, s)) {
      info.capped = true;
      const at: At = { kind: 'node', node: n.id };
      if (!exp && expected !== 'sort') throw new Fault(at, 'This input’s type depends on inputs with no pipe yet');
      const type = exp ?? M.fresh(ctx, 'sort');
      const v = M.local(abstractedName(n, s) || 'x', type);
      caps.set(n.id, [...(caps.get(n.id) ?? []), v]);
      const value = { term: v, type };
      if (expected === 'sort') sortCheck(value, at);
      return value;
    }
    const placeholder = (missing: boolean): Val => {
      const m = M.fresh(ctx, 'value');
      const type = exp ?? M.fresh(ctx, 'type');
      if (missing) info.missing = true;
      else socketMetas.push({ node: n, info, meta: m });
      if (!w && expected !== 'sort') gaps.push({ info, term: m, type });
      return { term: m, type };
    };
    if (!w) return placeholder(!inferable);
    const value = wired(n, s, w);
    if (!value) return placeholder(false);
    info.fed = value.term;
    if (expected === 'sort') sortCheck(value, { kind: 'wire', wire: w.id });
    if (exp) unify(value.type, exp, { kind: 'wire', wire: w.id });
    // Applying a wired value that is no function would spread its mistake into
    // every type downstream; the wire alone says it.
    if (exp && M.whnf(exp).tag === 'pi' && isItem(value.type)) {
      const stand = M.fresh(ctx, 'value');
      wiredValues.set(stand, value.term);
      return { term: stand, type: exp };
    }
    if (!inferable) return value;
    const m = M.fresh(ctx, 'value');
    socketMetas.push({ node: n, info, meta: m });
    wiredValues.set(m, value.term);
    constraints.push({ kind: 'unify', a: m, b: value.term, at: { kind: 'wire', wire: w.id }, check: { meta: m, rank: rank(n.id) }, demanded: demand });
    return { term: m, type: exp ?? value.type };
  }

  // The value a wire brings, seen through the refinement of every arm it enters.
  function wired(n: Node, s: Socket, w: Wire): Val | undefined {
    const from = nodes.get(w.from.node);
    const at: At = { kind: 'wire', wire: w.id };
    if (!from) { fail(at, 'Source block is gone'); brokenWires.add(w.id); return undefined; }
    const path = zonesBetween(nodes, socketScope(n, s), outletScope(nodes, from, w.from.port));
    if (!path) {
      errors.push({ at, message: 'A pipe cannot leave its zone: what it carries exists only inside it', code: 'wire-scope' });
      brokenWires.add(w.id);
      return undefined;
    }
    let v: Val;
    try {
      v = value(w.from);
    } catch {
      brokenWires.add(w.id);
      return undefined;
    }
    for (const id of path) {
      const z = nodes.get(id)!;
      if (z.kind !== 'arm') continue;
      const sigma = refinements.get(id);
      if (sigma?.size) v = { term: M.substitute(v.term, sigma), type: M.substitute(v.type, sigma) };
      const major = generalized.get(id);
      if (major) v = { ...v, type: M.substitute(v.type, major) };
    }
    return v;
  }

  // Whether values of the type are of a known kind that is not a function.
  const isItem = (type: Term) => {
    const [head] = spine(M.whnf(type));
    return head.tag === 'const' && M.whnf(type).tag !== 'pi';
  };

  // A wired type must be a type: its own type must be a sort.
  function sortCheck(v: Val, at: At) {
    task(at, 'Waiting for a type', () => {
      const t = M.whnf(v.type);
      const [h] = spine(t);
      if (M.isUnsolved(h)) return 'stuck';
      if (t.tag !== 'sort') throw new Fault(at, `This input takes a type, but the pipe carries ${fmt(v.term)} : ${fmt(v.type)}`, 'sort-wanted');
      return 'done';
    });
  }

  const inferableArg = (n: Node, i: number) =>
    inferable(noInfer, n.kind, n.kind === 'const' ? shownName(n.name) : undefined, i) ? 'inferable' : 'plain';

  // Applies sockets arg:0… to a signature.
  function applySignature(n: Node, type: Term, count: number) {
    signatures.set(n.id, type);
    const args: Term[] = [];
    for (let i = 0; i < count; i++) {
      const b = M.whnf(type);
      if (b.tag !== 'pi') throw new Fault({ kind: 'node', node: n.id }, `This block has more pipes than inputs`);
      const v = socket(n, { kind: 'arg', index: i }, b.domain, inferableArg(n, i));
      args.push(v.term);
      type = M.instantiateBinder(b, v.term);
    }
    return { args, type };
  }

  // A blueprint abstracts its node's capped sockets.
  function wrap(n: Node, v: Val): Val {
    const vs = caps.get(n.id) ?? [];
    if (!vs.length) return v;
    return { term: etaContractedFormer(v.term, vs) ?? M.lams(vs, v.term), type: M.pis(vs, v.type) };
  }

  // A type former applied to the abstracted inputs and nothing else of them,
  // such as `List x0`, is the former itself: `List`, not `x0 ↦ List x0`.
  function etaContractedFormer(term: Term, vs: Var[]): Term | undefined {
    const [head, args] = spine(term);
    if (head.tag !== 'const' || args.length < vs.length) return;
    const fixed = args.slice(0, args.length - vs.length);
    if (!vs.every((v, i) => args[fixed.length + i] === v) || fixed.some((a) => vs.some((v) => occurs(v, a)))) return;
    try {
      let type = boardDeclaration(core, head.name).type;
      while (type.tag === 'pi') type = type.body;
      return type.tag === 'sort' ? app(head, ...fixed) : undefined;
    } catch { return; }
  }

  // ---------- values ----------

  const memo = new Map<string, { value?: Val; error?: unknown } | 'busy'>();
  function value(end: End<Outlet>): Val {
    const key = endKey(end);
    if (demand) used.add(end.node);
    const m = memo.get(key);
    if (m === 'busy') throw new Fault({ kind: 'node', node: end.node }, 'These pipes run in a loop');
    if (m) {
      if (m.error) throw m.error;
      return m.value!;
    }
    memo.set(key, 'busy');
    try {
      const n = nodes.get(end.node)!;
      const v = end.port.kind === 'port' ? portValue(n as Zone, end.port.port) : nodeValue(n);
      if (M.exceeds(MAX_TERM, v.term, wiredValues) || M.exceeds(MAX_TERM, v.type, wiredValues)) {
        throw new Fault({ kind: 'node', node: end.node }, 'This value is too large');
      }
      memo.set(key, { value: v });
      (outletInfo.get(n.id) ?? outletInfo.set(n.id, []).get(n.id)!).push({ outlet: end.port, type: v.type, value: v.term });
      return v;
    } catch (error) {
      memo.set(key, { error });
      report(error, { kind: 'node', node: end.node });
      throw error;
    }
  }

  const portTypes = new Map<string, Term>();
  const portSorts = new Map<Var, Term>();
  const gapValues = new Map<string, Term>();
  const portBusy = new Set<string>();
  function portValue(z: Zone, port: string): Val {
    const d = z.ports.find((x) => x.id === port);
    if (!d) throw new Fault({ kind: 'node', node: z.id }, 'This zone has an input with no pipe');
    const v = portVar(z.id, d.id, d.name);
    const key = `${z.id}/${port}`;
    let type = portTypes.get(key);
    if (!type) {
      if (portBusy.has(key)) throw new Fault({ kind: 'node', node: z.id }, 'These pipes run in a loop');
      portBusy.add(key);
      if (z.kind === 'arm') throw new Fault({ kind: 'node', node: z.id }, 'The case’s fields are not known yet');
      if (typedPort(z, port)) {
        const s: Socket = { kind: 'type', port };
        const annotation = socket(z, s, 'sort', wiresTo.has(endKey({ node: z.id, port: s })) ? 'plain' : 'inferable');
        type = annotation.term;
        portSorts.set(v, annotation.type);
      } else {
        const gap = socket(z, { kind: 'gap', port }, undefined, 'plain');
        gapValues.set(key, gap.term);
        type = gap.type;
      }
      const later = new Set(z.ports.slice(z.ports.indexOf(d)).map((x) => portVar(z.id, x.id, x.name)));
      if (anyTerm(M.instantiate(type), (x) => x.tag === 'var' && later.has(x))) {
        throw new Fault({ kind: 'node', node: z.id }, `The type of ${d.name} uses ${d.name} or an input after it`);
      }
      M.prune(later, type);
      portTypes.set(key, type);
      portBusy.delete(key);
      M.types.set(v, type);
    }
    return { term: v, type };
  }

  let machineTypeMemo: Term | undefined;
  function machineType(): Term {
    if (machineTypeMemo) return machineTypeMemo;
    if (!root) throw new Fault({ kind: 'machine' }, 'The level’s frame is missing');
    // Through `value`, so every input's outlet has its type, wired or not.
    const vars = root.ports.map((d) => value({ node: root.id, port: { kind: 'port', port: d.id } }).term as Var);
    const resultType = socket(root, { kind: 'resultType' }, 'sort', 'plain').term;
    machineTypeMemo = M.pis(vars, resultType);
    resultTypeTerm = resultType;
    return machineTypeMemo;
  }
  let resultTypeTerm: Term | undefined;

  // Postponed values: a Build or Match gives a metavariable at once and
  // defines it when its task runs.
  function define(m: Var, value: Term, at: At) {
    if (M.define(m, value) !== OK) throw new Fault(at, `Cannot define the value: ${fmt(value)}`);
  }

  function postponed(n: Node): { out: Var; type: Var; ctx: Var[] } {
    const ctx = zoneCtx('zone' in n ? n.zone : undefined);
    return { out: M.fresh(ctx, 'out', { opaque: true }), type: M.fresh(ctx, 'type', { opaque: true }), ctx };
  }

  // Prop is impredicative; other function types include the domain universe.
  function piSort(n: Node, domains: Val[], codomain: Val) {
    const at: At = { kind: 'node', node: n.id };
    const out = postponed(n).type;
    const level = ({ term, type }: Val) => {
      let s = M.whnf(type);
      if (s.tag !== 'sort' && !M.hasMeta(term)) {
        const t = M.instantiate(term);
        try { s = M.whnf(core.infer(t, M.scope(t))); } catch { /* a socket reports the type fault */ }
      }
      return s.tag === 'sort' ? s.level : undefined;
    };
    task(at, 'Waiting for the function type to be a Type or a Prop', () => {
      const result = level(codomain);
      if (result === undefined) return 'stuck';
      const levels = result === 0 ? [] : domains.map(level);
      if (levels.some((s) => s === undefined)) return 'stuck';
      define(out, { tag: 'sort', level: Math.max(result, ...(levels as number[])) }, at);
      return 'done';
    });
    return out;
  }

  function nodeValue(n: Node): Val {
    switch (n.kind) {
      case 'const': {
        const { name, type } = boardDeclaration(core, n.name);
        const r = applySignature(n, type, n.applyCount ?? piCount(type));
        return wrap(n, { term: app(constant(name), ...r.args), type: r.type });
      }
      case 'sort': return { term: { tag: 'sort', level: n.level }, type: { tag: 'sort', level: n.level + 1 } };
      case 'arrow': {
        const domain = socket(n, { kind: 'domain' }, 'sort', 'plain');
        const codomain = socket(n, { kind: 'codomain' }, 'sort', 'plain');
        return wrap(n, { term: rawPi(variable('unused'), domain.term, codomain.term), type: piSort(n, [domain], codomain) });
      }
      case 'self': {
        const r = applySignature(n, machineType(), root!.ports.length);
        return wrap(n, { term: mkSelf(...r.args), type: r.type });
      }
      case 'build': return buildValue(n);
      case 'match': return matchValue(n);
      case 'lambda': {
        const ports = n.ports.map((d) => {
          const open = isAbstracted(n, { kind: 'gap', port: d.id });
          const v = portValue(n, d.id);
          const arg = open ? undefined : gapValue(n, d.id);
          return { v: v.term as Var, type: v.type, arg };
        });
        const body = socket(n, { kind: 'result' }, undefined, 'plain');
        let term = body.term, type = body.type;
        for (const d of [...ports].reverse()) {
          if (d.arg) {
            term = app(M.lam(d.v, d.type, term), d.arg);
            type = M.substitute(type, new Map([[d.v, d.arg]]));
          } else {
            term = M.lam(d.v, d.type, term);
            type = M.pi(d.v, d.type, type);
          }
        }
        return { term, type };
      }
      case 'pi': {
        const vars = n.ports.map((d) => portValue(n, d.id).term as Var);
        const body = socket(n, { kind: 'result' }, 'sort', 'plain');
        const domains = vars.map((v) => ({ term: M.types.get(v)!, type: portSorts.get(v)! }));
        return { term: M.pis(vars, body.term), type: piSort(n, domains, body) };
      }
      default: throw new Fault({ kind: 'node', node: n.id }, `No value for ${n.kind}`);
    }
  }

  // A λ gap's value, elaborated along with its port's type.
  function gapValue(n: Zone, port: string): Term {
    portValue(n, port);
    return gapValues.get(`${n.id}/${port}`)!;
  }

  function buildValue(n: BuildNode): Val {
    const fn = socket(n, { kind: 'fn' }, undefined, 'plain');
    const p = postponed(n);
    const args: Term[] = [];
    let type = fn.type;
    // Set once nothing else can say whether the result takes more inputs.
    let closed = false;
    const at: At = { kind: 'node', node: n.id };
    const apply = task(at, 'Waiting for the function’s type', () => {
      for (;;) {
        if (n.applyCount !== undefined && args.length >= n.applyCount) break;
        const b = M.whnf(type);
        if (b.tag === 'pi') {
          const v = socket(n, { kind: 'arg', index: args.length }, b.domain, inferableArg(n, args.length));
          args.push(v.term);
          type = M.instantiateBinder(b, v.term);
          continue;
        }
        if (M.isUnsolved(spine(b)[0])) {
          if (closed) break;
          return 'stuck';
        }
        if (!args.length) throw new Fault(at, `Build takes a function, but the pipe carries ${fmt(fn.type)}`);
        break;
      }
      if (args.length) applications.set(n.id, { count: args.length, more: M.whnf(type).tag === 'pi' });
      signatures.set(n.id, fn.type);
      // Apply a blueprinted Self in place, so the recursion check sees the
      // decreasing argument at the call.
      let f = M.instantiate(fn.term);
      const rest = [...args];
      let body = f;
      while (body.tag === 'lam') body = body.body;
      if (body.tag === 'self') while (f.tag === 'lam' && rest.length) f = M.instantiateBinder(f, rest.shift()!);
      const v = wrap(n, { term: app(f, ...rest), type });
      define(p.type, v.type, at);
      define(p.out, v.term, at);
      return 'done';
    }, { socket: { kind: 'fn' } });
    apply.close = () => !closed && args.length > 0 && (closed = true);
    return { term: p.out, type: p.type };
  }

  // ---------- Match ----------

  const refinements = new Map<NodeId, Map<Var, Term>>();
  const openedArms = new Set<NodeId>();
  const impossibleArms = new Map<NodeId, Set<string>>();
  // Keep the scrutinee's identity in terms when the core generalizes a
  // hypothesis, so structural Self still sees the original argument.
  const generalized = new Map<NodeId, Map<Var, Term>>();

  function matchValue(m: MatchNode): Val {
    const scrutinee = socket(m, { kind: 'scrutinee' }, undefined, 'plain');
    const p = postponed(m);
    const at: At = { kind: 'node', node: m.id };
    const arms = machine.nodes.filter((a): a is ArmZone => a.kind === 'arm' && a.match === m.id);
    task(at, 'Match has no cases yet: the type of the value it splits is not known.', () => {
      const t = M.whnf(scrutinee.type);
      const [head, actual] = spine(t);
      if (M.isUnsolved(head)) return 'stuck';
      let family;
      try { family = head.tag === 'const' ? core.declaration(head.name) : undefined; } catch { /* not a constant */ }
      if (family?.kind !== 'inductive' || actual.length !== family.arity) {
        const w = wiresTo.get(endKey({ node: m.id, port: { kind: 'scrutinee' } }));
        throw new Fault(w ? { kind: 'wire', wire: w.id } : at, `Match has no cases: ${noArms(head, fmt(scrutinee.term), fmt(t))}.`);
      }
      const P = family.parameters;
      const params = actual.slice(0, P);
      const actualIndices = actual.slice(P);
      // Index sockets and the motive.
      let indexType = M.whnf(params.reduce((ty: Term, x) => M.instantiateBinder(M.whnf(ty) as Term & { tag: 'pi' }, x), family.type));
      const indices: Term[] = [];
      const ivars: Var[] = [];
      for (let j = 0; j < actualIndices.length; j++) {
        const b = M.whnf(indexType);
        if (b.tag !== 'pi') throw new Fault(at, 'Malformed family');
        const v = socket(m, { kind: 'index', index: j }, b.domain, 'inferable');
        unify(v.term, actualIndices[j], { kind: 'socket', node: m.id, socket: { kind: 'index', index: j } });
        indices.push(v.term);
        const iv = M.local(b.v.hint === 'unused' ? 'i' : b.v.hint, b.domain);
        ivars.push(iv);
        indexType = M.instantiateBinder(b, iv);
      }
      const major = app(constant(family.name), ...params, ...ivars);
      const x = M.local('x', major);
      const motiveSocket: Socket = { kind: 'motive' };
      const motiveWire = wiresTo.get(endKey({ node: m.id, port: motiveSocket }));
      let motive: Term;
      let motiveChecked: Task | undefined;
      if (motiveWire || isAbstracted(m, motiveSocket)) {
        motive = socket(m, motiveSocket, undefined, 'plain').term;
        motiveChecked = motiveCheck(m, motive, ivars, x, family.elimination === 'prop' ? family.name : undefined);
      } else {
        const info = record(m, motiveSocket, { inferable: true });
        motive = M.fresh(nodeCtx(m, motiveSocket), 'motive', {
          motive: { binders: [...ivars, x].map((v) => ({ v, type: M.types.get(v)! })), discriminants: [...indices, scrutinee.term] },
        });
        socketMetas.push({ node: m, info, meta: motive as Var });
      }
      const withParameters = (type: Term) => params.reduce((ty: Term, arg) =>
        M.instantiateBinder(M.whnf(ty) as Term & { tag: 'pi' }, arg), type);
      if (!motiveChecked && family.elimination === 'prop') motiveCheck(m, motive, ivars, x, family.name);
      const typeOf = wrap(m, { term: scrutinee.term, type: app(motive, ...indices, scrutinee.term) });
      if (motiveChecked) {
        // Check a written motive's inputs in its own binder context before
        // checking its applications, which can conflate a binder and a local.
        const check = motiveChecked;
        task(at, 'Match’s output waits for its result type', () => {
          if (!check.done) return 'stuck';
          define(p.type, typeOf.type, at);
          return 'done';
        });
      } else define(p.type, typeOf.type, at);
      let active: ArmZone[] | undefined;
      let complete = false;
      const built = new Map<NodeId, Arm>();
      const finish = () => {
        if (!complete || !active || built.size < active.length) return;
        const term = mkMatch(scrutinee.term, indices, motive, active.map((a) => built.get(a.id)!));
        define(p.out, wrap(m, { term, type: typeOf.type }).term, at);
      };
      task(at, 'Waiting for the type of the value Match splits', () => {
        if (actualIndices.length && [...params, ...actualIndices].some(M.hasMeta)) return 'stuck';
        const impossible = new Set<string>();
        if (actualIndices.length) {
          const actual = actualIndices.map((i) => M.instantiate(i));
          for (const ctor of family.constructors.values()) {
            let type = withParameters(ctor.type);
            for (let i = 0; i < ctor.fields; i++) {
              type = M.instantiateBinder(M.whnf(type) as Term & { tag: 'pi' }, variable('field'));
            }
            if (core.unreachable(actual, spine(M.whnf(type))[1].slice(P))) impossible.add(ctor.name);
          }
        }
        impossibleArms.set(m.id, impossible);
        active = arms.filter((a) => !impossible.has(a.ctor));
        for (const ctor of family.constructors.keys()) {
          if (!impossible.has(ctor) && !active.some((a) => a.ctor === ctor)) throw new Fault(at, `Missing case for ${ctor}`);
        }
        complete = true;
        finish();
        return 'done';
      });
      for (const a of arms) {
        const ctor = family.constructors.get(a.ctor);
        if (!ctor) { fail({ kind: 'node', node: a.id }, `${a.ctor} is not a constructor of ${family.name}`); continue; }
        task({ kind: 'node', node: a.id }, 'Waiting for the type of the value Match splits', () => {
          if (!active) return 'stuck';
          if (!active.includes(a)) return 'done';
          // A wired motive that does not fit would make the arms' types ill-formed.
          if (motiveChecked && !motiveChecked.done) return 'stuck';
          let type = withParameters(ctor.type);
          if (a.ports.length !== ctor.fields) throw new Fault({ kind: 'node', node: a.id }, `${a.ctor} needs ${ctor.fields} inputs`);
          const fields = a.ports.map((d) => {
            const b = M.whnf(type) as Term & { tag: 'pi' };
            const v = portVar(a.id, d.id, d.name);
            M.types.set(v, b.domain);
            portTypes.set(`${a.id}/${d.id}`, b.domain);
            type = M.instantiateBinder(b, v);
            return v;
          });
          const [, ctorArgs] = spine(M.whnf(type));
          const ctorIndices = ctorArgs.slice(P);
          const actual = actualIndices.map((t) => M.instantiate(t));
          const fixed = params.map((t) => M.instantiate(t));
          const sigma = core.refine(actual, fixed, ctorIndices);
          const s = M.instantiate(scrutinee.term);
          const ctorTerm = app(constant(ctor.name), ...params, ...fields);
          if (M.isLocal(s) && core.generalizesScrutinee(s, M.instantiate(motive), fixed, actual)) {
            if (zoneCtx(m.zone).some((v) => { const t = M.types.get(v); return t && occurs(s, M.instantiate(t)); })) {
              generalized.set(a.id, new Map([[s, ctorTerm]]));
            } else if (sigma.size === actual.length && !sigma.has(s)) {
              sigma.set(s, ctorTerm);
            }
          }
          refinements.set(a.id, sigma);
          openedArms.add(a.id);
          let expected = app(motive, ...ctorIndices, ctorTerm);
          const computed = new Map([...sigma].filter(([v]) => v !== s && !actual.includes(v)));
          if (computed.size) {
            // Refine variables below constructors even if the motive did not
            // abstract them. Wait for the motive before substituting in it.
            const application = expected;
            const armAt: At = { kind: 'node', node: a.id };
            const refined = M.fresh(zoneCtx(a.id), 'arm type', { opaque: true });
            task(armAt, 'Waiting for Match’s result type', () => {
              if (M.isUnsolved(spine(M.instantiate(motive))[0])) return 'stuck';
              define(refined, M.substitute(application, computed), armAt);
              return 'done';
            });
            expected = refined;
          }
          armExpected.set(a.id, { expected, fields });
          const body = socket(a, { kind: 'result' }, expected, 'plain');
          built.set(a.id, mkArm(ctor.name, fields, M.elimDeps(new Set(fields), body.term)));
          sweep();
          finish();
          return 'done';
        });
      }
      matchInfo.set(m.id, { motive, discriminants: [...indices.map((_, j): Port => ({ kind: 'index', index: j })), { kind: 'scrutinee' }] });
      return 'done';
    }, { socket: { kind: 'scrutinee' } });
    return { term: p.out, type: p.type };
  }
  const armExpected = new Map<NodeId, { expected: Term; fields: Var[] }>();

  const matchInfo = new Map<NodeId, { motive: Term; discriminants: Port[] }>();

  // A wired motive takes the indices and the scrutinee to a sort, Prop for a
  // family that eliminates only into Prop.
  function motiveCheck(m: MatchNode, motive: Term, ivars: Var[], x: Var, propOnly?: string): Task {
    const at: At = { kind: 'socket', node: m.id, socket: { kind: 'motive' } };
    const fed = machine.wires.some((w) => w.from.node === m.id || (w.to.node === m.id && w.to.port.kind === 'motive'));
    const check = task(at, 'Match’s result type is not known yet', () => {
      const applied = M.whnf(app(motive, ...ivars, x));
      if (M.hasMeta(applied)) return 'stuck';
      let t: Term;
      try { t = M.whnf(core.infer(applied, M.scope(applied))); } catch { throw new Fault(at, `The result type does not fit Match’s value`); }
      if (t.tag !== 'sort') throw new Fault(at, `Match’s result type must be a type`);
      if (propOnly && t.level !== 0) throw new Fault(at, `A Match on a proof of ${propOnly} can only make a proof, not a value`);
      return 'done';
    });
    // Arms are filled before the output is wired as often as after.
    check.early = !fed;
    return check;
  }

  // ---------- the board ----------

  // A node is ready once every arm around it is open.
  function ready(n: Node): boolean {
    for (let z = parentZone(nodes, n); z !== undefined;) {
      const zone = nodes.get(z);
      if (!zone) return true;
      if (zone.kind === 'arm' && !openedArms.has(z)) return false;
      z = parentZone(nodes, zone);
    }
    return true;
  }

  // Elaborate what nothing reads yet, so sockets and outlets get their types.
  const swept = new Set<NodeId>();
  function sweep() {
    for (const n of machine.nodes) {
      if (swept.has(n.id) || !ready(n) || (n.kind === 'arm' && !openedArms.has(n.id))) continue;
      swept.add(n.id);
      const outer = demand;
      demand = false;
      try {
        if (isZone(n)) for (const d of n.ports) value({ node: n.id, port: { kind: 'port', port: d.id } });
        if (n.kind !== 'arm' && n.kind !== 'machine') value({ node: n.id, port: { kind: 'out' } });
      } catch { /* reported where it arose */ } finally { demand = outer; }
    }
  }

  let body: Term | undefined;
  let type: Term | undefined;
  if (!root) fail({ kind: 'machine' }, 'The level’s frame is missing');
  else {
    try {
      type = machineType();
      const result = socket(root, { kind: 'result' }, resultTypeTerm!, 'plain');
      const vars = root.ports.map((d) => portVar(root.id, d.id, d.name));
      body = M.lams(vars, result.term);
    } catch (e) {
      report(e, { kind: 'machine' });
    }
  }
  sweep();
  solve();

  // ---------- results ----------

  for (const c of constraints) {
    if (c.done) continue;
    if (c.kind === 'unify' && c.at && !M.hasMeta(c.a) && !M.hasMeta(c.b)) mismatch(c);
  }
  const blamed = new Set(errors.map((e) => (e.at.kind === 'node' || e.at.kind === 'socket' ? e.at.node : '')));
  for (const c of constraints) {
    if (c.done || c.kind !== 'task' || c.early) continue;
    const node = c.at.kind === 'node' || c.at.kind === 'socket' ? c.at.node : undefined;
    if (node && blamed.has(node)) continue;
    if (node && c.unwired && !wiresTo.has(endKey({ node, port: c.unwired.socket }))) {
      if (c.unwired.message) fail(c.at, c.unwired.message);
      continue;
    }
    fail(c.at, c.pendingMessage);
  }
  // A tag writes what the wire brings, not the equal value inference found
  // first: `2 + 2 = 4` stays so once `same` proves it.
  const labels = new Map<Var, Term>();
  const faulty = new Set(errors.flatMap((e) => (e.at.kind === 'wire' ? [e.at.wire] : [])));
  for (const { info, meta } of socketMetas) {
    const w = info.wire && !faulty.has(info.wire) ? wiredValues.get(meta) : undefined;
    if (w) M.overridesFor(meta, w, labels);
  }
  for (const { info, meta } of socketMetas) {
    const v = M.instantiate(meta, labels);
    if (info.wire) continue;
    if (v !== meta && info.socket.kind !== 'motive') info.value = v;
    if (M.hasMeta(v)) info.missing = true;
    else info.filled = v;
  }
  for (const { info, type } of gaps) {
    if (info.missing && !M.hasMeta(type)) info.expected ??= type;
  }
  for (const [id, list] of sockets) {
    const n = nodes.get(id)!;
    for (const info of list) {
      if (info.expected) info.expected = M.instantiate(info.expected, labels);
      if (info.missing && !(info.wire && brokenWires.has(info.wire))) {
        errors.push({ at: { kind: 'socket', node: n.id, socket: info.socket }, gap: true,
          message: info.inferable ? 'Nothing else settles this input, so it needs a pipe' : 'This input needs a pipe' });
      }
    }
  }
  for (const [node, list] of outletInfo) for (const o of list) {
    if (o.type) o.type = takenType(node, o.outlet, M.instantiate(o.type, labels));
    if (o.value) o.value = M.instantiate(o.value, labels);
  }
  // A “same” left to infer its value reads as the claim it proves, not as the
  // side inference happened to take: `2 + 2 = 4`, not `2 + 2 = 2 + 2`.
  for (const w of machine.wires) {
    const from = nodes.get(w.from.node);
    if (from?.kind !== 'const' || from.name !== 'Eq.refl' || faulty.has(w.id) || sockets.get(from.id)?.some((q) => q.wire)) continue;
    const asked = sockets.get(w.to.node)?.find((q) => q.wire === w.id)?.expected;
    const out = outletInfo.get(from.id)?.[0];
    if (asked && out && !M.hasMeta(asked)) out.type = asked;
  }

  const result: Elaboration = {
    name: machine.name, sockets, outlets: outletInfo, applications, signatures, errors, metas: M, refinements, impossibleArms,
    mentions: mentions(),
    waiting: machine.nodes.filter((n) => !ready(n)).map((n) => n.id),
    unused: machine.nodes.filter((n) => n.kind !== 'machine' && !used.has(n.id)).map((n) => n.id),
  };
  if (body && type) {
    const overrides = new Map<Var, Term>();
    for (const [m, w] of wiredValues) M.overridesFor(m, w, overrides);
    const def = { name: machine.name, type: M.instantiate(type, overrides), body: M.instantiate(body, overrides) };
    const complete = !M.hasMeta(def.type) && !M.hasMeta(def.body);
    if (complete && !errors.length) result.definition = def;
    else if (complete) result.candidate = def;
    else if (!M.hasMeta(def.type) && errors.every(isGapError)) {
      // Do not guess missing types, or hand Lean a recursive definition
      // whose termination would depend on placeholders.
      for (const gap of gaps) {
        const expected = M.instantiate(gap.type, overrides);
        if (gap.info.missing && M.hasMeta(gap.term) && !M.hasMeta(expected)) {
          M.overridesFor(gap.term, { tag: 'sorry', type: expected }, overrides);
        }
      }
      const draft = M.instantiate(body, overrides);
      if (!M.hasMeta(draft) && anyTerm(draft, (t) => t.tag === 'sorry') && !anyTerm(draft, (t) => t.tag === 'self')) {
        result.draft = { ...def, body: draft };
      }
    }
  }
  return result;

  // A block that cannot say what it makes yet, such as a Match with no
  // value to split, still makes what the socket it is wired to takes.
  function takenType(node: NodeId, outlet: Outlet, type: Term): Term {
    if (!M.isUnsolved(type)) return type;
    for (const c of constraints) {
      if (c.done || c.kind !== 'unify' || c.at?.kind !== 'wire' || M.instantiate(c.a) !== type || M.hasMeta(c.b)) continue;
      const from = machine.wires[ages.get(c.at.wire)! - 1].from;
      if (endKey(from) === endKey({ node, port: outlet })) return M.instantiate(c.b);
    }
    return type;
  }

  // ---------- mentions ----------

  function mentions(): Mention[] {
    const out: Mention[] = [];
    // An unsolved type may come to depend on a variable, but mentions none yet.
    const uses = (v: Var, t: Term) => occurs(v, M.bare(M.instantiate(t)));
    const add = (node: NodeId, port: Port, on: Port[]) => { if (on.length) out.push({ node, port, on }); };
    const telescope = (node: NodeId, t: Term, ports: Port[], resultPort: Port) => {
      const seen: [Var, Port][] = [];
      for (const port of ports) {
        const b = M.whnf(t);
        if (b.tag !== 'pi') return;
        add(node, port, seen.filter(([v]) => uses(v, b.domain)).map(([, p]) => p));
        seen.push([b.v, port]);
        t = b.body;
      }
      add(node, resultPort, seen.filter(([v]) => uses(v, t)).map(([, p]) => p));
    };
    const args = (n: number): Port[] => Array.from({ length: n }, (_, i) => ({ kind: 'arg', index: i }));
    const out_: Port = { kind: 'out' };
    for (const n of machine.nodes) {
      const count = (sockets.get(n.id) ?? []).filter((s) => s.socket.kind === 'arg').length;
      try {
        if (n.kind === 'const') telescope(n.id, boardDeclaration(core, n.name).type, args(count), out_);
        else if (n.kind === 'self' && machineTypeMemo) telescope(n.id, M.instantiate(machineTypeMemo), args(count), out_);
        else if (n.kind === 'build') {
          const w = wiresTo.get(endKey({ node: n.id, port: { kind: 'fn' } }));
          const source = w && memo.get(endKey(w.from));
          if (source && source !== 'busy' && source.value) telescope(n.id, M.instantiate(source.value.type), args(count), out_);
        } else if (n.kind === 'match') {
          const info = matchInfo.get(n.id);
          if (!info) continue;
          let body = M.instantiate(info.motive);
          const on: Port[] = [{ kind: 'motive' }];
          if (!M.hasMeta(body)) {
            for (const port of info.discriminants) {
              if (body.tag !== 'lam') break;
              if (occurs(body.v, body.body)) on.push(port);
              body = body.body;
            }
          }
          add(n.id, out_, on);
        } else if (n.kind === 'arm') {
          const info = armExpected.get(n.id);
          if (!info) continue;
          const ports: Port[] = n.ports.map((d) => ({ kind: 'port', port: d.id }));
          info.fields.forEach((_, i) => {
            const t = M.instantiate(M.types.get(info.fields[i])!);
            add(n.id, ports[i], info.fields.slice(0, i).flatMap((v, j) => (uses(v, t) ? [ports[j]] : [])));
          });
          const expected = M.instantiate(info.expected);
          if (!M.hasMeta(expected)) add(n.id, { kind: 'result' }, info.fields.flatMap((v, j) => (uses(v, expected) ? [ports[j]] : [])));
        }
        if (isZone(n) && n.kind !== 'arm') {
          const vars = n.ports.map((d) => portVar(n.id, d.id, d.name));
          const ports: Port[] = n.ports.map((d) => ({ kind: 'port', port: d.id }));
          n.ports.forEach((d, i) => {
            const t = portTypes.get(`${n.id}/${d.id}`);
            if (t) add(n.id, ports[i], vars.slice(0, i).flatMap((v, j) => (uses(v, t) ? [ports[j]] : [])));
          });
          if (n.kind === 'machine' && resultTypeTerm) {
            const t = M.instantiate(resultTypeTerm);
            add(n.id, { kind: 'result' }, vars.flatMap((v, j) => (uses(v, t) ? [ports[j]] : [])));
          }
        }
      } catch { /* no signature to read */ }
    }
    return out;
  }
}

// How far downstream each node is: one more than the furthest node wired
// into it. Parameters are sources; Self comes after the statement.
function dataflowRank(machine: Machine) {
  const into = new Map<NodeId, NodeId[]>();
  const edge = (to: NodeId, from: NodeId) => (into.get(to) ?? into.set(to, []).get(to)!).push(from);
  const root = rootOf(machine);
  for (const w of machine.wires) {
    if (w.from.port.kind === 'port') continue;
    if (w.to.node === root?.id && w.to.port.kind === 'result') continue;
    edge(w.to.node, w.from.node);
  }
  for (const n of machine.nodes) if (n.kind === 'self' && root) edge(n.id, root.id);
  const ranks = new Map<NodeId, number | null>();
  const rank = (id: NodeId): number => {
    if (ranks.has(id)) return ranks.get(id) ?? 0;
    ranks.set(id, null);
    const r = 1 + Math.max(-1, ...(into.get(id) ?? []).map(rank));
    ranks.set(id, r);
    return r;
  };
  return rank;
}

