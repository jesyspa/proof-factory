// Random edits to the campaign's reference solutions, comparing the
// elaborator's verdict with Lean's: a board it accepts must export Lean
// that Lean accepts, and a complete board it rejects must export Lean that
// Lean rejects. Run with `node editor/fuzz.ts --check-lean [runs] [edits] [seed]`.
import { runLean } from '../core/run-lean.ts';
import type { Term } from '../core/terms.ts';
import { campaignWorkspaces } from './campaign.ts';
import { endKey, fixedSockets, isZone, outletScope, outlets, socketScope, zonesBetween } from './graph.ts';
import type { End, Machine, Node, Outlet, Socket, Workspace } from './graph.ts';
import { elaborateWorkspace } from './workspace.ts';
import type { WorkspaceResult } from './workspace.ts';
import type { BoardAnalysis, ElabError } from './elaborate.ts';

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  const next = () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 2 ** 32;
  };
  return { next, int: (n: number) => Math.floor(next() * n), pick: <T>(xs: readonly T[]): T | undefined => xs[Math.floor(next() * xs.length)] };
}
type Rng = ReturnType<typeof rng>;

const piCount = (t: Term) => {
  let n = 0;
  for (; t.tag === 'pi'; t = t.body) n++;
  return n;
};

// One random edit to the board; a description, or undefined if none applied.
function edit(r: Rng, ws: Workspace, result: WorkspaceResult): string | undefined {
  const machine = ws.machines.at(-1)!;
  const elaboration = result.machines.at(-1)!.analysis;
  const nodes = new Map(machine.nodes.map((n) => [n.id, n]));
  const sockets: End<Socket>[] = [];
  for (const n of machine.nodes) {
    if (n.locked && n.kind !== 'machine') continue;
    const known = [...fixedSockets(n), ...(elaboration.sockets.get(n.id) ?? []).map((s) => s.socket)];
    for (const s of known) {
      if (n.kind === 'machine' && s.kind !== 'result') continue;
      if (!sockets.some((x) => x.node === n.id && endKey(x) === endKey({ node: n.id, port: s }))) sockets.push({ node: n.id, port: s });
    }
  }
  const visible = (to: End<Socket>) => machine.nodes.flatMap((n) => outlets(n).flatMap((o): End<Outlet>[] =>
    n.id !== to.node && zonesBetween(nodes, socketScope(nodes.get(to.node)!, to.port), outletScope(nodes, n, o)) ? [{ node: n.id, port: o }] : []));
  const typeOf = (e: End<Outlet>) => {
    const t = elaboration.outlets.get(e.node)?.find((o) => endKey({ node: e.node, port: o.outlet }) === endKey(e))?.type;
    return t && elaboration.metas.show(t);
  };
  const expectedOf = (e: End<Socket>) => {
    const t = elaboration.sockets.get(e.node)?.find((s) => endKey({ node: e.node, port: s.socket }) === endKey(e))?.expected;
    return t && elaboration.metas.show(t);
  };
  const free = machine.wires.filter((w) => !w.locked);
  switch (r.int(6)) {
    case 0: case 1: { // rewire to another visible outlet, preferring one whose type fits
      const w = r.pick(free);
      if (!w) return;
      const choices = visible(w.to).filter((o) => endKey(o) !== endKey(w.from));
      const want = expectedOf(w.to);
      const fits = choices.filter((o) => want && typeOf(o) === want);
      const from = r.pick(fits.length && r.next() < 0.7 ? fits : choices);
      if (!from) return;
      w.from = from;
      return `rewire ${w.id} from ${endKey(from)}`;
    }
    case 2: { // remove a wire, leaving the input to inference
      const w = r.pick(free);
      if (!w) return;
      machine.wires = machine.wires.filter((x) => x !== w);
      return `delete ${w.id}`;
    }
    case 3: { // wire an unwired socket
      const wired = new Set(machine.wires.map((w) => endKey(w.to)));
      const to = r.pick(sockets.filter((s) => !wired.has(endKey(s))));
      const from = to && r.pick(visible(to));
      if (!to || !from) return;
      const id = `fz${machine.wires.length}_${r.int(1e6)}`;
      machine.wires.push({ id, from, to });
      return `wire ${id} ${endKey(from)} -> ${endKey(to)}`;
    }
    case 4: { // another constant of the same arity
      const consts = machine.nodes.filter((n): n is Node & { kind: 'const' } => n.kind === 'const' && !n.locked);
      const n = r.pick(consts);
      if (!n) return;
      let arity: number;
      try { arity = piCount(result.core.declaration(n.name).type); } catch { return; }
      const names = result.core.names().filter((x) => x !== n.name && piCount(result.core.declaration(x).type) === arity);
      const name = /^\d+$/.test(n.name) ? String(Math.max(0, Number(n.name) + r.pick([-1, 1])!)) : r.pick(names);
      if (!name) return;
      n.name = name;
      return `const ${n.id} = ${name}`;
    }
    default: { // flip a Build's argument count
      const builds = machine.nodes.filter((n): n is Node & { kind: 'build' } => n.kind === 'build' && !n.locked);
      const n = r.pick(builds);
      if (!n) return;
      n.applyCount = Math.max(1, (n.applyCount ?? 1) + r.pick([-1, 1])!);
      return `applyCount ${n.id} = ${n.applyCount}`;
    }
  }
}

// Whether Lean can judge a rejected board's export. Faults in blocks the
// definition does not use are the game's, not Lean's, and so is an unwired
// input whose value inference found. The Lean printer leaves out match
// motives and indices, so a fault in one does not show.
export function comparable(machine: Machine, e: BoardAnalysis, errors: readonly ElabError[]) {
  const unused = new Set(e.unused);
  const wires = new Map(machine.wires.map((w) => [w.id, w]));
  const target = (at: ElabError['at']) =>
    at.kind === 'wire' ? wires.get(at.wire)?.to : at.kind === 'machine' ? undefined : { node: at.node, port: at.kind === 'socket' ? at.socket : undefined };
  const motive = errors.some(({ at }) => ['motive', 'index'].includes(target(at)?.port?.kind ?? ''));
  const missing = (at: ElabError['at']) => at.kind === 'socket' &&
    !!e.sockets.get(at.node)?.find((s) => endKey({ node: at.node, port: s.socket }) === endKey({ node: at.node, port: at.socket }))?.missing;
  const usedFault = errors.some(({ at }) => { const t = target(at); return !missing(at) && (!t || !unused.has(t.node)); });
  return usedFault && !motive;
}

export interface Sample { where: string; source: string; accepted: boolean }
export interface Problem { where: string; message: string }

export function fuzz({ runs = 100, edits = 3, seed = 1, only = -1, inspect = (_: WorkspaceResult) => {} } = {}) {
  const r = rng(seed);
  const starts = campaignWorkspaces().flatMap(({ chapter, workspace }) =>
    workspace.machines.map((_, i) => ({ name: `${chapter.id}/${workspace.machines[i].name}`, workspace: { ...workspace, machines: workspace.machines.slice(0, i + 1) } })));
  const samples = new Map<string, Sample>();
  const problems: Problem[] = [];
  const counts = { accepted: 0, rejected: 0, incomplete: 0 };
  for (let run = 0; run < runs; run++) {
    const start = starts[r.int(starts.length)];
    const ws: Workspace = { ...start.workspace, machines: [...start.workspace.machines.slice(0, -1), structuredClone(start.workspace.machines.at(-1)!) as Machine] };
    const history: string[] = [];
    let result = elaborateWorkspace(ws);
    for (let step = 0; step < edits; step++) {
      const where = `${start.name} seed ${seed} run ${run}: ${[...history].join('; ')}`;
      let done: string | undefined;
      try {
        done = edit(r, ws, result);
        if (done) history.push(done);
        result = elaborateWorkspace(ws);
      } catch (error) {
        if (only === run) throw error;
        problems.push({ where: `${where}; ${done ?? ''}`, message: `threw: ${error instanceof Error ? error.stack : error}` });
        break;
      }
    }
    const where = `${start.name} seed ${seed} run ${run}: ${history.join('; ')}`;
    if (only >= 0) { if (run === only) inspect(result); continue; }
    const last = result.machines.at(-1)!;
    if (last.verdict.lean) {
      counts.accepted++;
      samples.set(result.lean, { where, source: result.lean, accepted: true });
    } else if (result.rejectedLean && comparable(ws.machines.at(-1)!, last.analysis, last.verdict.errors)) {
      counts.rejected++;
      samples.set(result.rejectedLean, { where, source: result.rejectedLean, accepted: false });
    } else counts.incomplete++;
  }
  // Lean stops after 100 errors in one run, so check a few samples at a time.
  const all = [...samples.values()];
  for (let i = 0; i < all.length; i += 20) problems.push(...checkLean(all.slice(i, i + 20)));
  return { problems, counts, distinct: samples.size };
}

// Runs every sample in its own namespace in one Lean process and compares
// each sample's diagnostics with its verdict.
function checkLean(samples: Sample[]): Problem[] {
  let source = 'set_option linter.unusedVariables false\n';
  const ranges: { first: number; last: number; sample: Sample; errors: string[] }[] = [];
  samples.forEach((sample, k) => {
    const first = source.split('\n').length;
    source += `namespace Fuzz${k}\n${sample.source}\nend Fuzz${k}\n`;
    ranges.push({ first, last: source.split('\n').length, sample, errors: [] });
  });
  if (!ranges.length) return [];
  const run = runLean(source);
  if (run.error) return [{ where: 'lean', message: String(run.error) }];
  const diagnostics = run.stdout + run.stderr;
  for (const [, line, message] of diagnostics.matchAll(/^<stdin>:(\d+):\d+: error(?:\([^)]*\))?: (.*)$/gm)) {
    const range = ranges.find((x) => Number(line) >= x.first && Number(line) < x.last);
    if (!range) return [{ where: 'lean', message: diagnostics }];
    range.errors.push(message);
  }
  return ranges.flatMap(({ sample, errors }) => {
    if (sample.accepted && errors.length) return [{ where: sample.where, message: `accepted, but Lean says: ${errors[0]}\n${sample.source}` }];
    if (!sample.accepted && !errors.length) return [{ where: sample.where, message: `rejected, but Lean accepts:\n${sample.source}` }];
    return [];
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv[2] !== '--check-lean') {
    console.error('Usage: node editor/fuzz.ts --check-lean [runs] [edits] [seed]');
    process.exit(2);
  }
  const [runs = 200, edits = 3, seed = 1] = process.argv.slice(3).map(Number);
  const { problems, counts, distinct } = fuzz({ runs, edits, seed });
  for (const p of problems) console.log(`\n# ${p.where}\n${p.message}`);
  console.log(`\n${JSON.stringify(counts)}, ${distinct} distinct Lean samples, ${problems.length} problems`);
  process.exitCode = problems.length ? 1 : 0;
}
