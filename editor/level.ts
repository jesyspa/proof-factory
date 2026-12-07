// Jobs on the machine model. A job's floor is a machine whose statement (the
// inputs, their types and the result type) is locked; earlier jobs it can
// use come first as hidden machines built from their reference solutions.
import { behaviorGoal } from '../campaign/behavior-goals.mjs';
import { behaviorCounterexample, behaviorExamples } from '../campaign/behavior.mjs';
import type { LevelTerms } from '../campaign/elaborate.mjs';
import { ChapterJobs } from '../campaign/jobs.mjs';
import { boardPrerequisites } from '../campaign/prerequisites.mjs';
import type { Level, SceneBoard } from '../campaign/schema.mjs';
import type { Definition } from '../core/checker.ts';
import { anyTerm } from '../core/terms.ts';
import type { Term } from '../core/terms.ts';
import { importMachine, machineBlockName } from './import.ts';
import type { Machine, Workspace } from './graph.ts';
import { elaborateWorkspace, prepareWorkspace } from './workspace.ts';
import type { WorkspaceResult } from './workspace.ts';

export class Shift extends ChapterJobs {
  private compiled = new Map<number, (own: Machine) => WorkspaceResult>();
  private references = new Map<number, Definition | null>();
  private targets = new Map<number, ReturnType<Shift['findTarget']>>();

  // A shift builds a job only when it is opened; `prepare` builds one ahead.
  // Tests call `validate`, which also checks that no start already solves its job.
  override validate() {
    super.validate();
    this.defs.forEach(({ start, name }, i) => {
      if (start && this.solved(i, this.check(i, this.machine(i))))
        throw new Error(`${this.chapter.id}/${name}: start already solves the job`);
    });
    this.validateScenes();
    return this;
  }

  // The job a scene precedes; `length` for a scene after the last job.
  anchor(before: string) { return before === 'end' ? this.length : this.index.get(before)!; }

  // A scene board as the game draws it, shown before job i.
  sceneBoard(i: number, { statement, term }: SceneBoard) {
    const detached = typeof term !== 'string';
    const terms: LevelTerms = { ...this.boardTerms(i, statement, typeof term === 'string' ? term : term.detached), name: 'scene' };
    const jobs = boardPrerequisites(i, terms, this.index, this.defs);
    const own = importMachine(terms, { arity: this.arity, constantName: (name) => this.blockName(i, name), locked: true, detached });
    const result = elaborateWorkspace({ types: this.chapter.types,
      machines: [...jobs.map((j) => this.machine(j, { solution: true })), own],
      noInfer: Object.fromEntries(jobs.map((j) => [this.defs[j].name, this.noInferRules[j]])) });
    return { terms, machine: own, result };
  }

  // Every scene board elaborates without a type error, names what it spotlights
  // or opens, and does not give away the job it precedes.
  private validateScenes() {
    for (const [k, scene] of (this.chapter.scenes ?? []).entries()) {
      const i = this.anchor(scene.before);
      for (const [b, { board }] of scene.beats.entries()) {
        if (!board) continue;
        const at = `${this.chapter.id}.scenes[${k}] (${scene.id}).beats[${b}].board`;
        const field = typeof board.term === 'string' ? 'term' : 'term.detached';
        let shown: ReturnType<Shift['sceneBoard']>;
        try { shown = this.sceneBoard(i, board); }
        catch (cause) { throw new Error(`${at}: ${cause instanceof Error ? cause.message : cause}`, { cause }); }
        const error = shown.result.machines.at(-1)!.analysis.errors.find((e) => !e.gap);
        if (error) throw new Error(`${at}.${field}: ${error.message}`);
        const names = boardNames(shown.terms);
        for (const key of ['focus', 'open'] as const) {
          for (const [n, name] of (board[key] ?? []).entries()) {
            if (!names.has(name)) throw new Error(`${at}.${key}[${n}]: the board has no ${name}`);
          }
        }
        // A bare input has nothing to give away, and a sealed zone hides its inside.
        const job = i < this.length ? this.defs[i] : undefined;
        if (job && job.body.tag !== 'var' && board.play !== 'seal' && shape(shown.terms) === shape(job))
          throw new Error(`${at}.${field}: shows the solution of ${job.name}`);
      }
    }
  }

  prepare(i: number) {
    if (i < this.length) this.check(i, this.machine(i));
  }

  get length() { return this.chapter.levels.length; }
  level(i: number): Level { return this.chapter.levels[i]; }

  // Job i as a machine. The statement is locked; the body is empty, or the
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

  // The earlier machines job i may use, with the rules of those jobs and of job i.
  private prerequisites(i: number): Workspace {
    const jobs = this.dependencies(i);
    const machines = jobs.map((j) => this.machine(j, { solution: true }));
    const noInfer = Object.fromEntries([...jobs, i].map((j) => [this.defs[j].name, this.noInferRules[j]]));
    return { ...(this.chapter.types ? { types: this.chapter.types } : {}), machines, noInfer };
  }

  // The earlier machines job i may use, then the player's machine.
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
    return check(own);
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
    const { id, kind } = this.level(i);
    if (kind !== 'def') return null;
    const goal = behaviorGoal(this.chapter.id, id);
    const { core, machines } = this.check(i, this.machine(i, { solution: true }));
    const { definition, lean, errors } = machines.at(-1)!.verdict;
    return { goal, examples: definition && lean && !errors.length ? behaviorExamples(this.chapter.id, id, core, definition) : [] };
  }

  counterexample(i: number, result: WorkspaceResult) {
    const { id, kind } = this.level(i);
    const verdict = result.machines.at(-1)?.verdict;
    if (kind !== 'def' || !verdict?.definition || !verdict.lean || verdict.errors.length) return null;
    const reference = this.reference(i);
    const { core } = result;
    try {
      if (reference && core.convertible(verdict.definition.type, reference.type)) {
        return behaviorCounterexample(this.chapter.id, id, core, verdict.definition.name, reference);
      }
    } catch { /* Without a reliable comparison there is no example to show. */ }
    return null;
  }

  solved(i: number, result: WorkspaceResult): boolean {
    const verdict = result.machines.at(-1)?.verdict;
    if (!verdict?.definition || !verdict.lean || verdict.errors.length) return false;
    return this.completes(i, result.core, verdict.definition, this.reference(i));
  }
}

// What a scene's focus and open may name: the output, the inputs, and the
// binders and constants of the term.
function boardNames({ docks, body }: LevelTerms) {
  const names = new Set(['output', ...docks.map((d) => d.name)]);
  anyTerm(body, (t: Term) => {
    if (t.tag === 'const') names.add(t.name);
    if (t.tag === 'lam' || t.tag === 'pi') names.add(t.v.hint);
    if (t.tag === 'match') for (const arm of t.arms) for (const v of arm.fields) names.add(v.hint);
    return false;
  });
  return names;
}

// A body up to the names of its binders; inputs keep theirs.
function shape({ docks, body }: LevelTerms) {
  const vars = new Map<unknown, string>(docks.map((d) => [d.v, d.name]));
  return JSON.stringify(body, (_, value) => {
    if (value?.tag !== 'var') return value;
    if (!vars.has(value)) vars.set(value, `#${vars.size}`);
    return vars.get(value);
  });
}
