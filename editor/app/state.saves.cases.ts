import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapter as load } from '../../campaign/read.mjs';
import { nextJobHint } from '../job-hint.ts';
import type { Rect } from './board.ts';
import { deferredGame, shiftFixtures } from './game-fixture.ts';
import { Game, loadShifts } from './state.ts';

const implication = shiftFixtures('implication.json');
const naturals = shiftFixtures('naturals.json');
const inductive = shiftFixtures('inductive.json');

function memory() {
  const data = new Map<string, string>();
  return { data, getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
}

const firstJobs = () => ['implication.json', 'propositional.json'].map(f => {
  const chapter = load(f);
  return { ...chapter, levels: chapter.levels.slice(0, 2) };
});

test('a returning player is known from saved progress alone, before the manifest loads', () => {
  const store = memory();
  const unloaded = { get outline(): never { throw new Error('manifest not loaded'); }, shift: () => undefined };
  assert.equal(new Game(unloaded, store).returning, false);
  new Game(loadShifts(firstJobs()), store).open(0, 1);
  assert.equal(new Game(unloaded, store).returning, true);
  assert.equal(new Game(unloaded, store, 'other').returning, false);
});

function full() {
  const store = memory();
  let room = true;
  return Object.assign(store, {
    fill() { room = false; },
    setItem: (key: string, value: string) => {
      if (!room) throw new DOMException('quota', 'QuotaExceededError');
      store.data.set(key, value);
    },
  });
}

test('a failed save warns once', () => {
  const shifts = loadShifts(firstJobs());
  const store = full();
  store.fill();
  let warned = 0;
  const game = new Game(shifts, store);
  game.onSaveFailed(() => warned++);
  assert.equal(warned, 0);
  game.resume();
  game.open(0, 1);
  assert.equal(warned, 1);
  assert.equal(new Game(shifts, null).resume().job.id, 'first_delivery', 'no storage is not a failure');
});

test('a reopened board keeps the placement of its input rail', () => {
  const shifts = loadShifts(firstJobs());
  const store = memory();
  const game = new Game(shifts, store).resume();
  game.open(0, shifts[0].index.get('deliver')!, true);
  const rail = (game: Game) => game.scene.nodes[0].plugs.filter(q => q.layer === 0 && q.outlet).map(q => q.at.x);
  const [left, right] = rail(game);
  const floor = game.scene.nodes[0].floor!;
  assert.ok(right - left > floor.w / 4, 'inputs use the width of the rail');
  assert.deepEqual(rail(new Game(shifts, store).resume()), [left, right]);
});

test('broken progress and wrong or incomplete boards do not block opening jobs', () => {
  const wiring = load('cub-fp-2026/wiring.json');
  const shifts = loadShifts([wiring]);
  const store = memory();
  const v2 = 'proving-with-pipes-next:v2:["cub-fp-2026"]:';
  const boardKey = (level: string) => `${v2}m:["workshop_wiring","${level}"]`;
  const saved = (machine: object) => JSON.stringify({ machine, presentation: {}, layoutVersion: 6 });
  const first = saved(shifts[0].machine(0, { solution: true }));

  store.setItem(`${v2}progress`, '{"current":');
  store.setItem(boardKey('deliver'), first);
  store.setItem(boardKey('build'), first);
  store.setItem(boardKey('chain'), saved({ name: 'chain', nodes: [{ kind: 'machine', id: 'n1' }], wires: [] }));
  const reopened = deferredGame(shifts, store, 'cub-fp-2026').resume();
  assert.equal(reopened.solved, true, 'a saved board survives truncated progress');
  reopened.open(0, 1);
  assert.deepEqual([reopened.machine.name, reopened.solved], ['build', false]);
  reopened.open(0, 2);
  assert.deepEqual([reopened.machine.name, reopened.solved], ['chain', false]);
  assert.equal(store.getItem(boardKey('build')), first, 'opening a fallback leaves the unreadable save untouched');
});

test('statement blocks cannot be moved or resized', () => {
  const game = deferredGame(naturals);
  game.open(0, naturals[0].index.get('pred_succ')!, true);
  game.setRange({ lower: 0, upper: 3 });
  const root = game.machine.nodes[0].id;
  const fixed = game.scene.nodes.find(n => n.locked && n.holder === root && n.layer > 0);
  assert.ok(fixed, 'the job shows a statement block above the floor');
  assert.equal(game.canMove(fixed.id), false);
  assert.equal(game.canResize(fixed.id), false);
  assert.equal(game.canResize(root), true, 'the board itself still resizes');
  const before = structuredClone(game.presentation);
  const box = game.scene.byId.get(fixed.id)!;
  assert.equal(game.drop(fixed.id, root, { x: box.x + 40, y: box.y + 40 }, 0), 'The statement is fixed');
  game.resize(fixed.id, { w: box.w + 100, h: box.h + 100 });
  assert.deepEqual(game.presentation, before);

  game.place({ kind: 'const', name: 'Or.inl' }, root);
  const free = game.machine.nodes.at(-1)!.id;
  assert.equal(game.canMove(free), true);
  const at = game.scene.byId.get(free)!;
  assert.equal(game.drop(free, root, { x: at.x + 40, y: at.y }, 0), undefined);
});

test('an occupied socket is judged without the wire it would replace', () => {
  const shifts = shiftFixtures('propositional.json');
  const game = deferredGame(shifts);
  const i = shifts[0].index.get('both')!;
  game.open(0, i, true);
  const solution = game.shift.machine(i, { solution: true });
  game.load(solution);
  const root = game.machine.nodes.find(n => n.kind === 'machine')!;
  const intro = game.machine.nodes.find(n => n.kind === 'const' && n.name === 'And.intro')!;
  const hq = { node: root.id, port: { kind: 'port', port: root.ports.find(p => p.name === 'hq')!.id } } as const;
  const left = { node: intro.id, port: { kind: 'arg', index: 2 } } as const;
  const feedsLeft = (w: { to: { node: string; port: { kind: string; index?: number } } }) => w.to.node === intro.id && w.to.port.index === 2;
  // The statement asks the left socket for a proof of p, so hq doesn't fit; a wrong wire is still accepted.
  assert.ok(game.machine.wires.some(feedsLeft));
  assert.equal(game.wireFits(hq, left), false);
  // With the block's output unused, only the replaced wire made the socket ask for p.
  game.load({ ...solution, wires: solution.wires.filter(w => w.from.node !== intro.id) });
  assert.equal(game.wireFits(hq, left), true);
  assert.equal(game.wire(hq, left), undefined);
});

const rect = ({ x, y, w, h }: Rect): Rect => ({ x, y, w, h });
const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const treeMapGame = deferredGame(inductive);
function treeMap() {
  treeMapGame.open(0, inductive[0].index.get('tree_map')!, true);
  return treeMapGame;
}

test('placing and dropping on an occupied Match arm show the real landing without growing the Match', () => {
  const game = treeMap();
  const parts = () => game.scene.full!.byId;
  const self = game.scene.nodes.find(n => n.kind === 'self')!;
  const goal = () => game.scene.nodes[0].plugs.find(q => q.key === 'result')!.at;
  const before = structuredClone(game.presentation.boxes), goalBefore = { ...goal() };
  const at = { x: self.x + 10, y: self.y + 10 };
  const template = { kind: 'const', name: 'Tree.leaf' } as const;
  const options = { layer: self.layer, centred: true };
  const landing = game.landing(template, self.holder!, at, options)!;
  assert.notEqual(landing.w, 100);
  assert.equal(game.place(template, self.holder!, at, options), undefined);
  const id = game.machine.nodes.at(-1)!.id;
  const block = parts().get(id)!;
  assert.deepEqual(rect(block), landing);
  assert.ok(!overlaps(block, self));
  assert.ok(Math.hypot(block.x + block.w / 2 - at.x, block.y + block.h / 2 - at.y) < 130);

  const corner = { x: self.x + 90, y: self.y + 2 };
  const drop = game.dropSpot(id, self.holder!, corner, 0)!;
  assert.notDeepEqual(drop, landing);
  assert.equal(game.drop(id, self.holder!, corner, 0), undefined);
  assert.deepEqual(rect(parts().get(id)!), drop);
  for (const [other, box] of Object.entries(before)) {
    const after = game.presentation.boxes[other];
    for (const axis of ['x', 'y', 'w', 'h'] as const) {
      assert.ok(Math.abs(after[axis] - box[axis]) < 1e-9, `${other}.${axis}: ${box[axis]} → ${after[axis]}`);
    }
    if (parts().get(other)!.holder === self.holder) assert.ok(!overlaps(drop, parts().get(other)!));
  }
  assert.deepEqual(goal(), goalBefore);
});

test('a hinted producer goes above its consumer even when the row must widen', () => {
  const game = treeMap();
  const ref = game.shift.machine(game.i, { solution: true, locked: true });
  const step = nextJobHint(game.machine, ref, game.analysis, { starter: game.start(), zones: game.shift.zones[game.i] });
  assert.ok(step.kind === 'block' && step.feeds);
  const before = game.scene.full!.byId.get(step.feeds.node)!;
  const match = () => { const all = game.scene.full!.byId; return all.get(all.get(all.get(before.id)!.holder!)!.holder!)!; };
  const was = match();
  const id = game.applyHint(step)!;
  const after = game.scene.full!.byId;
  // The Match holding the row widens about its middle, as far as its holder's
  // wall allows, carrying the row along.
  const grown = match().w - was.w, left = was.x - match().x;
  assert.ok(left > 0 && left <= grown / 2 + 1e-9);
  const row = after.get(before.id)!;
  assert.deepEqual(rect(row), { ...rect(before), x: row.x });
  assert.ok(Math.abs(before.x - row.x - left) < 1e-9);
  const producer = after.get(id)!;
  assert.ok(producer.y + producer.h < before.y);
});

test('applying a function previews the Build with the inferred inputs', () => {
  const game = deferredGame(implication);
  game.open(0, implication[0].index.get('modus_ponens')!, true);
  const root = game.scene.nodes[0];
  const from = root.plugs.find(q => q.outlet && game.canApplyFunction({ node: root.id, port: q.outlet }))!;
  const outlet = { node: root.id, port: from.outlet! };
  const at = { x: root.floor!.x + root.floor!.w / 2, y: root.floor!.y + root.floor!.h / 2 };
  const ghost = game.landing({ kind: 'build-from', from: outlet }, root.id, at, { layer: 0 });
  const id = game.applyFunction(outlet, root.id, at, 0)!;
  const block = game.scene.full!.byId.get(id)!;
  assert.ok(block.plugs.some(q => q.socket?.kind === 'arg'));
  assert.deepEqual(rect(block), ghost);
});

test('a saved scene remembers which version it showed, and what it introduced', () => {
  const store = memory();
  const game = new Game(loadShifts(firstJobs()), store);
  assert.equal(game.sceneVariant('s', 'a'), undefined);
  assert.equal(game.sawIntro('match'), false);
  game.markScene('s', 'a', 'full', 'match');
  game.markScene('s', 'b', 'short', 'match');
  game.markScene('s', 'c');
  const again = new Game(loadShifts(firstJobs()), store);
  assert.deepEqual(['a', 'b', 'c', 'd'].map(id => again.sceneVariant('s', id)), ['full', 'short', 'full', undefined]);
  assert.equal(again.sawScene('s', 'b'), true);
  assert.equal(again.sawIntro('match'), true);
  assert.equal(again.sawIntro('other'), false);
});
