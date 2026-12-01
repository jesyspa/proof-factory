// Jobs on the machine model. A job's floor is a machine whose statement (the
// inputs, their types and the result type) is locked; earlier jobs it can
// use come first as hidden machines built from their reference solutions.
import { behaviorVerdict } from '../campaign/behavior.mjs';
import { resolveContainerImplementations } from '../campaign/container-implementations.mjs';
import type { ContainerImplementations } from '../campaign/container-implementations.mjs';
import { elaborateChapter } from '../campaign/elaborate.mjs';
import type { LevelTerms } from '../campaign/elaborate.mjs';
import { prerequisites } from '../campaign/prerequisites.mjs';
import type { Chapter, Level } from './campaign-data.ts';
import type { Core, Definition } from '../core/checker.mjs';
import { leanCore } from '../core/prelude.mjs';
import type { Term } from '../core/terms.mjs';
import { importMachine, parseNoInfer } from './import.ts';
import type { Machine, Workspace } from './graph.ts';
import { prepareWorkspace } from './workspace.ts';
import type { WorkspaceResult } from './workspace.ts';

const piArity = (t: Term) => {
  let n = 0;
  for (; t.tag === 'pi'; t = t.body) n++;
  return n;
};

export class Shift {
  chapter: Chapter;
  core: Core;
  defs: LevelTerms[];
  index: Map<string, number>;
  // Per job: its container zone implementations.
  zones: ContainerImplementations[];
  private compiled = new Map<number, (own: Machine) => WorkspaceResult>();
  private expected = new Map<number, Term | null>();
  private references = new Map<number, Definition | null>();

  constructor(chapter: Chapter) {
    this.chapter = chapter;
    this.core = leanCore();
    this.defs = elaborateChapter(chapter, this.core);
    this.index = new Map(chapter.levels.map((l, i) => [l.id, i]));
    this.zones = resolveContainerImplementations(chapter, this.core, this.defs, this.index);
    chapter.levels.forEach(({ id, startingBlocks }, i) => {
      const at = `${chapter.id}/${id}`;
      for (const [n, starter] of (startingBlocks ?? []).entries()) {
        const { kind } = starter;
        if ((kind === 'map' || kind === 'bind') && !this.zones[i][kind]?.length)
          throw new Error(`${at}: startingBlocks[${n}] has no available ${kind} implementation`);
        if (kind === 'const') {
          const j = this.index.get(starter.name);
          if (this.arity(starter.name) === undefined || (j !== undefined && j >= i))
            throw new Error(`${at}: startingBlocks[${n}] names unavailable constant ${starter.name}`);
        }
      }
    });
  }

  get length() { return this.chapter.levels.length; }
  level(i: number): Level { return this.chapter.levels[i]; }

  arity = (name: string): number | undefined => {
    const i = this.index.get(name);
    if (i !== undefined) return this.defs[i].docks.length;
    try { return piArity(this.core.declaration(name).type); } catch { return undefined; }
  };

  dependencies(i: number): number[] {
    return prerequisites(i, this.index, this.defs, this.level(i).allows.constants, this.zones[i]);
  }

  noInfer(i: number) { return parseNoInfer(this.level(i).noInfer); }

  // Job i as a machine. The statement is locked; the body is empty, or the
  // reference solution with `solution`.
  machine(i: number, { solution = false, locked = !solution }: { solution?: boolean; locked?: boolean } = {}): Machine {
    const d = this.defs[i];
    const def: LevelTerms = solution ? d : { ...d, body: { tag: 'hole' } };
    return importMachine(def, { arity: this.arity, locked, noInfer: this.noInfer(i) });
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

  private reference(i: number): Definition | null {
    if (!this.references.has(i)) {
      const r = this.check(i, this.machine(i, { solution: true })).machines.at(-1)!;
      this.references.set(i, r.elaboration.definition && !r.elaboration.errors.length ? r.elaboration.definition : null);
    }
    return this.references.get(i)!;
  }

  expectedType(i: number): Term | null {
    if (!this.expected.has(i)) this.expected.set(i, this.reference(i)?.type ?? null);
    return this.expected.get(i)!;
  }

  solved(i: number, result: WorkspaceResult): boolean {
    const last = result.machines.at(-1);
    const expected = this.expectedType(i);
    const definition = last?.elaboration.definition;
    if (!definition || !last.lean || last.elaboration.errors.length || !expected) return false;
    const { kind, id } = this.level(i);
    const { core } = result;
    try {
      if (!core.convertible(definition.type, expected)) return false;
      return kind !== 'def' || behaviorVerdict(this.chapter.id, id, core, definition.name, this.reference(i)) === 'passed';
    } catch { return false; }
  }
}
