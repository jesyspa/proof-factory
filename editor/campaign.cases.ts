import assert from 'node:assert/strict';
import test from 'node:test';
import type { Core } from '../core/checker.ts';
import { leanAccepts } from '../core/lean-batch.ts';
import { allBeats, parseChapter, parseManifest } from '../campaign/schema.mjs';
import { readChapter, readManifest } from '../campaign/read.mjs';
import { nightlyTest, runSlow } from '../test-support/nightly.ts';
import { campaignWorkspaces } from './campaign.ts';
import { blankPresentation } from './app/board.ts';
import { MAX_SCALE } from './app/camera.ts';
import { arrange, context, findSpot, GRID, hasRoom, layerOfPart, layerRect } from './app/canvas/geometry.ts';
import { readParts } from './app/canvas/parts.ts';
import { renderScene } from './app/canvas/render.ts';
import { buildScene } from './app/canvas/scene.ts';
import type { Scene } from './app/canvas/scene.ts';
import { PALETTES } from './app/canvas/theme.ts';
import { deferredGame, shiftFixtures } from './app/game-fixture.ts';
import { assignLayers } from './app/layers.ts';
import { startMachine } from './app/state.ts';
import { rootOf } from './graph.ts';
import type { Machine, Node } from './graph.ts';
import { addBlock, addWire, freshName } from './edit.ts';
import { Shift } from './level.ts';
import { elaborateWorkspace } from './workspace.ts';
import { starterParts } from './job-hint.ts';

test('manifest validation identifies the bad entry before fetching chapters', () => {
  assert.throws(() => parseManifest({ title: 'Shifts', intro: 'Start here', chapters: ['../other.json'] }), /campaign\.json\.chapters\[0\].*relative/);
});

for (const { chapter, workspace } of runSlow ? campaignWorkspaces() : []) {
  test(`${chapter.id}: every reference solution elaborates and Lean accepts it`, () => {
    const result = elaborateWorkspace(workspace);
    for (const { analysis, verdict } of result.machines) {
      assert.deepEqual(verdict.errors, [], analysis.name);
      assert.ok(verdict.definition && verdict.lean, analysis.name);
    }
    leanAccepts(result.lean, { warnings: true });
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

const campaignShifts = () => shiftFixtures(...readManifest().chapters);

// A blueprint or Π gives the whole function or function type at the right.
// The typed result socket at the bottom is inside the zone and takes a pipe.
const sideOutput = (n: Node) => n.kind === 'pi' || ('blueprint' in n && !!n.blueprint);
const hasSidePort = (n: Node) => sideOutput(n) || n.kind === 'build';

function checkSidePorts(scene: Scene, core: Core, name: string) {
  // Draw only the parts under test. Other blocks' signature diagrams can be expensive.
  const nodes = scene.nodes.filter(v => hasSidePort(v.node));
  const scale = nodes.some(v => v.blueprint && v.shape === 'block') ? MAX_SCALE : 1;
  const svg = renderScene({ ...scene, nodes, wires: [] }, scale, { P: PALETTES.light, selected: null, core });
  // A tooltip can name the type, but no caption or zoomed-in type wire belongs on the plug.
  const plugs = new Map([...svg.matchAll(/<g data-(?:outlet|socket)="([^"]+)"[^>]*>(.*?)<\/g>/gs)].map(([, key, body]) => [key, body]));
  for (const part of nodes) {
    const where = `${name}: ${part.kind} ${part.id}`;
    if (sideOutput(part.node)) {
      const edge = part.sheet ?? part;
      const outputs = part.plugs.filter(q => q.outlet?.kind === 'out');
      assert.deepEqual(outputs.map(q => q.side), ['right'], where);
      const [{ at, pill, text, boxed }] = outputs;
      assert.ok(!text && !boxed, `${where}: the outside plug must have no type tag`);
      assert.ok(pill && Math.abs(pill.x - (edge.x + edge.w)) < 1e-6, `${where}: plug must touch the right edge`);
      assert.ok(at.x > pill.x && at.y > edge.y && at.y < edge.y + edge.h, `${where}: wire must leave on the right`);
      assert.doesNotMatch(plugs.get(`${part.id}|out`)!, /<text\b|signature-type-socket/, where);
      if (part.shape === 'zone') assert.match(plugs.get(`${part.id}|result`)!, /<text\b/, where);
    }
    if (part.node.kind === 'build') {
      assert.deepEqual(part.plugs.filter(q => q.socket?.kind === 'fn').map(q => q.side), ['left'], where);
      assert.doesNotMatch(plugs.get(`${part.id}|fn`)!, /<text\b|signature-type-socket/, where);
    }
  }
  return nodes;
}

// Author Solution and Hint use block blueprints when a job offers no new λ
// zones, so they don't demonstrate a tool the player can't use.
test('block blueprint references still solve their jobs, including multi-input blocks', () => {
  let multiple = 0;
  for (const shift of campaignShifts()) {
    const game = deferredGame([shift]);
    shift.chapter.levels.forEach(({ id, allows }, i) => {
      if (!allows.blueprint || allows.lambda) return;
      game.open(0, i, true);
      const ref = game.referenceBoard(game.machine);
      game.load(ref);
      assert.ok(game.solved, `${shift.chapter.id}/${id}`);
      checkSidePorts(game.scene.full!, game.result.core, `${shift.chapter.id}/${id}`);
      multiple += ref.nodes.filter(n => n.kind === 'const' && (n.blueprint?.abstract.length ?? 0) > 1).length;
    });
  }
  assert.ok(multiple > 0);
});

test('blueprints and Π zones have one bare output on the right, and Build has a bare function input on the left', () => {
  const seen = new Set<string>();
  for (const shift of campaignShifts()) {
    const { chapter } = shift;
    const check = (name: string, i: number, machine: Machine, result?: ReturnType<Shift['check']>) => {
      // A Π in the statement needs the same check even when the palette offers neither tool.
      if (!machine.nodes.some(hasSidePort)) return;
      const { core, machines } = result ?? shift.check(i, machine);
      const { analysis } = machines.at(-1)!;
      const parts = readParts(machine, analysis, core, [], assignLayers(machine, analysis), chapter.layers === false);
      const ctx = context(parts, blankPresentation(), machine.wires);
      arrange(ctx, rootOf(machine)!.id);
      const scene = buildScene(ctx, []); // Routing does not place the side ports.
      for (const part of checkSidePorts(scene, core, `${chapter.id}/${name}`)) seen.add(part.kind);
    };
    chapter.levels.forEach(({ id }, i) => {
      check(`${id} start`, i, startMachine(shift, i));
      check(`${id} solution`, i, shift.machine(i, { solution: true }));
    });
    for (const scene of chapter.scenes ?? []) for (const beat of allBeats(scene)) {
      if (!beat.board) continue;
      const i = shift.anchor(scene.before), { machine, result } = shift.sceneBoard(i, beat.board);
      check(`${scene.id}/${beat.id}`, i, machine, result);
    }
  }
  for (const kind of ['lambda', 'pi', 'build']) assert.ok(seen.has(kind), kind);
});

// All the missing parts must fit together, with room to drop each a grid
// step off center. Keep the actual opening's walls, dividers and blocks in
// place; use the solution for the size of each missing part, contents included.
function checkSolutionRoom(game: ReturnType<typeof deferredGame>) {
  const name = `${game.shift.chapter.id}/${game.job.id}`, start = game.presentation;
  const ref = game.referenceBoard(game.machine, true), supplied = starterParts(game.machine, ref);
  assert.ok(supplied, `${name}: start does not match the solution`);
  game.load(ref);
  const { parts, p: solved } = game.scene.ctx;
  const p = blankPresentation(), ctx = { ...game.scene.ctx, p };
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

nightlyTest('every fresh level has room for its reference solution on each layer', () => {
  const game = deferredGame(campaignShifts());
  for (const [c, shift] of game.outline.entries()) for (const i of shift.levels.keys()) {
    game.open(c, i, true);
    checkSolutionRoom(game);
  }
});

// A blueprint feeding Builds stands to their left, where their function plugs
// are, clear of the pipes from the inputs.
test('level function zones have room for the solution and blueprints stand left of their Builds', () => {
  let builds = 0;
  for (const shift of campaignShifts()) {
    const game = deferredGame([shift]);
    shift.chapter.levels.forEach((level, i) => {
      const start = shift.machine(i);
      if (!start.nodes.some((n) => n.kind === 'lambda')) return;
      game.open(0, i, true);
      const { scene, machine } = game;
      for (const { from, to } of machine.wires) {
        if (to.port.kind !== 'fn') continue;
        const bp = scene.byId.get(from.node)!, build = scene.byId.get(to.node)!;
        const holder = (id: string) => { const n = machine.nodes.find((n) => n.id === id)!; return 'zone' in n ? n.zone : undefined; };
        if (bp.kind !== 'lambda' || !bp.blueprint || holder(from.node) !== holder(to.node)) continue;
        builds++;
        assert.ok(bp.x + bp.w < build.x, `${level.id}: blueprint left of its Build`);
      }
      if (!runSlow) checkSolutionRoom(game);
    });
  }
  assert.ok(builds);
});
