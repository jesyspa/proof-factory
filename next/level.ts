// Jobs on the machine model. A job's floor is a machine whose statement (the
// inputs, their types and the result type) is locked; earlier jobs it can
// use come first as hidden machines built from their reference solutions.
import type { LevelTerms } from '../campaign/elaborate.mjs';
import { ChapterJobs } from '../campaign/jobs.mjs';
import type { Level } from './campaign-data.ts';
import type { Definition } from '../core/checker.mjs';
import { importMachine, parseNoInfer } from './import.ts';
import type { Machine, Workspace } from './graph.ts';
import { prepareWorkspace } from './workspace.ts';
import type { WorkspaceResult } from './workspace.ts';

export class Shift extends ChapterJobs {
  private compiled = new Map<number, (own: Machine) => WorkspaceResult>();
  private references = new Map<number, Definition | null>();

  get length() { return this.chapter.levels.length; }
  level(i: number): Level { return this.chapter.levels[i]; }

  noInfer(i: number) { return parseNoInfer(this.level(i).noInfer); }

  // Job i as a machine. The statement is locked; the body is empty, or the
  // reference solution with `solution`.
  machine(i: number, { solution = false, locked = !solution }: { solution?: boolean; locked?: boolean } = {}): Machine {
    const d = this.defs[i];
    const def: LevelTerms = solution ? d : { ...d, body: { tag: 'hole' } };
    const { blueprint, lambda } = this.level(i).allows;
    return importMachine(def, { arity: this.arity, locked, noInfer: this.noInfer(i), blockBlueprints: blueprint && !lambda });
  }

  private prerequisites(i: number): Workspace {
    const machines = this.dependencies(i).map((j) => this.machine(j, { solution: true }));
    return { ...(this.chapter.types ? { types: this.chapter.types } : {}), machines };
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

  solved(i: number, result: WorkspaceResult): boolean {
    const verdict = result.machines.at(-1)?.verdict;
    if (!verdict?.definition || !verdict.lean || verdict.errors.length) return false;
    return this.completes(i, result.core, verdict.definition, this.reference(i));
  }
}
