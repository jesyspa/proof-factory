import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { Core } from '../core/checker.ts';
import { proofReading } from '../campaign/behavior-goals.mjs';
import { zoneLabels } from '../campaign/container-implementations.mjs';
import { leanAccepts } from '../core/lean-batch.ts';
import { checkLean } from '../core/run-lean.ts';
import { parseManifest } from '../campaign/schema.mjs';
import { readChapter, readManifest } from '../campaign/read.mjs';
import { chapterProgram, goldenDir, goldens } from '../test-support/lean-goldens.ts';
import { nightlyTest } from '../test-support/nightly.ts';
import { blankPresentation } from './app/board.ts';
import { MAX_SCALE } from './app/camera.ts';
import { arrange, context, findSpot, GRID, hasRoom, layerOfPart, layerRect } from './app/canvas/geometry.ts';
import { readParts } from './app/canvas/parts.ts';
import { renderScene } from './app/canvas/render.ts';
import type { Part, Scene } from './app/canvas/scene.ts';
import { PALETTES } from './app/canvas/theme.ts';
import { deferredGame, shiftFixtures } from './app/game-fixture.ts';
import { assignLayers, layerOf } from './app/layers.ts';
import { rootOf } from './graph.ts';
import { addBlock, addWire, freshName } from './edit.ts';
import { Shift, startMachine } from './level.ts';
import { nextJobHint, starterParts } from './job-hint.ts';

test('manifest validation identifies the bad entry before fetching chapters', () => {
  assert.throws(() => parseManifest({ title: 'Shifts', intro: 'Start here', chapters: ['../other.json'] }), /campaign\.json\.chapters\[0\].*relative/);
});

test('each campaign chapter has a Lean golden and none are left over', () => {
  const files = readdirSync(goldenDir, { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.lean'));
  assert.deepEqual(files.sort(), goldens.map(({ name }) => name).sort());
});

for (const { chapter, name } of goldens) {
  test(`${chapter}: exported reference solutions match ${name}`, () => {
    const program = chapterProgram(chapter);
    assert.equal(program, readFileSync(join(goldenDir, name), 'utf8'),
      `${name}: review the export change before updating with node test-support/lean-goldens.ts --update`);
    if (checkLean) leanAccepts(program, { warnings: true });
  });
}

test('a type inferred by peeling a sum carries no leftover + 0', () => {
  const shift = new Shift(readChapter('fixtures/boards.json'));
  const i = shift.index.get('even_add')!;
  const machine = shift.machine(i);
  const arm = machine.nodes.find((n) => n.kind === 'arm' && n.ctor === 'Even.step')!.id;
  const [self] = addBlock(machine, { kind: 'self' }, arm), [step] = addBlock(machine, { kind: 'const', name: 'Even.step' }, arm);
  addWire(machine, { node: self, port: { kind: 'out' } }, { node: step, port: { kind: 'arg', index: 1 } });
  addWire(machine, { node: step, port: { kind: 'out' } }, { node: arm, port: { kind: 'result' } });
  const { analysis } = shift.check(i, machine).machines.at(-1)!;
  assert.equal(analysis.metas.show(analysis.sockets.get(self)![3].expected!).replaceAll('\u00a0', ' '), 'Even k');
});

test('a block keeps the types its output tells while a Build feeding it has no function', () => {
  const shift = new Shift(readChapter('fixtures/boards.json'));
  const i = shift.index.get('map')!;
  const machine = shift.machine(i);
  const front = machine.nodes.find((n) => n.kind === 'const' && n.name === 'List.cons' && !n.locked)!;
  assert.ok(front.kind === 'const');
  const [build] = addBlock(machine, { kind: 'build' }, front.zone);
  addWire(machine, { node: build, port: { kind: 'out' } }, { node: front.id, port: { kind: 'arg', index: 1 } });
  const { analysis } = shift.check(i, machine).machines.at(-1)!;
  assert.equal(analysis.metas.show(analysis.outlets.get(front.id)![0].type!).replaceAll('\u00a0', ' '), 'List β');
});

test('+1 on a written number reads as a number', () => {
  const shift = new Shift(readChapter('fixtures/boards.json'));
  const i = shift.index.get('even_four')!;
  const machine = shift.machine(i);
  const root = machine.nodes.find((n) => n.kind === 'machine')!.id;
  const [step] = addBlock(machine, { kind: 'const', name: 'Even.step' }, root);
  addWire(machine, { node: step, port: { kind: 'out' } }, { node: root, port: { kind: 'result' } });
  const { analysis } = shift.check(i, machine).machines.at(-1)!;
  assert.equal(analysis.metas.show(analysis.sockets.get(step)![1].expected!).replaceAll('\u00a0', ' '), 'Even 2');
});

test('a new input does not take the name an ∃ binds', () => {
  const shift = new Shift(readChapter('fixtures/boards.json'));
  assert.equal(freshName(shift.machine(shift.index.get('not_exists')!)), 'y');
  assert.equal(freshName(shift.machine(shift.index.get('forall_trans')!)), 'x');
});

test('a “same” with no value wired reads as the claim it proves', () => {
  const shift = new Shift(readChapter('fixtures/boards.json'));
  const i = shift.index.get('two_plus_two')!;
  const machine = shift.machine(i);
  const same = machine.nodes.find((n) => n.kind === 'const' && n.name === 'Eq.refl')!.id;
  const { analysis } = shift.check(i, machine).machines.at(-1)!;
  assert.equal(analysis.metas.show(analysis.outlets.get(same)![0].type!), '2 + 2 = 4');
});

// The outside plugs carry a whole function or function type, not a label for
// the body. Keep the typed result socket inside the bottom of the zone.
function checkSidePorts(scene: Scene, core: Core, ...nodes: Part[]) {
  const scale = nodes.some(v => v.sheet) ? MAX_SCALE : 1;
  const svg = renderScene({ ...scene, nodes, wires: [] }, scale, { P: PALETTES.light, selected: null, core });
  const plugs = new Map([...svg.matchAll(/<g data-(?:outlet|socket)="([^"]+)"[^>]*>(.*?)<\/g>/gs)].map(([, key, body]) => [key, body]));
  const label = /<text\b|signature-type-socket/;
  for (const part of nodes) {
    const build = part.kind === 'build', edge = part.sheet ?? part;
    const ports = part.plugs.filter(q => build ? q.socket?.kind === 'fn' : q.outlet?.kind === 'out');
    assert.deepEqual(ports.map(q => q.side), [build ? 'left' : 'right'], part.kind);
    const [{ at, pill, text, boxed }] = ports;
    assert.ok(pill && !text && !boxed, part.kind);
    assert.ok(build ? at.x < edge.x : at.x > edge.x + edge.w, part.kind);
    if (!build) assert.ok(Math.abs(pill.x - edge.x - edge.w) < 1e-6, 'output touches the right edge');
    const drawn = plugs.get(`${part.id}|${build ? 'fn' : 'out'}`);
    assert.ok(drawn, part.kind);
    assert.doesNotMatch(drawn, label, part.kind);
    if (part.shape === 'zone') assert.match(plugs.get(`${part.id}|result`)!, /<text\b/, part.kind);
  }
}

// Solution and Hint must not demonstrate a λ zone when the job offers only
// block blueprints, even when two inputs must be abstracted together.
test('a two-input block blueprint solves its job and keeps its output bare at high zoom', () => {
  const shift = new Shift({ id: 'block_blueprint', title: 'Block blueprint', intro: '', levels: [{
    id: 'pair_proof', title: 'Pair a proof', kind: 'theorem', statement: ': True → True → True ∧ True',
    solution: 'fun a b => And.intro a b', allows: { constants: ['And.intro'], blueprint: true, lambda: false },
  }] });
  const game = deferredGame([shift]);
  game.open(0, 0, true);
  game.load(game.referenceBoard(game.machine));
  assert.ok(game.solved);
  const scene = game.scene.full!;
  const block = scene.nodes.find(v => v.sheet && v.node.kind === 'const' && v.node.blueprint?.abstract.length === 2)!;
  assert.ok(block);
  checkSidePorts(scene, game.result.core, block);
});

test('a Π zone has a bare output on the right', () => {
  const shift = new Shift({ id: 'pi_zone', title: 'Π zone', intro: '', levels: [{
    id: 'reflexive', title: 'Reflexivity', kind: 'theorem', statement: ': ∀ (n : Nat), n = n',
    solution: 'fun n => Eq.refl n', allows: { constants: [] },
  }] });
  const game = deferredGame([shift]);
  game.open(0, 0, true);
  const scene = game.scene.full!;
  const pi = scene.nodes.find(v => v.kind === 'pi')!;
  assert.ok(pi);
  checkSidePorts(scene, game.result.core, pi);
});

// Leave room to work in a flat blueprint, and put it left of its Build so
// the function pipe can meet the Build's left input from outside the block.
test('an empty blueprint has room to work and feeds a Build from the left', () => {
  const shift = new Shift({ id: 'flat_zone', title: 'Flat zone', intro: '', layers: false, levels: [{
    id: 'increment', title: 'Increment', kind: 'def', statement: '(n : Nat) : Nat',
    start: 'let f := fun x => _; f n', solution: 'let f := fun x => Nat.succ x; f n',
    allows: { constants: ['Nat.succ'], blueprint: true, lambda: true, build: true },
  }] });
  const game = deferredGame([shift]);
  game.open(0, 0, true);
  const scene = game.scene.full!;
  const zone = scene.nodes.find(v => v.kind === 'lambda' && v.blueprint)!;
  const build = scene.nodes.find(v => v.kind === 'build')!;
  assert.ok(game.machine.wires.some(w => w.from.node === zone.id && w.to.node === build.id && w.to.port.kind === 'fn'));
  assert.ok(zone.x + zone.w < build.x);
  checkSidePorts(scene, game.result.core, zone, build);
  const { x, y, w, h } = zone.floor!;
  const { refusal, grown } = game.placementCheck({ kind: 'lambda', blueprint: true }, zone.id, { x: x + w / 2, y: y + h / 2 }, { centerd: true });
  assert.deepEqual([refusal, grown], [undefined, []]);
});

test('Hint trims an unwired trailing input on a supplied Build', () => {
  const shift = new Shift({ id: 'fixture', title: 'Fixture', intro: 'Fixture', levels: [{
    id: 'forward', title: 'Forward', kind: 'theorem', statement: '(p q : Prop) (hp : p) (hq : q) : q → p',
    allows: { constants: [], blueprint: true, build: true, lambda: true },
    start: { detached: 'let f := fun (x : p) (y : q) => x; f hp _' },
    solution: 'let f := fun (x : p) (y : q) => x; f hp',
  }] });
  const game = deferredGame([shift]);
  game.open(0, 0, true);
  const starter = game.machine, { ref, unseen } = game.hintGuide(starter);
  const build = starter.nodes.find(n => n.kind === 'build')!, root = rootOf(starter)!;
  const hint = () => nextJobHint(game.machine, ref, game.analysis, { starter, unseen });
  assert.equal(game.wire({ node: root.id, port: { kind: 'port', port: root.ports[3].id } },
    { node: build.id, port: { kind: 'arg', index: 1 } }), undefined);
  assert.notEqual(hint().kind, 'trim-build');
  assert.ok(game.undo());
  const trim = hint();
  assert.ok(trim.kind === 'trim-build' && trim.node === build.id);
  game.applyHint(trim);
  assert.deepEqual(game.machine.wires, starter.wires);
  assert.equal(game.buildSteps(build.id)?.count, 1);
  assert.equal(hint().kind, 'wire');
});

function checkJob(shift: Shift, i: number, game?: ReturnType<typeof deferredGame>) {
  const job = shift.level(i), name = `${shift.chapter.id}/${job.id}`;
  const starter = game?.machine ?? startMachine(shift, i);
  const opening = game?.result ?? shift.check(i, starter);
  assert.deepEqual(opening.machines.at(-1)!.verdict.errors.filter(e => !e.gap), [], `${name}: fresh start has a type error`);
  assert.equal(game?.solved ?? shift.solved(i, opening), false, `${name}: fresh start wins`);

  const ref = game?.referenceBoard(starter, true) ?? shift.machine(i, { solution: true, locked: true });
  const supplied = starterParts(starter, ref);
  assert.ok(supplied, `${name}: start does not match the solution`);
  const result = shift.check(i, ref);
  assert.ok(shift.solved(i, result), `${name}: the reference board shown to the player does not win`);
  const { core, machines } = result;
  const { analysis } = machines.at(-1)!;
  if (job.kind === 'theorem') {
    const claim = analysis.sockets.get(rootOf(ref)!.id)?.find(s => s.socket.kind === 'result')?.expected;
    assert.ok(claim, `${name}: missing proof goal formula`);
    const formula = analysis.metas.show(claim);
    if (/[∧∨→¬∀∃↔]/u.test(formula)) assert.ok(proofReading(shift.chapter.id, job.id)?.trim(), `${name}: missing reading for ${formula}`);
  }
  if (!game) return;
  const start = game.presentation, layers = assignLayers(ref, analysis);
  for (const block of job.startingBlocks ?? []) {
    const kind = block.kind === 'built' ? 'build' : block.kind;
    const used = ref.nodes.filter(n => !n.locked && n.kind === kind && (block.name === undefined || ('name' in n && n.name === block.name)))
      .map(n => layerOf(layers, n.id));
    const layer = block.level ?? 0;
    if (used.length) assert.ok(used.includes(layer), `${name}: ${block.name ?? block.kind} starts on layer ${layer}, reference uses ${[...new Set(used)]}`);
  }

  // All missing parts must fit together with room to drop each a grid step
  // off center. Keep the actual opening's walls, dividers and blocks in place.
  const parts = readParts(ref, analysis, core, [], layers, game.flat, zoneLabels(shift.zones[i]), shift.declaredNames(i));
  const solved = blankPresentation();
  const layout = context(parts, solved, ref.wires);
  arrange(layout, rootOf(ref)!.id, true);
  const p = blankPresentation(), ctx = { ...layout, p };
  for (const [k, n] of supplied) {
    if (!parts.byId.has(k)) continue;
    p.boxes[k] = start.boxes[n.id];
    if (!solved.floors[k]) continue;
    const floor = p.floors[k] = start.floors[n.id];
    const { w, h } = solved.floors[k];
    assert.ok(floor.w >= w && floor.h >= h, `${name}: ${n.id} opens at ${floor.w}×${floor.h}, solution uses ${w}×${h}`);
    if (start.islands[n.id]) p.islands[k] = start.islands[n.id];
  }
  // Place large parts first. Leave each in the way of the rest, rather
  // than counting the same free space once per block.
  const missing = parts.order.filter(k => !supplied.has(k) && supplied.has(parts.byId.get(k)!.holder!));
  const area = (k: string) => solved.boxes[k].w * solved.boxes[k].h;
  for (const k of missing.sort((a, b) => area(b) - area(a))) {
    const part = parts.byId.get(k)!, zone = part.holder!, layer = layerOfPart(ctx, k);
    const { w, h } = solved.boxes[k];
    const box = p.boxes[k] = { x: 0, y: 0, w: w + 2 * GRID, h: h + 2 * GRID };
    assert.ok(layerRect(ctx, zone, layer) && hasRoom(ctx, zone, layer, k),
      `${name}: no room for ${part.title || part.kind} in ${supplied.get(zone)!.id} on layer ${layer}`);
    Object.assign(box, findSpot(ctx, zone, layer, box, k));
  }
}

nightlyTest('every campaign job starts unsolved and has a winning reference board', () => {
  const shifts = shiftFixtures(...readManifest().chapters, ...readManifest('sandbox/').chapters.map(file => `sandbox/${file}`));
  const game = deferredGame(shifts);
  for (const [c, shift] of shifts.entries()) for (const [i, job] of shift.chapter.levels.entries()) {
    // Open the actual layout for supplied blocks (whose layers matter) and
    // block blueprints (where Game converts the solution). For other jobs
    // the board model suffices unless auditing all the campaign layouts.
    const layout = process.env.PIPES_ALL_LAYOUTS === '1' || job.startingBlocks?.length || (job.allows.blueprint && !job.allows.lambda);
    if (layout) game.open(c, i, true);
    checkJob(shift, i, layout ? game : undefined);
  }
});

