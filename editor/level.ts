// Jobs on the board model. A job's floor is a board whose statement (the
// inputs, their types and the result type) is locked; earlier jobs it can
// use come first as hidden boards built from their reference solutions.
import { behaviorGoal, proofGoal, proofReading } from '../campaign/behavior-goals.mjs';
import { behaviorCounterexample, behaviorExamples, behaviorOutcome } from '../campaign/behavior.mjs';
import { CONTAINER_KINDS } from '../campaign/container-implementations.mjs';
import type { ContainerKind } from '../campaign/container-implementations.mjs';
import { shownNames } from '../campaign/names.mjs';
import type { LevelTerms } from '../campaign/elaborate.mjs';
import { ChapterJobs } from '../campaign/jobs.mjs';
import { boardPrerequisites } from '../campaign/prerequisites.mjs';
import type { Level, SceneBoard, Starter } from '../campaign/schema.mjs';
import type { Core, Definition } from '../core/checker.ts';
import { anyTerm, children } from '../core/terms.ts';
import type { Term, Var } from '../core/terms.ts';
import { addBlock, addWire } from './edit.ts';
import type { Template } from './edit.ts';
import { rootOf } from './graph.ts';
import { importMachine, machineBlockName } from './import.ts';
import type { Machine, NodeId, Workspace } from './graph.ts';
import { exampleInputs, hidesExamples, toolInputs, valueExamples } from './values.ts';
import type { Example } from './values.ts';
import { placeWired } from './wired-start.ts';
import { elaborateWorkspace, prepareWorkspace } from './workspace.ts';
import type { WorkspaceResult } from './workspace.ts';

export class Shift extends ChapterJobs {
  private compiled = new Map<number, (own: Machine) => WorkspaceResult>();
  private references = new Map<number, Definition | null>();
  private targets = new Map<number, ReturnType<Shift['findTarget']>>();

  // A shift builds a job only when it is opened; `prepare` builds one ahead.
  // Validation also checks that authored starts open without solving their jobs.
  override validate() {
    super.validate();
    this.chapter.levels.forEach(({ id, start, startingBlocks }, i) => {
      if (start === undefined && !startingBlocks?.length) return;
      const at = `${this.chapter.id}/${id}`;
      const field = startingBlocks?.length ? 'startingBlocks' : 'start';
      let result: WorkspaceResult;
      try {
        result = this.check(i, startMachine(this, i));
        const error = result.machines.at(-1)!.analysis.errors.find(e => !e.gap);
        if (error) throw new Error(error.message);
      } catch (cause) {
        throw Object.assign(new Error(`${at}: ${cause instanceof Error ? cause.message : cause}`, { cause }),
          { at: { code: 'unopenable-start', job: id, field } });
      }
      if (this.solved(i, result)) {
        throw Object.assign(new Error(`${at}: start already solves the job`),
          { at: { code: 'solved-start', job: id, field } });
      }
    });
    this.chapter.levels.forEach(({ id, statement, values, toolValues }, i) => {
      try { toolInputs(this, i, statement, toolValues ?? []); }
      catch (cause) { throw new Error(`${this.chapter.id}/${id}: toolValues: ${cause instanceof Error ? cause.message : cause}`, { cause }); }
      for (const [k, example] of (values ?? []).entries()) {
        try { exampleInputs(this, i, statement, example); }
        catch (cause) { throw new Error(`${this.chapter.id}/${id}: values[${k}]: ${cause instanceof Error ? cause.message : cause}`, { cause }); }
      }
    });
    this.validateScenes();
    return this;
  }

  // The job a scene precedes; `length` for a scene after the last job.
  anchor(before: string) { return before === 'end' ? this.length : this.index.get(before)!; }

  // A scene board as the game draws it, shown before job i.
  sceneBoard(i: number, { statement, term, spelledOut = false }: SceneBoard) {
    const detached = typeof term !== 'string';
    const terms: LevelTerms = { ...this.boardTerms(i, statement, typeof term === 'string' ? term : term.detached), name: 'scene' };
    const jobs = boardPrerequisites(i, terms, this.index, this.defs);
    const own = importMachine(terms, { arity: this.arity, constantName: (name) => this.blockName(i, name), locked: true, detached });
    const result = elaborateWorkspace({ types: this.chapter.types,
      machines: [...jobs.map((j) => this.machine(j, { solution: true })), own],
      noInfer: Object.fromEntries(jobs.map((j) => [this.defs[j].name, this.noInferRules[j]])) });
    result.machines.at(-1)!.analysis.metas.spelledOut = spelledOut;
    return { terms, machine: own, result };
  }

  // Every scene board elaborates without a type error, names what it spotlights
  // or opens, and does not give away the job it precedes.
  private validateScenes() {
    for (const [k, scene] of (this.chapter.scenes ?? []).entries()) {
      const i = this.anchor(scene.before);
      for (const [name, beats] of [['beats', scene.beats], ['short', scene.short ?? []]] as const) for (const [b, { board }] of beats.entries()) {
        if (!board) continue;
        const at = `${this.chapter.id}.scenes[${k}] (${scene.id}).${name}[${b}].board`;
        const field = typeof board.term === 'string' ? 'term' : 'term.detached';
        let shown: ReturnType<Shift['sceneBoard']>;
        try { shown = this.sceneBoard(i, board); }
        catch (cause) { throw new Error(`${at}: ${cause instanceof Error ? cause.message : cause}`, { cause }); }
        const error = shown.result.machines.at(-1)!.analysis.errors.find((e) => !e.gap);
        if (error) throw new Error(`${at}.${field}: ${error.message}`);
        const names = boardNames(shown.terms);
        for (const [n, name] of (board.focus ?? []).entries()) {
          if (!names.has(name)) throw new Error(`${at}.focus[${n}]: the board has no ${name}`);
        }
        const { machine } = shown, root = rootOf(machine)!;
        if (board.play === 'seal' && !machine.nodes.some((node) => node.kind === 'lambda' && node.zone === root.id))
          throw new Error(`${at}.play: no λ zone on the floor to seal`);
        if ((board.play === 'deliver' || board.play === 'run') && !machine.wires.some((w) => w.to.node === root.id && w.to.port.kind === 'result'))
          throw new Error(`${at}.play: nothing is piped to the output`);
        try { exampleInputs(this, i, board.statement, board.values ?? {}); }
        catch (cause) { throw new Error(`${at}.values: ${cause instanceof Error ? cause.message : cause}`, { cause }); }
        // A sealed zone hides its inside.
        const job = i < this.length ? this.defs[i] : undefined;
        if (job && board.play !== 'seal' && sharesWiring(shown.terms, job, shown.result.core))
          throw new Error(`${at}.${field}: shows part of the solution of ${job.name}`);
      }
    }
  }

  // The inputs whose names job i's board shows, by job: its own declaration
  // and those of the earlier jobs whose blocks it can use.
  declaredNames(i: number): Map<string, readonly string[]> {
    return new Map(this.defs.slice(0, i + 1).flatMap(({ name }, j) => this.level(j).showNames ? [[name, this.level(j).showNames!] as const] : []));
  }

  prepare(i: number) {
    if (i < this.length) this.check(i, this.machine(i));
  }

  get length() { return this.chapter.levels.length; }
  level(i: number): Level { return this.chapter.levels[i]; }

  // Job i as a board. The statement is locked; the body is empty, or the
  // reference solution with `solution`.
  machine(i: number, { solution = false, locked = !solution }: { solution?: boolean; locked?: boolean } = {}): Machine {
    const d = this.defs[i];
    const start = solution ? undefined : d.start;
    const def: LevelTerms = solution ? d : { ...d, body: start?.body ?? { tag: 'hole' } };
    return importMachine(def, { arity: this.arity, constantName: (name) => this.blockName(i, name), locked, detached: start?.detached });
  }

  blockName(i: number, name: string) {
    const earlier = this.index.get(name);
    return earlier !== undefined && earlier < i ? machineBlockName(this.core, name) : name;
  }

  // The earlier boards job i may use, with the rules of those jobs and of job i.
  private prerequisites(i: number): Workspace {
    const jobs = this.dependencies(i);
    const machines = jobs.map((j) => this.machine(j, { solution: true }));
    const noInfer = Object.fromEntries([...jobs, i].map((j) => [this.defs[j].name, this.noInferRules[j]]));
    return { ...(this.chapter.types ? { types: this.chapter.types } : {}), machines, noInfer };
  }

  // The earlier boards job i may use, then the player's board.
  workspace(i: number, own: Machine): Workspace {
    const prefix = this.prerequisites(i);
    return { ...prefix, machines: [...prefix.machines, own] };
  }

  check(i: number, own: Machine): WorkspaceResult {
    let check = this.compiled.get(i);
    if (!check) {
      check = prepareWorkspace(this.prerequisites(i));
      this.compiled.set(i, check);
    }
    const result = check(own);
    result.machines.at(-1)!.analysis.metas.spelledOut = !!this.level(i).spelledOut;
    return result;
  }

  // The reference solution's definition, as the checker sees it.
  reference(i: number): Definition | null {
    if (!this.references.has(i)) {
      const { verdict } = this.check(i, this.machine(i, { solution: true })).machines.at(-1)!;
      this.references.set(i, verdict.definition && !verdict.errors.length ? verdict.definition : null);
    }
    return this.references.get(i)!;
  }

  // What job i asks for, worked out once per job.
  target(i: number) {
    if (!this.targets.has(i)) this.targets.set(i, this.findTarget(i));
    return this.targets.get(i)!;
  }

  private findTarget(i: number) {
    const { id, kind, values } = this.level(i);
    // A theorem asks for its conclusion, written as the output's tag writes it.
    if (kind !== 'def') {
      const machine = this.machine(i, { solution: true });
      const { analysis } = this.check(i, machine).machines.at(-1)!;
      const output = analysis.sockets.get(rootOf(machine)!.id)!.find((s) => s.socket.kind === 'result')!;
      return { goal: proofGoal, claim: analysis.metas.show(output.expected!), reading: proofReading(this.chapter.id, id), examples: [] };
    }
    const goal = behaviorGoal(this.chapter.id, id);
    const { statement, showNames } = this.level(i);
    if (hidesExamples(this, i, statement)) return { goal, examples: [] };
    const { core, machines } = this.check(i, this.machine(i, { solution: true }));
    const { definition, lean, errors } = machines.at(-1)!.verdict;
    if (!definition || !lean || errors.length) return { goal, examples: [] };
    const examples = values ? valueExamples(this, i, core, definition.name)
      : behaviorExamples(this.chapter.id, id, core, definition, this.statementInputs(i), shownNames(statement, showNames));
    return { goal, examples };
  }

  // The build and the reference to try it against, once a def job's build checks.
  private comparable(i: number, result: WorkspaceResult) {
    const verdict = result.machines.at(-1)?.verdict;
    if (this.level(i).kind !== 'def' || !verdict?.definition || !verdict.lean || verdict.errors.length) return null;
    const reference = this.reference(i);
    try {
      if (reference && result.core.convertible(verdict.definition.type, reference.type)) return { name: verdict.definition.name, reference };
    } catch { /* Without a reliable comparison there is nothing to show. */ }
    return null;
  }

  counterexample(i: number, result: WorkspaceResult) {
    const built = this.comparable(i, result);
    if (!built) return null;
    const { id, statement, showNames } = this.level(i);
    try {
      return behaviorCounterexample(this.chapter.id, id, result.core, built.name, built.reference, this.statementInputs(i),
        shownNames(statement, showNames));
    } catch { return null; }
  }

  // Whether the build is right on one of the job's examples.
  outcome(i: number, result: WorkspaceResult, row: Example) {
    const built = this.comparable(i, result);
    if (!built) return null;
    const { statement, toolValues = [] } = this.level(i);
    try {
      const inputs = exampleInputs(this, i, statement, row);
      const args = this.boardTerms(i, statement, '_').docks.map((d) => inputs.get(d.name));
      if (args.some((a) => !a)) return null;
      return behaviorOutcome(result.core, built.name, built.reference, [...args as Term[], ...toolInputs(this, i, statement, toolValues)]);
    } catch { return null; }
  }

  solved(i: number, result: WorkspaceResult): boolean {
    const verdict = result.machines.at(-1)?.verdict;
    if (!verdict?.definition || !verdict.lean || verdict.errors.length) return false;
    return this.completes(i, result.core, verdict.definition, this.reference(i));
  }
}

// A starting map or bind zone takes the family the job's reference solution
// uses at that place: the k-th starting zone of a kind gets the k-th
// implementation of that kind in the reference.
function startTemplate(shift: Shift, i: number, b: Starter, used: Map<ContainerKind, string[]>): Template {
  switch (b.kind) {
    case 'const': return { kind: 'const', name: b.name, ...(shift.index.has(b.name) ? { apply: shift.arity(b.name) } : {}) };
    case 'built': return { kind: 'build' };
    case 'match': case 'self': return { kind: b.kind };
    case 'lambda': return { kind: 'lambda', blueprint: b.blueprint };
    case 'map': case 'bind': {
      const impls = shift.zones[i][b.kind] ?? [];
      const name = used.get(b.kind)?.shift();
      const impl = impls.find((x) => x.name === name) ?? impls[0];
      return { kind: b.kind, impl };
    }
  }
}

function zonesInReference(shift: Shift, i: number): Map<ContainerKind, string[]> {
  const used = new Map<ContainerKind, string[]>();
  const zones = shift.zones[i];
  const kinds = CONTAINER_KINDS.filter((kind) => zones[kind]?.length);
  if (!kinds.length) return used;
  for (const n of shift.machine(i, { solution: true }).nodes) {
    if (n.kind !== 'const') continue;
    for (const kind of kinds) if (zones[kind]?.some((x) => x.name === n.name)) used.set(kind, [...(used.get(kind) ?? []), n.name]);
  }
  return used;
}

// Job i's fresh board. `layers` receives the choices authored with its starting blocks.
export function startMachine(shift: Shift, i: number, layers: Record<NodeId, number> = {}): Machine {
  const m = shift.machine(i);
  const root = rootOf(m)!;
  const blocks = shift.level(i).startingBlocks ?? [];
  const used = blocks.some(({ kind }) => kind === 'map' || kind === 'bind') ? zonesInReference(shift, i) : new Map<ContainerKind, string[]>();
  placeWired(m, blocks, (name) => shift.blockName(i, name), layers);
  for (const b of blocks) {
    if (b.id !== undefined) continue;
    const [id] = addBlock(m, startTemplate(shift, i, b, used), root.id);
    if (b.level) layers[id] = b.level;
    if (b.kind !== 'lambda') continue;
    const zone = m.nodes.find(n => n.id === id);
    if (zone?.kind !== 'lambda') continue;
    const port = zone.ports[0];
    if (b.delivers) addWire(m, { node: id, port: { kind: 'out' } }, { node: root.id, port: { kind: 'result' } });
    const input = root.ports.find(p => p.name === b.inputType);
    if (input) addWire(m, { node: root.id, port: { kind: 'port', port: input.id } }, { node: id, port: { kind: 'type', port: port.id } });
  }
  return m;
}

// What a scene's focus may name: the output, the inputs, and the
// binders and constants of the term.
function boardNames({ docks, body }: LevelTerms) {
  const names = new Set(['output', ...docks.map((d) => d.name)]);
  anyTerm(body, (t: Term) => {
    if (t.tag === 'const') names.add(t.name);
    if ((t.tag === 'lam' && !t.shared) || t.tag === 'pi') names.add(t.v.hint);
    if (t.tag === 'match') for (const arm of t.arms) for (const v of arm.fields) names.add(v.hint);
    return false;
  });
  return names;
}

// Whether the two bodies have wiring in common: a part larger than a single
// input or constant, leaving out binder types and match motives. Inputs go by
// name; what a binder inside a body names matches any variable, so renaming
// it hides nothing. A constructor that takes only types, like the empty list,
// is a single constant.
function sharesWiring(shown: LevelTerms, job: LevelTerms, core: Core) {
  const bare = (t: Term) => {
    if (t.tag !== 'app' || t.fn.tag !== 'const') return false;
    let entry;
    // The job may name definitions the scene's board never loaded.
    try { entry = core.declaration(t.fn.name); } catch { return false; }
    if (entry.kind !== 'constructor' || entry.fields) return false;
    for (let type = entry.type; type.tag === 'pi'; type = type.body) if (type.domain.tag !== 'sort') return false;
    return true;
  };
  const inputs = new Set([...shown.docks, ...job.docks].map((d) => d.v));
  const same = (a: Term, b: Term, bound: ReadonlyMap<Var, Var>): boolean => {
    if (a.tag === 'var') {
      if (b.tag !== 'var') return false;
      const paired = bound.get(a);
      if (paired || [...bound.values()].includes(b)) return paired === b;
      return a.hint === b.hint || !inputs.has(a) || !inputs.has(b);
    }
    if (a.tag !== b.tag) return false;
    switch (a.tag) {
      case 'const': return a.name === (b as typeof a).name;
      case 'sort': return a.level === (b as typeof a).level;
      case 'lam': case 'pi': {
        const other = b as typeof a;
        return (a.tag === 'lam' || same(a.domain, other.domain, bound)) && same(a.body, other.body, new Map(bound).set(a.v, other.v));
      }
      case 'match': {
        const other = b as typeof a;
        return same(a.scrutinee, other.scrutinee, bound) && a.arms.length === other.arms.length && a.arms.every((arm, i) => {
          const { ctor, fields, body } = other.arms[i];
          return arm.ctor === ctor && same(arm.body, body, new Map([...bound, ...arm.fields.map((v, n) => [v, fields[n]] as const)]));
        });
      }
      default: {
        const left = children(a), right = children(b);
        return left.length === right.length && left.every((t, i) => same(t, right[i], bound));
      }
    }
  };
  const parts = (t: Term): Term[] => {
    if (bare(t)) return [];
    const inner = t.tag === 'lam' ? [t.body] : t.tag === 'match' ? [t.scrutinee, ...t.arms.map((a) => a.body)] : children(t);
    return [...(['var', 'const', 'sort', 'hole'].includes(t.tag) ? [] : [t]), ...inner.flatMap(parts)];
  };
  // What the job's start already shows gives nothing away.
  const given = job.start ? parts(job.start.body) : [];
  const theirs = parts(job.body).filter((b) => !given.some((a) => same(a, b, new Map())));
  return parts(shown.body).some((a) => theirs.some((b) => same(a, b, new Map())));
}
