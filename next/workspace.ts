// Elaborates a workspace's machines in order, each a constant to the ones
// after it, and prints the checked ones as a Lean program.
import { declareTypes } from '../campaign/elaborate.mjs';
import { resultGraph } from '../campaign/result-graph.mjs';
import type { Core, InductiveEntry } from '../core/checker.mjs';
import { printCandidate, printDefinition, printInductive } from '../core/lean.mjs';
import { leanCore } from '../core/prelude.mjs';
import { anyTerm } from '../core/terms.mjs';
import type { Term } from '../core/terms.mjs';
import { elaborateMachine } from './elaborate.ts';
import type { Elaboration } from './elaborate.ts';
import { rootOf } from './graph.ts';
import type { Machine, Workspace } from './graph.ts';

export interface MachineResult { elaboration: Elaboration; lean?: string }
export interface WorkspaceResult {
  core: Core;
  machines: MachineResult[];
  // The checked machines as Lean, with the declared types they use.
  lean: string;
  // The last machine's rejected candidate after the checked machines, for
  // comparing the elaborator's verdict with Lean's.
  rejectedLean?: string;
}

const NAMESPACE = 'Floors';
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const options = (m: Machine) => ({ keepParameterNames: true, arity: rootOf(m)?.ports.length });

interface Compilation {
  core: Core;
  typeNames: string[];
  mentioned: Set<string>;
  machines: MachineResult[];
}

function start(types: Workspace['types']): Compilation {
  const core = leanCore();
  declareTypes(core, types);
  return { core, typeNames: (types ?? []).map(({ name }) => name), mentioned: new Set(), machines: [] };
}

// The declared types a term mentions, through constructors and projections.
function mention(core: Core, names: Set<string>, ...terms: Term[]) {
  for (const term of terms) anyTerm(term, (t) => {
    if (t.tag === 'const') {
      const entry = core.declaration(t.name);
      const family = entry.kind === 'constructor' ? entry.family : entry.kind === 'definition' ? entry.projection?.family : undefined;
      names.add(family?.name ?? t.name);
    }
    return false;
  });
}

function append({ core, mentioned, machines }: Compilation, machine: Machine, resultOnly: boolean) {
  const elaboration = elaborateMachine(core, machine);
  if (resultOnly) {
    const graph = resultGraph(machine, rootOf(machine));
    if (graph !== machine) {
      const checked = elaborateMachine(core, graph);
      // Keep socket labels and editing advice for loose blocks, without
      // letting them affect the checked definition or report failure on success.
      if (checked.definition || elaboration.definition) elaboration.errors = checked.errors;
      elaboration.definition = checked.definition;
      elaboration.candidate = checked.candidate;
    }
  }
  const r: MachineResult = { elaboration };
  if (!IDENT.test(machine.name)) elaboration.errors.push({ at: { kind: 'machine' }, message: `"${machine.name}" is not a valid name` });
  else if (elaboration.definition) {
    try {
      core.addDefinition(elaboration.definition);
      r.lean = printDefinition(core, machine.name, options(machine));
      mention(core, mentioned, elaboration.definition.type, elaboration.definition.body);
    } catch (error) {
      elaboration.errors.push({ at: { kind: 'machine' }, message: error instanceof Error ? error.message : String(error) });
      elaboration.candidate = elaboration.definition;
      delete elaboration.definition;
    }
  }
  machines.push(r);
}

function finish({ core, typeNames, machines, mentioned }: Compilation, last?: Machine): WorkspaceResult {
  const types = typeNames.map((name) => core.declaration(name) as InductiveEntry);
  const program = (definitions: string[], names: Set<string>) => {
    if (!definitions.length) return '';
    // Later types may use earlier ones, so walk the declarations backwards.
    for (const family of [...types].reverse()) {
      if (names.has(family.name)) mention(core, names, ...[...family.constructors.values()].map((c) => c.type));
    }
    const inductives = types.filter((f) => names.has(f.name)).map((f) => printInductive(core, f.name));
    return `namespace ${NAMESPACE}\n\n${[...inductives, ...definitions].join('\n')}\nend ${NAMESPACE}\n`;
  };
  const defs = machines.flatMap((m) => (m.lean ? [m.lean] : []));
  const result: WorkspaceResult = { core, machines, lean: program(defs, mentioned) };
  const candidate = machines.at(-1)?.elaboration.candidate;
  if (last && candidate && machines.slice(0, -1).every((m) => m.lean)) {
    try {
      const names = new Set(mentioned);
      mention(core, names, candidate.type, candidate.body);
      const source = printCandidate(core, candidate, { ...options(last), explicitInputs: true });
      result.rejectedLean = program([...defs, source], names);
    } catch { /* some rejected terms cannot be printed */ }
  }
  return result;
}

export function elaborateWorkspace(workspace: Workspace, { resultOnly = false } = {}): WorkspaceResult {
  const state = start(workspace.types);
  for (const [i, machine] of workspace.machines.entries()) {
    append(state, machine, resultOnly && i === workspace.machines.length - 1);
  }
  return finish(state, workspace.machines.at(-1));
}

// Compile the fixed prefix once. No part of the stored checker or reports is
// exposed to callers, and only the player machine uses result-only checking.
export function prepareWorkspace(prerequisites: Workspace): (own: Machine) => WorkspaceResult {
  const prefix = start(prerequisites.types);
  for (const machine of prerequisites.machines) append(prefix, machine, false);
  return (own) => {
    const core = prefix.core.fork();
    const machines = prefix.machines.map(({ elaboration: { metas, ...report }, lean }) => {
      const [store, copy] = metas.fork(core, report);
      return { elaboration: { ...copy, metas: store }, ...(lean !== undefined ? { lean } : {}) };
    });
    const state = { ...prefix, core, machines, mentioned: new Set(prefix.mentioned) };
    append(state, own, true);
    return finish(state, own);
  };
}
