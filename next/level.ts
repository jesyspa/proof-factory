// Jobs on the machine model. A job's floor is a machine whose statement (the
// inputs, their types and the result type) is locked; earlier jobs it can
// use come first as hidden machines built from their reference solutions.
import { behaviorGoal } from '../campaign/behavior-goals.mjs';
import { behaviorCounterexample, behaviorExamples } from '../campaign/behavior.mjs';
import type { LevelTerms } from '../campaign/elaborate.mjs';
import { ChapterJobs } from '../campaign/jobs.mjs';
import type { Level } from '../campaign/schema.mjs';
import type { Definition } from '../core/checker.ts';
import { importMachine, machineBlockName } from './import.ts';
import type { Machine, Workspace } from './graph.ts';
import { prepareWorkspace } from './workspace.ts';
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
    return this;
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
