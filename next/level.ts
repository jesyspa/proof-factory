// Jobs on the machine model. A job's floor is a machine whose statement (the
// inputs, their types and the result type) is locked; earlier jobs it can
// use come first as hidden machines built from their reference solutions.
import { behaviorVerdict } from '../campaign/behavior.mjs';
import { elaborateChapter } from '../campaign/elaborate.mjs';
import type { LevelTerms } from '../campaign/elaborate.mjs';
import { CONTAINER_KINDS } from './campaign-data.ts';
import type { Chapter, ContainerKind, Level } from './campaign-data.ts';
import type { Core, Definition } from '../core/checker.mjs';
import { leanCore } from '../core/prelude.mjs';
import { anyTerm, app, constant, pi, variable } from '../core/terms.mjs';
import type { Term } from '../core/terms.mjs';
import { alphaEqual } from '../core/unify.mjs';
import { Type } from '../core/terms.mjs';
import { importMachine, parseNoInfer } from './import.ts';
import type { Machine, Workspace } from './graph.ts';
import { elaborateWorkspace } from './workspace.ts';
import type { WorkspaceResult } from './workspace.ts';

// A container zone: a constant taking the container and a function, with the
// item types first. `first` says the container comes before the function.
export interface Implementation { family: string; name: string; first: boolean }

const piArity = (t: Term) => {
  let n = 0;
  for (; t.tag === 'pi'; t = t.body) n++;
  return n;
};

// The signature `(α β : Type) → F α → (α → β) → F β` (or `(α → F β)` for a
// bind), in either argument order. Undefined for any other signature.
export function containerFirst(kind: ContainerKind, family: string, type: Term): boolean | undefined {
  const A = variable('α'), B = variable('β');
  const F = (item: Term) => app(constant(family), item);
  const arrow = (domain: Term, body: Term) => pi(variable('unused'), domain, body);
  const fn = arrow(A, kind === 'bind' ? F(B) : B);
  const signature = (a: Term, b: Term) => pi(A, Type, pi(B, Type, arrow(a, arrow(b, F(B)))));
  if (alphaEqual(type, signature(F(A), fn))) return true;
  if (alphaEqual(type, signature(fn, F(A)))) return false;
  return undefined;
}

const constants = (term: Term | undefined, into = new Set<string>()) => {
  if (term) anyTerm(term, (t) => { if (t.tag === 'const') into.add(t.name); return false; });
  return into;
};

export class Shift {
  chapter: Chapter;
  core: Core;
  defs: LevelTerms[];
  index: Map<string, number>;
  // Per job: its container zone implementations.
  zones: Partial<Record<ContainerKind, Implementation[]>>[];
  private expected = new Map<number, Term | null>();
  private references = new Map<number, Definition | null>();

  constructor(chapter: Chapter) {
    this.chapter = chapter;
    this.core = leanCore();
    this.defs = elaborateChapter(chapter, this.core);
    this.index = new Map(chapter.levels.map((l, i) => [l.id, i]));
    this.zones = chapter.levels.map(({ allows, id, startingBlocks }, i) => {
      const at = `${chapter.id}/${id}`;
      const zones: Partial<Record<ContainerKind, Implementation[]>> = {};
      for (const kind of CONTAINER_KINDS) {
        if (!allows[kind]) continue;
        const list: Implementation[] = [];
        for (const [family, name] of Object.entries(chapter.zones?.[kind] ?? {})) {
          const j = this.index.get(name);
          if (j !== undefined && j >= i) continue;
          const def = j === undefined ? undefined : this.defs[j];
          if (this.arity(name) !== 4) throw new Error(`${at}: ${name} must be a four-argument constant for a ${family} ${kind} zone`);
          const type = def ? def.docks.reduceRight((body: Term, d) => pi(d.v, d.type, body), def.resultType)
            : this.core.declaration(name).type;
          const first = containerFirst(kind, family, type);
          if (first === undefined) throw new Error(`${at}: ${name} has the wrong signature for a ${family} ${kind} zone`);
          list.push({ family, name, first });
        }
        if (list.length) zones[kind] = list;
      }
      for (const [n, starter] of (startingBlocks ?? []).entries()) {
        const { kind } = starter;
        if ((kind === 'map' || kind === 'bind') && !zones[kind]?.length)
          throw new Error(`${at}: startingBlocks[${n}] has no available ${kind} implementation`);
        if (kind === 'const') {
          const j = this.index.get(starter.name);
          if (this.arity(starter.name) === undefined || (j !== undefined && j >= i))
            throw new Error(`${at}: startingBlocks[${n}] names unavailable constant ${starter.name}`);
        }
      }
      return zones;
    });
  }

  get length() { return this.chapter.levels.length; }
  level(i: number): Level { return this.chapter.levels[i]; }

  arity = (name: string): number | undefined => {
    const i = this.index.get(name);
    if (i !== undefined) return this.defs[i].docks.length;
    try { return piArity(this.core.declaration(name).type); } catch { return undefined; }
  };

  mentions(i: number): Set<string> {
    const d = this.defs[i];
    const set = constants(d.body);
    constants(d.resultType, set);
    for (const dock of d.docks) constants(dock.type, set);
    return set;
  }

  // Earlier jobs that job i reaches through its statement, palette or
  // solution, and through theirs, in chapter order.
  dependencies(i: number): number[] {
    const needed = new Set<number>();
    const visit = (j: number, roots: Iterable<string>) => {
      for (const name of roots) {
        const k = this.index.get(name);
        if (k === undefined || k >= j || needed.has(k)) continue;
        needed.add(k);
        visit(k, this.mentions(k));
      }
    };
    const implementations = Object.values(this.zones[i]).flat().map(({ name }) => name);
    visit(i, [...this.mentions(i), ...this.level(i).allows.constants, ...implementations]);
    return [...needed].sort((a, b) => a - b);
  }

  noInfer(i: number) { return parseNoInfer(this.level(i).noInfer); }

  // Job i as a machine. The statement is locked; the body is empty, or the
  // reference solution with `solution`.
  machine(i: number, { solution = false, locked = !solution }: { solution?: boolean; locked?: boolean } = {}): Machine {
    const d = this.defs[i];
    const def: LevelTerms = solution ? d : { ...d, body: { tag: 'hole' } };
    return importMachine(def, { arity: this.arity, locked, noInfer: this.noInfer(i) });
  }

  // The earlier machines job i may use, then the player's machine.
  workspace(i: number, own: Machine): Workspace {
    const earlier = this.dependencies(i).map((j) => this.machine(j, { solution: true }));
    return { ...(this.chapter.types ? { types: this.chapter.types } : {}), machines: [...earlier, own] };
  }

  check(i: number, own: Machine): WorkspaceResult {
    return elaborateWorkspace(this.workspace(i, own), { resultOnly: true });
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
