// What each wire and Match arm input of a board carries for one choice of the machine's inputs.
// No DOM here.
import { evaluate, readable } from '../campaign/behavior.mjs';
import { shownNames } from '../campaign/names.mjs';
import type { Core } from '../core/checker.ts';
import { floorConstant, numeral } from '../core/notation.ts';
import { show, coreHooks } from '../core/show.ts';
import { app, constant, replaceSelf, spine, substitute } from '../core/terms.ts';
import type { Term, Var } from '../core/terms.ts';
import { isAbstracted, isZone, parentZone, portKey, rootOf, socketScope } from './graph.ts';
import type { Machine, Node, NodeId, Wire } from './graph.ts';
import type { Shift } from './level.ts';
import type { MachineResult } from './workspace.ts';

// Input names to the expressions an author chose for them.
export type Example = Record<string, string>;

export function exampleInputs(shift: Shift, i: number, statement: string, example: Example): Map<string, Term> {
  return new Map(Object.entries(example).map(([name, expression]) => {
    const { docks, body } = shift.boardTerms(i, statement, expression);
    if (!docks.some((d) => d.name === name)) throw new Error(`no input ${name}`);
    return [name, earlierJobs(body, (job) => { const j = shift.index.get(job); return j !== undefined && j < i; })];
  }));
}

// A job with a type input has no clear example: its values show none.
export const takesType = (t: Term): boolean => t.tag === 'sort' || (t.tag === 'pi' && takesType(t.body));
export function hasTypeInput(shift: Shift, i: number, statement: string): boolean {
  return shift.boardTerms(i, statement, '_').docks.some((d) => takesType(d.type));
}

// What a solved job feeds the function it outputs.
export const toolInputs = (shift: Shift, i: number, statement: string, expressions: string[]): Term[] =>
  expressions.map((expression) => shift.boardTerms(i, statement, expression).body);

// An example may name an earlier job, which the checker declares as a machine.
function earlierJobs(term: Term, earlier: (name: string) => boolean): Term {
  const go = (t: Term): Term => {
    switch (t.tag) {
      case 'const': return earlier(t.name) ? constant(floorConstant(t.name)) : t;
      case 'app': return { ...t, fn: go(t.fn), args: t.args.map(go) };
      case 'lam': case 'pi': return { ...t, domain: go(t.domain), body: go(t.body) };
      case 'match': return { ...t, scrutinee: go(t.scrutinee), indices: t.indices.map(go), motive: go(t.motive),
        arms: t.arms.map((a) => ({ ...a, body: go(a.body) })) };
      case 'self': return { ...t, args: t.args.map(go) };
      default: return t;
    }
  };
  return go(term);
}

// An example as the board writes it, for picking it.
export function exampleLabel(shift: Shift, i: number, statement: string, example: Example, core: Core): string {
  return inputsLabel(shift, i, statement, exampleInputs(shift, i, statement, example), core);
}

export function inputsLabel(shift: Shift, i: number, statement: string, inputs: Map<string, Term>, core: Core): string {
  const hooks = { ...coreHooks(core), dataNotation: true, boardNames: true };
  const shown = shownNames(statement, shift.level(i).showNames);
  // In the order of the job's inputs, as the board lays them out.
  const order = shift.boardTerms(i, statement, '_').docks.map((d) => d.name);
  return [...inputs].sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
    .map(([name, term]) => `${shown.has(name) ? `${name} = ` : ''}${show(term, hooks)}`).join(', ');
}

// The positions of the job's examples that read in forms the player has met.
export function readableRows(shift: Shift, i: number, statement: string, core: Core): number[] {
  if (hasTypeInput(shift, i, statement)) return [];
  const { values = [] } = shift.level(i);
  return values.flatMap((row, k) => readable(exampleLabel(shift, i, statement, row, core)) ? [k] : []);
}

// The job's examples with what each should give, where that is data.
export function valueExamples(shift: Shift, i: number, core: Core, name: string) {
  const { statement, values = [] } = shift.level(i);
  const hooks = { ...coreHooks(core), dataNotation: true, boardNames: true };
  return values.flatMap((row) => {
    const inputs = exampleInputs(shift, i, statement, row);
    const args = shift.boardTerms(i, statement, '_').docks.map((d) => inputs.get(d.name));
    if (args.some((a) => !a)) return [];
    const result = evaluate(core, app(constant(name), ...args as Term[]));
    const input = exampleLabel(shift, i, statement, row, core), expected = show(result, hooks);
    return isData(core, result) && readable(input) && readable(expected) ? [{ input, expected, arrow: true }] : [];
  });
}

// A value to print: a numeral, or a constructor of values. Types, functions
// and what still waits on an input or a wire are not.
function isData(core: Core, term: Term): boolean {
  const [head, args] = spine(term);
  if (head.tag !== 'const') return false;
  if (numeral(head.name)) return !args.length;
  const entry = core.declaration(head.name);
  return entry.kind === 'constructor' && args.slice(entry.family.parameters).every((a) => isData(core, a));
}

export function wireValues(machine: Machine, { analysis, verdict, problems }: MachineResult, core: Core, inputs: ReadonlyMap<string, Term>, fed: readonly Term[] = [], idle?: Set<string>) {
  const nodes = new Map<NodeId, Node>(machine.nodes.map((n) => [n.id, n]));
  const outlet = ({ node, port }: Wire['from']) => analysis.outlets.get(node)?.find((o) => portKey(o.outlet) === portKey(port))?.value;
  const root = rootOf(machine)!;
  const given = new Map<Var, Term>();
  for (const d of root.ports) {
    const v = outlet({ node: root.id, port: { kind: 'port', port: d.id } }), value = inputs.get(d.name);
    if (v?.tag === 'var' && value) given.set(v, value);
  }
  // The function zones that deliver the job's output take the fed values in turn.
  const delivered = machine.wires.find((w) => w.to.node === root.id && w.to.port.kind === 'result');
  const supplied = new Map<Var, Term>();
  for (let wire = delivered, taken = 0; wire && taken < fed.length;) {
    const zone = nodes.get(wire.from.node);
    if (zone?.kind !== 'lambda' || !zone.blueprint || wire.from.port.kind !== 'out') break;
    for (const d of zone.ports) {
      if (!isAbstracted(zone, { kind: 'gap', port: d.id })) continue;
      const v = outlet({ node: zone.id, port: { kind: 'port', port: d.id } }), value = fed[taken++];
      if (v?.tag === 'var' && value) supplied.set(v, value);
    }
    wire = machine.wires.find((w) => w.to.node === zone.id && w.to.port.kind === 'result');
  }
  // Recursive calls run the checked definition, so wait for one.
  const owner = verdict.definition?.name;
  const run = (term: Term, bound: ReadonlyMap<Var, Term>) => {
    const own = owner === undefined ? term : replaceSelf(term, (args) => app(constant(owner), ...args));
    return evaluate(core, substitute(own, bound));
  };
  const untaken = new Set<NodeId>(); // arms whose Match takes another
  // What is bound inside a zone; undefined in an arm the example does not take.
  const within = (zone: NodeId | undefined): ReadonlyMap<Var, Term> | undefined => {
    const z = zone === undefined ? undefined : nodes.get(zone);
    if (!z || z.kind === 'machine') return given;
    let outer = within(parentZone(nodes, z));
    if (!outer || (z.kind !== 'arm' && z.kind !== 'lambda')) return outer;
    // A blueprint describes a function and gets no values, unless the solved
    // job feeds the function it delivers.
    if (z.kind === 'lambda' && z.blueprint) {
      const fedHere = z.ports.flatMap((d) => {
        const v = outlet({ node: z.id, port: { kind: 'port', port: d.id } });
        const value = v?.tag === 'var' ? supplied.get(v) : undefined;
        return v?.tag === 'var' && value ? [[v, value] as const] : [];
      });
      if (!fedHere.length) return undefined;
      outer = new Map([...outer, ...fedHere]);
    }
    // A λ used in place binds each input to what its wall takes in.
    if (z.kind === 'lambda') {
      const bound = new Map(outer);
      for (const d of z.ports) {
        const feed = machine.wires.find((w) => w.to.node === z.id && w.to.port.kind === 'gap' && w.to.port.port === d.id);
        const arg = feed && outlet(feed.from), v = outlet({ node: z.id, port: { kind: 'port', port: d.id } });
        if (arg && v?.tag === 'var') bound.set(v, run(arg, outer));
      }
      return bound;
    }
    const feed = machine.wires.find((w) => w.to.node === z.match && w.to.port.kind === 'scrutinee');
    const scrutinee = feed && outlet(feed.from);
    if (!scrutinee) return undefined;
    let [head, args] = spine(run(scrutinee, outer));
    // A numeral is `Nat.zero` or `Nat.succ` of the one before.
    if (head.tag === 'const' && numeral(head.name)) {
      const n = BigInt(head.name);
      [head, args] = n ? [constant('Nat.succ'), [constant(String(n - 1n))]] : [constant('Nat.zero'), []];
    }
    if (head.tag !== 'const') return undefined;
    const entry = core.declaration(head.name);
    if (entry.kind !== 'constructor') return undefined;
    if (head.name !== z.ctor) {
      untaken.add(z.id);
      return undefined;
    }
    const fields = args.slice(entry.family.parameters);
    const bound = new Map(outer);
    z.ports.forEach((d, k) => {
      const v = outlet({ node: z.id, port: { kind: 'port', port: d.id } });
      if (v?.tag === 'var' && fields[k]) bound.set(v, fields[k]);
    });
    return bound;
  };
  // Nothing runs through a fault: a mistyped wire, or a block with an error or
  // an empty socket, passes nothing on.
  const faults = problems.filter((p) => !p.gap);
  const faulted = new Set(faults.map((p) => p.at.kind === 'wire' ? p.at.wire : p.at.kind === 'machine' ? '' : p.at.node));
  const seen = new Map<NodeId, boolean>();
  const stopped = (wire: Wire): boolean => {
    if (faulted.has(wire.id)) return true;
    const source = nodes.get(wire.from.node);
    if (!source || source.kind === 'machine') return false;
    if (source.kind === 'arm') return into(source.match, 'scrutinee').some(stopped);
    // A zone's own inputs stand; what it hands out waits on what is inside.
    return wire.from.port.kind === 'out' && blocked(source);
  };
  const into = (id: NodeId, kind?: string) => machine.wires.filter((w) => w.to.node === id && (!kind || w.to.port.kind === kind));
  const blocked = (n: Node): boolean => {
    const known = seen.get(n.id);
    if (known !== undefined) return known;
    seen.set(n.id, false);
    const inside = n.kind === 'match' ? machine.nodes.flatMap((a) => a.kind === 'arm' && a.match === n.id ? into(a.id, 'result') : []) : [];
    const empty = !isZone(n) && n.kind !== 'match'
      && !!analysis.sockets.get(n.id)?.some((s) => s.missing && !into(n.id).some((w) => portKey(w.to.port) === portKey(s.socket)));
    const is = faulted.has(n.id) || empty || [...into(n.id), ...inside].some(stopped);
    seen.set(n.id, is);
    return is;
  };
  const values = new Map<string, string>(); // by wire id, or `node|port` for an unwired input of the job or an arm
  const hooks = { ...coreHooks(core), dataNotation: true, boardNames: true };
  const carry = (key: string, term: Term | undefined, zone: () => NodeId | undefined) => {
    if (!term) return;
    try {
      const bound = within(zone());
      const value = bound && run(term, bound);
      if (value && isData(core, value)) values.set(key, show(value, hooks));
    } catch { /* An ill-typed wire has no value. */ }
  };
  for (const wire of machine.wires) {
    const target = nodes.get(wire.to.node);
    if (target && !stopped(wire)) carry(wire.id, outlet(wire.from), () => socketScope(target, wire.to.port));
  }
  for (const arm of machine.nodes) {
    // The job's own inputs too, so an example shows before any wire does.
    if (arm.kind !== 'arm' && arm.kind !== 'machine') continue;
    for (const d of arm.ports) {
      const port = { kind: 'port', port: d.id } as const;
      if (machine.wires.some((w) => w.from.node === arm.id && portKey(w.from.port) === portKey(port))) continue;
      carry(`${arm.id}|${portKey(port)}`, outlet({ node: arm.id, port }), () => arm.id);
    }
  }
  // The wires in an arm the example does not take, for the caller that animates.
  const skipped = (zone: NodeId | undefined): boolean => {
    const z = zone === undefined ? undefined : nodes.get(zone);
    return !!z && z.kind !== 'machine' && (untaken.has(z.id) || skipped(parentZone(nodes, z)));
  };
  for (const wire of idle ? machine.wires : []) {
    const target = nodes.get(wire.to.node);
    if (target && skipped(socketScope(target, wire.to.port))) idle!.add(wire.id);
  }
  // The output wire says what the fed function makes.
  const tool = delivered && fed.length ? outlet(delivered.from) : undefined;
  if (delivered && tool && !stopped(delivered)) {
    try {
      const bound = within(root.id)!;
      const made = run(app(tool, ...fed), bound);
      if (isData(core, made)) values.set(delivered.id, `${fed.map((t) => show(t, hooks)).join(', ')} → ${show(made, hooks)}`);
    } catch { /* An ill-typed function makes nothing. */ }
  }
  return values;
}
