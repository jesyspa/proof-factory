// Applies random edit sequences through model.mjs to the example and to every
// campaign level (its statement and its reference solution), and checks after
// each edit that the model stays consistent, that the analysis and every
// theme's drawing do not crash, that a save and load round trip analyzes the
// same, and that a level's statement stays as it was. Every distinct Lean
// export is collected and run through Lean 4.33, including draft warnings.
//
//   node editor/fuzz.mjs [runs=200] [steps=30] [seed=1]
//
// `fuzz(options)` returns the problems found; editor.test.mjs runs a short one.
import { readFileSync } from 'node:fs';
import { runLean } from '../core/run-lean.mjs';
import { analyzeWorkspace } from './analyze.mjs';
import { Chapter } from './level.mjs';
import * as model from './model.mjs';
import { buildScene } from './scene.mjs';
import { themes } from './themes/index.mjs';
import { drawScene } from './themes/svg.mjs';

const CONSTANTS = ['Nat', 'Nat.zero', 'Nat.succ', 'List', 'List.nil', 'List.cons', 'Eq', 'Eq.refl', 'Eq.symm', 'Eq.trans',
  'congrArg', 'And', 'And.intro', 'And.left', 'And.right', 'Or', 'Or.inl', 'Or.inr', 'Or.elim', 'Iff', 'Iff.intro',
  'Iff.mp', 'Iff.mpr', 'Exists', 'Exists.intro', 'Exists.elim', 'True', 'True.intro', 'False', 'Not', 'Unit', 'Unit.unit', 'Bool', 'Bool.false', 'Bool.true',
  'Prod', 'Prod.mk', 'Prod.fst', 'Prod.snd', 'Sum', 'Sum.inl', 'Sum.inr', 'Option', 'Option.none', 'Option.some', 'Classical.em'];

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));

function rng(seed) {
  let s = seed >>> 0 || 1;
  const next = () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 2 ** 32;
  };
  return { next, int: (n) => Math.floor(next() * n), pick: (xs) => xs[Math.floor(next() * xs.length)] };
}

// The workspaces to start from: { name, workspace, chapter?, level? }.
function seeds() {
  const out = [{ name: 'example', workspace: read('examples/induction.json') }];
  const campaign = read('../campaign/campaign.json');
  for (const file of campaign.chapters) {
    const chapter = new Chapter(read(`../campaign/${file}`));
    chapter.chapter.levels.forEach((level, i) => {
      out.push({ name: `${level.id} (statement)`, workspace: chapter.workspace(i), chapter, level: i });
      out.push({ name: `${level.id} (solution)`, workspace: chapter.workspace(i, { solution: true }), chapter, level: i });
    });
  }
  return out;
}

const JS_ERROR = /Cannot read|is not a function|is not iterable|undefined|Maximum call stack|of null/;

// The parts of a locked node or wire a player may change: positions and sizes.
const statementOf = (floor) => JSON.stringify([
  floor.nodes.filter((n) => n.locked).map(({ x, y, w, h, resultX, docks, ...rest }) => ({ ...rest, docks: docks?.map(({ x: _, ...d }) => d) })),
  floor.wires.filter((w) => w.locked),
]);

function invariants(floor) {
  const problems = [];
  const nodes = model.nodeMap(floor);
  if (nodes.size !== floor.nodes.length) problems.push('duplicate node ids');
  const sockets = new Set();
  for (const w of floor.wires) {
    if (!nodes.has(w.from.node) || !nodes.has(w.to.node)) problems.push(`wire ${w.id} dangles`);
    const key = `${w.to.node}/${w.to.port}`;
    if (sockets.has(key)) problems.push(`socket ${key} has two wires`);
    sockets.add(key);
  }
  for (const n of floor.nodes) {
    if (n.kind === 'floor') continue;
    if (n.kind === 'arm') {
      if (nodes.get(n.match)?.kind !== 'match') problems.push(`arm ${n.id} has no Match`);
    } else if (!model.isZone(nodes.get(n.zone) ?? {})) problems.push(`${n.id} is in no zone`);
    const seen = new Set();
    for (let z = model.parentZone(nodes, n); z != null; z = model.parentZone(nodes, nodes.get(z) ?? {})) {
      if (seen.has(z) || z === n.id) { problems.push(`${n.id} is inside itself`); break; }
      seen.add(z);
    }
    for (const port of Object.keys(n.blueprint?.abstract ?? {})) {
      if (!model.abstractable(n, port)) problems.push(`${n.id} abstracts ${port}`);
      if (port.startsWith('gap:') && !n.docks.some((d) => `gap:${d.id}` === port)) problems.push(`${n.id} abstracts a missing dock`);
    }
  }
  return problems;
}

// Every outlet and every socket on a floor, from the model and the analysis.
function ports(floor, a) {
  const outlets = [];
  const sockets = [];
  for (const n of floor.nodes) {
    if (!['floor', 'arm'].includes(n.kind)) outlets.push({ node: n.id, port: 'out' });
    for (const d of n.docks ?? []) {
      outlets.push({ node: n.id, port: `dock:${d.id}` });
      sockets.push({ node: n.id, port: `type:${d.id}` }, { node: n.id, port: `gap:${d.id}` });
    }
    if (model.isZone(n)) sockets.push({ node: n.id, port: 'result' });
    if (n.kind === 'floor') sockets.push({ node: n.id, port: 'resultType' });
    if (n.kind === 'built') sockets.push({ node: n.id, port: 'fn' });
    if (n.kind === 'match') sockets.push({ node: n.id, port: 'scrutinee' }, { node: n.id, port: 'motive' });
    for (const port of Object.keys(a?.sockets[n.id] ?? {})) sockets.push({ node: n.id, port });
  }
  return { outlets, sockets };
}

function edit(r, floor, a) {
  const { outlets, sockets } = ports(floor, a);
  const node = r.pick(floor.nodes);
  const zones = floor.nodes.filter(model.isZone);
  const at = (z) => [z.x + 10 + r.int(Math.max(1, z.w - 20)), z.y + 10 + r.int(Math.max(1, z.h - 20))];
  const level = r.int(3);
  switch (r.int(17)) {
    case 14: case 15: case 16: {
      // A wire whose type fits: an outlet whose label is the socket's.
      const fits = [];
      for (const s of sockets) {
        const label = a?.sockets[s.node]?.[s.port]?.label;
        if (!label) continue;
        for (const o of outlets) if (o.node !== s.node && a.outlets[o.node]?.[o.port]?.label === label) fits.push([o, s]);
      }
      const pair = r.pick(fits);
      return pair && ['addWire (fits)', model.addWire(floor, ...pair)];
    }
    case 0: case 1: {
      const from = r.pick(outlets), to = r.pick(sockets);
      return from && to && ['addWire', model.addWire(floor, from, to)];
    }
    case 3: return floor.wires.length && ['deleteWire', model.deleteWire(floor, r.pick(floor.wires).id)];
    case 4: return ['deleteNode', model.deleteNode(floor, node.id, a?.matches)];
    case 5: {
      const z = r.pick(zones.filter((n) => n.docks?.length));
      return z && ['deleteDock', model.deleteDock(floor, z.id, r.pick(z.docks).id)];
    }
    case 6: {
      const z = r.pick(zones);
      return ['addDock', model.addDock(floor, z.id, r.pick(['', 'x', 'n', 'h', 'Nat', 'fun']), r.int(z.w))];
    }
    case 7: return ['toggleBlueprint', model.toggleBlueprint(floor, node.id, a?.sockets[node.id])];
    case 8: {
      const ps = sockets.filter((s) => s.node === node.id);
      return ps.length && ['toggleAbstract', model.toggleAbstract(floor, node.id, r.pick(ps).port)];
    }
    case 9: {
      const from = r.pick(outlets);
      return from && ['build', model.build(floor, from.node, from.port, 0, 0, level)];
    }
    case 10: {
      const z = r.pick(zones);
      const [x, y] = at(z);
      model.moveBy(floor, node.id, x - node.x, y - node.y);
      return ['settle', model.settle(floor, node.id, x, y)];
    }
    default: {
      const [x, y] = at(r.pick(zones));
      const template = r.pick([
        ...CONSTANTS.map((name) => ({ kind: 'const', name })),
        ...floor.nodes.length ? [] : [],
        { kind: 'sort', sort: 0 }, { kind: 'sort', sort: 1 }, { kind: 'self' }, { kind: 'match' },
        { kind: 'lambda' }, { kind: 'lambda', blueprint: true }, { kind: 'pi' }, { kind: 'arrow' }, { kind: 'built' },
      ]);
      return ['placeNode', model.placeNode(floor, template, x, y, level)];
    }
  }
}

function analyzeSynced(workspace, current) {
  let a = analyzeWorkspace(workspace);
  if (model.syncArms(workspace.floors[current], a.floors[current].matches)) a = analyzeWorkspace(workspace);
  return a;
}

const summary = (a) => JSON.stringify(a.floors.map((f) => [f.status, f.errors, f.nodeErrors, f.wireErrors, f.lean ?? null]));

export function fuzz({ runs = 200, steps = 30, seed = 1, keep = 0.9, lean = true, log = () => {} } = {}) {
  const r = rng(seed);
  const all = seeds();
  const problems = [];
  const leanSamples = new Map();
  for (let run = 0; run < runs; run++) {
    const start = all[run % all.length];
    const workspace = structuredClone(start.workspace);
    const current = workspace.floors.length - 1;
    const floor = workspace.floors[current];
    const statement = statementOf(floor);
    const history = [];
    let a = analyzeSynced(workspace, current);
    for (let step = 0; step < steps; step++) {
      const where = `${start.name} seed ${seed} run ${run} step ${step}`;
      const report = (message) => problems.push({ where, message, history: [...history] });
      try {
        const before = { a, nodes: structuredClone(floor.nodes), wires: structuredClone(floor.wires), nextId: floor.nextId };
        const done = edit(r, floor, a.floors[current]);
        if (done) history.push(done[0]);
        a = analyzeSynced(workspace, current);
        // Mostly stay among floors that export, where a wrong Lean output hides.
        if (before.a.floors[current].lean && !a.floors[current].lean && r.next() < keep) {
          Object.assign(floor, { nodes: before.nodes, wires: before.wires, nextId: before.nextId });
          a = before.a;
          if (done) history.pop();
          continue;
        }
      } catch (error) {
        report(`edit or analysis threw: ${error.stack}`);
        break;
      }
      const f = a.floors[current];
      for (const message of [...f.errors, ...Object.values(f.nodeErrors), ...Object.values(f.wireErrors)]) {
        if (JS_ERROR.test(message)) report(`analysis error looks like a crash: ${message}`);
      }
      for (const p of invariants(floor)) report(p);
      if (statementOf(floor) !== statement) report('the statement changed');
      const locked = new Set(floor.nodes.filter((n) => n.locked && n.kind !== 'floor').map((n) => n.id));
      for (const n of floor.nodes) if (!n.locked && locked.has(n.zone)) report(`${n.id} entered a statement zone`);
      try {
        for (const theme of themes) {
          for (const view of [{ focus: 0, expanded: false, scale: 1, open: new Set() },
            { focus: 1, expanded: true, scale: 2, open: new Set(floor.nodes.map((n) => n.id)) }]) {
            drawScene(buildScene(floor, f, view, null, theme.metrics), theme);
          }
        }
      } catch (error) {
        report(`drawing threw: ${error.stack}`);
      }
      const loaded = model.upgrade(JSON.parse(JSON.stringify(workspace)));
      if (start.chapter) loaded.resultOnly = true;
      if (summary(analyzeWorkspace(loaded)) !== summary(a)) report('a save and load round trip analyses differently');
      if (start.chapter && start.chapter.solved(start.level, a) && f.status !== 'complete') report('solved without a complete floor');
      if (a.lean && !leanSamples.has(a.lean)) {
        const drafts = a.floors.filter((f) => f.lean && f.status === 'unfinished').map((f) => f.lean);
        leanSamples.set(a.lean, { where, drafts });
      }
    }
    if (problems.length > 50) break;
  }
  log(`${leanSamples.size} distinct Lean outputs`);
  // Lean stops after 100 errors in one run, so check a few samples at a time.
  const samples = [...leanSamples];
  if (lean) for (let i = 0; i < samples.length; i += 20) problems.push(...checkLean(samples.slice(i, i + 20)));
  return problems;
}

// Runs every sample in its own namespace in one Lean process, and blames
// each diagnostic on the sample whose lines it falls in.
export function checkLean(samples) {
  let source = 'set_option linter.unusedVariables false\n';
  const ranges = [];
  let k = 0;
  for (const [text, { where, drafts }] of samples) {
    const first = source.split('\n').length;
    source += `namespace Fuzz${k++}\n${text}\nend Fuzz${k - 1}\n`;
    // Lean can repeat the warning at one declaration while compiling a
    // recursive definition, so track the declaration line, not the count.
    const expected = new Set(drafts.map((draft) => first + text.slice(0, text.indexOf(draft)).split('\n').length));
    ranges.push({ first, last: source.split('\n').length, where, text, expected, warned: new Set() });
  }
  const run = runLean(source);
  if (run.error) return [{ where: 'lean', message: String(run.error) }];
  const problems = new Map();
  const report = (range, message) => {
    if (!problems.has(range)) problems.set(range, { where: range.where, message: `${message}\n${range.text}` });
  };
  const diagnostics = run.stdout + run.stderr;
  // Lean 4.33 tags some diagnostics with a code: `error(lean.unknownIdentifier):`.
  for (const [, line, severity, message] of diagnostics.matchAll(/^<stdin>:(\d+):\d+: (error|warning)(?:\([^)]*\))?: (.*)$/gm)) {
    const range = ranges.find((x) => Number(line) >= x.first && Number(line) < x.last);
    if (!range) return [{ where: 'lean', message: diagnostics }];
    if (severity === 'warning' && message === 'declaration uses `sorry`' && range.expected.has(Number(line))) {
      range.warned.add(Number(line));
    } else report(range, `Lean ${severity}: ${message}`);
  }
  for (const range of ranges) {
    if (range.warned.size !== range.expected.size) report(range, 'A draft did not produce a sorry warning');
  }
  if (run.status !== 0 && !problems.size) return [{ where: 'lean', message: diagnostics || `Lean exited with ${run.status}` }];
  return [...problems.values()];
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [runs = 200, steps = 30, seed = 1] = process.argv.slice(2).map(Number);
  const problems = fuzz({ runs, steps, seed, log: console.log });
  for (const p of problems) console.log(`\n# ${p.where}\n${p.history ? `edits: ${p.history.join(', ')}\n` : ''}${p.message}`);
  console.log(`\n${problems.length} problems`);
  process.exitCode = problems.length ? 1 : 0;
}
