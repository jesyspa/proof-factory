// Turns core terms into a machine graph, without layout. Holes in a term,
// `{ tag: 'hole' }`, stay unwired for the elaborator to fill in.
import type { LevelTerms } from '../campaign/elaborate.mjs';
import { parseNoInfer } from '../campaign/no-infer.mjs';
import type { Chapter } from '../campaign/schema.mjs';
import type { Core } from '../core/checker.ts';
import { floorConstant } from '../core/notation.ts';
import { anyTerm, occurs, spine } from '../core/terms.ts';
import type { Lam, Pi, Term, Var } from '../core/terms.ts';
import type { Blueprint, ConstNode, ZonePort, LambdaZone, Machine, Node, NodeId, Outlet, Socket, Wire, Workspace, Zone } from './graph.ts';

type Source = { node: NodeId; port: Outlet } | null;

const unnamed = (hint: string) => !hint || hint === '_' || hint === 'unused';

// The names the term gives its parameters.
function writtenNames({ docks, resultType, body }: LevelTerms) {
  const names = new Set(docks.map((d) => d.name));
  for (const term of [...docks.map((d) => d.type), resultType, body]) {
    anyTerm(term, (t) => {
      if (t.tag === 'lam' || t.tag === 'pi') names.add(t.v.hint);
      if (t.tag === 'match') for (const arm of t.arms) for (const v of arm.fields) names.add(v.hint);
      return false;
    });
  }
  return names;
}

// arity(name) is a constant's number of Π binders, or undefined if unknown.
// With `locked`, the statement's nodes and wires are locked, as a job's are.
export function importMachine(def: LevelTerms, { arity, constantName = (name) => name, locked = false, detached = false }:
  { arity: (name: string) => number | undefined; constantName?: (name: string) => string; locked?: boolean; detached?: boolean }): Machine {
  const nodes: Node[] = [];
  const wires: Wire[] = [];
  let next = 1;
  const id = (prefix: string) => `${prefix}${next++}`;
  let lock = locked;
  const add = <N extends Node>(n: N): N => {
    if (lock) n.locked = true;
    nodes.push(n);
    return n;
  };
  const wire = (from: Source, node: NodeId, port: Socket) => {
    if (!from) return;
    const w: Wire = { id: id('w'), from, to: { node, port } };
    if (lock) w.locked = true;
    wires.push(w);
  };
  const scope = new Map<Var, Source>();
  // An unnamed parameter is `h`, numbered where that name is already taken.
  const taken = writtenNames(def);
  const portName = (hint: string) => {
    if (!unnamed(hint)) return hint;
    let name = 'h';
    for (let i = 1; taken.has(name); i++) name = `h${i}`;
    taken.add(name);
    return name;
  };
  const out = (node: NodeId): Source => ({ node, port: { kind: 'out' } });

  function emit(term: Term, zone: NodeId): Source {
    switch (term.tag) {
      case 'hole': return null;
      case 'var': {
        const src = scope.get(term);
        if (src === undefined) throw new Error(`Unbound variable ${term.hint}`);
        return src;
      }
      case 'sort': return out(add({ kind: 'sort', id: id('n'), zone, level: term.level }).id);
      case 'pi':
        if (!occurs(term.v, term.body)) {
          const n = add({ kind: 'arrow', id: id('n'), zone });
          wire(emit(term.domain, zone), n.id, { kind: 'domain' });
          wire(emit(term.body, zone), n.id, { kind: 'codomain' });
          return out(n.id);
        }
        return binderZone(term, zone, []);
      case 'lam': return binderZone(term, zone, []);
      case 'match': return matchNode(term, zone);
      case 'self': return block({ kind: 'self', id: id('n'), zone }, term.args, zone);
      case 'app': {
        const [head, args] = spine(term);
        // A `let` adds no zone: every use is wired from the one value.
        if (head.tag === 'lam' && head.shared) {
          const [value, ...rest] = args;
          scope.set(head.v, emit(value, zone));
          const src = emit(head.body, zone);
          return rest.length ? applyBuild(src, rest, zone) : src;
        }
        if (head.tag === 'lam') return binderZone(head, zone, args);
        if (head.tag === 'const') {
          const n = arity(head.name);
          if (n === undefined) throw new Error(`Unknown constant ${head.name}`);
          const own = args.slice(0, n);
          const src = constBlock(head.name, own, n, zone);
          return args.length > n ? applyBuild(src, args.slice(n), zone) : src;
        }
        return applyBuild(emit(head, zone), args, zone);
      }
      case 'const': {
        const n = arity(term.name);
        if (n === undefined) throw new Error(`Unknown constant ${term.name}`);
        return constBlock(term.name, [], n, zone);
      }
      default: throw new Error(`Cannot import ${term.tag}`);
    }
  }

  // Missing arguments are abstracted: partial application is a blueprint.
  function constBlock(name: string, args: Term[], n: number, zone: NodeId): Source {
    const node: ConstNode = add({ kind: 'const', id: id('n'), zone, name: constantName(name), applyCount: n });
    if (args.length < n) {
      node.blueprint = { abstract: [] };
      for (let i = args.length; i < n; i++) node.blueprint.abstract.push({ socket: { kind: 'arg', index: i }, name: `x${i}` });
    }
    args.forEach((a, i) => wire(emit(a, zone), node.id, { kind: 'arg', index: i }));
    return out(node.id);
  }

  function block(node: Node, args: readonly Term[], zone: NodeId): Source {
    add(node);
    args.forEach((a, i) => wire(emit(a, zone), node.id, { kind: 'arg', index: i }));
    return out(node.id);
  }

  function applyBuild(fn: Source, args: readonly Term[], zone: NodeId): Source {
    const n = add({ kind: 'build', id: id('n'), zone, applyCount: args.length });
    wire(fn, n.id, { kind: 'fn' });
    args.forEach((a, i) => wire(emit(a, zone), n.id, { kind: 'arg', index: i }));
    return out(n.id);
  }

  // Parameters enter the zone with their types wired inside it.
  function fillZone(zone: Zone, binders: { v: Var; type: Term | null }[], typed: (i: number) => boolean) {
    binders.forEach(({ v, type }, i) => {
      const port = zone.ports[i];
      if (typed(i) && type && type.tag !== 'hole') wire(emit(type, zone.id), zone.id, { kind: 'type', port: port.id });
      scope.set(v, { node: zone.id, port: { kind: 'port', port: port.id } });
    });
  }

  // Consecutive Π or λ binders share one zone, but a λ marked `nested` opens its own; a Π stops at an unused binder,
  // which is an arrow. A λ applied to arguments takes them in the gaps of its
  // first ports and abstracts the rest; extra arguments go to a Build.
  function binderZone(term: Pi | Lam, outer: NodeId, args: readonly Term[]): Source {
    const binders: { v: Var; type: Term }[] = [];
    let t: Term = term;
    for (; t.tag === term.tag && (t.tag === 'lam' ? t === term || !t.nested : occurs(t.v, t.body)); t = t.body) binders.push({ v: t.v, type: t.domain });
    const ports: ZonePort[] = binders.map(({ v }) => ({ id: id('d'), name: portName(v.hint) }));
    // A gap infers its type from the incoming wire. Keep written annotations
    // by leaving the λ abstract and applying it through Build instead.
    const annotated = binders.slice(0, args.length).some(({ type }) => type.tag !== 'hole');
    const applied = annotated ? [] : args.slice(0, ports.length);
    let zone: Zone;
    if (term.tag === 'pi') zone = add({ kind: 'pi', id: id('n'), zone: outer, ports });
    else {
      const lambda: LambdaZone = add({ kind: 'lambda', id: id('n'), zone: outer, ports });
      const open = ports.slice(applied.length);
      if (open.length) lambda.blueprint = { abstract: open.map((d) => ({ socket: { kind: 'gap', port: d.id }, name: d.name })) } satisfies Blueprint;
      zone = lambda;
    }
    const gaps = applied.map((a) => emit(a, outer));
    fillZone(zone, binders, (i) => term.tag === 'pi' || i >= applied.length);
    wire(emit(t, zone.id), zone.id, { kind: 'result' });
    gaps.forEach((src, i) => wire(src, zone.id, { kind: 'gap', port: ports[i].id }));
    const src = out(zone.id);
    return args.length > applied.length ? applyBuild(src, args.slice(applied.length), outer) : src;
  }

  function matchNode(term: Term & { tag: 'match' }, zone: NodeId): Source {
    const m = add({ kind: 'match', id: id('n'), zone });
    wire(emit(term.scrutinee, zone), m.id, { kind: 'scrutinee' });
    term.indices.forEach((t, j) => wire(emit(t, zone), m.id, { kind: 'index', index: j }));
    wire(emit(term.motive, zone), m.id, { kind: 'motive' });
    for (const { ctor, fields, body } of term.arms) {
      const arm = add({ kind: 'arm', id: id('n'), match: m.id, ctor, ports: fields.map((v) => ({ id: id('d'), name: portName(v.hint) })) });
      fillZone(arm, fields.map((v) => ({ v, type: null })), () => false);
      wire(emit(body, arm.id), arm.id, { kind: 'result' });
    }
    return out(m.id);
  }

  const root = add({ kind: 'machine', id: id('n'), ports: def.docks.map((d) => ({ id: id('d'), name: portName(d.name) })) });
  fillZone(root, def.docks.map((d) => ({ v: d.v, type: d.type })), () => true);
  wire(emit(def.resultType, root.id), root.id, { kind: 'resultType' });
  lock = false;
  const output = emit(def.body, root.id);
  if (!detached) wire(output, root.id, { kind: 'result' });
  return { name: def.name, nodes, wires };
}

const piArity = (t: Term) => {
  let n = 0;
  for (; t.tag === 'pi'; t = t.body) n++;
  return n;
};

// A chapter as one workspace: its types, then every job's reference solution
// as a machine, each a constant to the jobs after it.
// Bare references in old boards keep their meaning; new references to a
// machine that shares a prelude name must specify which one they mean.
export function machineBlockName(core: Core, name: string) {
  try { core.declaration(name); return floorConstant(name); } catch { return name; }
}

// `terms` holds the chapter's library entries, then its levels.
export function importChapter(chapter: Chapter, core: Core, terms: LevelTerms[]): Workspace {
  const ports = new Map(terms.map((t) => [t.name, t.docks.length]));
  const arity = (name: string) => {
    if (ports.has(name)) return ports.get(name);
    try { return piArity(core.declaration(name).type); } catch { return undefined; }
  };
  return {
    ...(chapter.types ? { types: chapter.types } : {}),
    machines: terms.map((t, i) => importMachine(t, { arity, locked: true,
      constantName: (name) => terms.slice(0, i).some((d) => d.name === name) ? machineBlockName(core, name) : name,
    })),
    noInfer: Object.fromEntries(chapter.levels.map((level, i) => [level.id, parseNoInfer(level.noInfer)])),
  };
}
