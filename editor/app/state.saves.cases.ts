import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapter as load } from '../../campaign/read.mjs';
import { renameJob, renameScene } from './author/model.ts';
import { addWire } from '../edit.ts';
import type { Wire } from '../graph.ts';
import { nextJobHint } from '../job-hint.ts';
import type { Rect } from './board.ts';
import { elaborateWorkspace } from '../workspace.ts';
import { deferredGame, shiftFixtures } from './game-fixture.ts';
import { Game, loadShifts } from './state.ts';

const implication = shiftFixtures('implication.json');
const naturals = shiftFixtures('naturals.json');
const inductive = shiftFixtures('inductive.json');

function memory() {
  const data = new Map<string, string>();
  return { data, getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); }, removeItem: (key: string) => { data.delete(key); } };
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

test('positional saves migrate by the frozen order, including boards not yet opened', () => {
  const [a, b] = firstJobs();
  const store = memory();
  const [shift] = loadShifts([a]);
  const board = shift.machine(1, { solution: true });
  const first = shift.machine(0, { solution: true });
  const old = 'proving-with-pipes-next:main:';
  const v2 = 'proving-with-pipes-next:v2:["main"]:';
  store.setItem(`${old}progress`, JSON.stringify({ current: [0, 1], solved: { '0:0': true, '0:2': true, '1:0': 'true', '99:0': true } }));
  store.setItem(`${old}m:0:1`, JSON.stringify(board));
  store.setItem(`${old}m:0:0`, JSON.stringify(first));

  const reordered = loadShifts([b, { ...a, levels: [...a.levels].reverse() }]);
  const resumed = deferredGame(reordered, store);
  assert.equal(store.getItem(`${v2}m:["Implication","first_delivery"]`), JSON.stringify(first), 'unopened boards move at startup');
  assert.deepEqual([...store.data.keys()].filter(k => k.startsWith(old)), [], 'the positional keys are gone');
  resumed.resume();
  assert.deepEqual([resumed.c, resumed.i, resumed.job.id, resumed.solved], [1, 0, 'deliver', true]);
  assert.equal(resumed.isSolved(1, 1), true);
  assert.equal(resumed.isSolved(0, 0), false);
  resumed.open(1, 1);
  assert.equal(resumed.solved, true);
  const migrated = deferredGame(reordered, store).resume();
  assert.deepEqual([migrated.job.id, migrated.solved, migrated.isSolved(1, 0)], ['first_delivery', true, true]);
  migrated.open(1, 0);
  assert.equal(migrated.solved, true);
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

test('a failed save warns once and keeps the positional records it could not copy', () => {
  const [a] = firstJobs();
  const shifts = loadShifts([a]);
  const store = full();
  const old = 'proving-with-pipes-next:main:';
  const first = shifts[0].machine(0, { solution: true });
  store.data.set(`${old}progress`, JSON.stringify({ current: [0, 0], solved: { '0:0': true } }));
  store.data.set(`${old}m:0:0`, JSON.stringify(first));
  store.fill();
  let warned = 0;
  const game = new Game(shifts, store);
  game.onSaveFailed(() => warned++);
  assert.equal(warned, 1, 'a failure at startup still warns');
  assert.ok(store.data.has(`${old}progress`) && store.data.has(`${old}m:0:0`));
  game.resume();
  assert.deepEqual([game.job.id, game.solved], ['first_delivery', true], 'the old records still load');
  game.open(0, 1);
  assert.equal(warned, 1);

  const fresh = full();
  fresh.fill();
  let later = 0;
  const g = new Game(shifts, fresh);
  g.onSaveFailed(() => later++);
  assert.equal(later, 0);
  g.resume();
  g.open(0, 1);
  assert.equal(later, 1);
  assert.equal(new Game(shifts, null).resume().job.id, 'first_delivery', 'no storage is not a failure');
});

test('keys no version reads are deleted at startup; the old editor\'s stay', () => {
  const store = memory();
  const kept = ['proving-with-pipes-next:scheme', 'proving-with-pipes-next-privacy-notice-v3', 'proving-with-pipes-campaign', 'proving-with-pipes-workspace', 'proving-with-pipes-theme'];
  for (const k of [...kept, 'proving-with-pipes-next:deck-mode', 'proving-with-pipes-next-privacy-notice-v1', 'proving-with-pipes-next-privacy-notice-v2']) store.setItem(k, '"x"');
  store.setItem('proving-with-pipes-next:main:progress', '{}');
  store.setItem('proving-with-pipes-next:v2:["main"]:progress', '{"solved":[]}');
  new Game(loadShifts(firstJobs()), store);
  assert.deepEqual([...store.data.keys()].sort(), [...kept, 'proving-with-pipes-next:v2:["main"]:progress'].sort());
});

test('the old editor\'s solved jobs count as solved on first load, on fresh boards', () => {
  const shifts = loadShifts(firstJobs());
  const store = memory();
  store.setItem('proving-with-pipes-workspace', '{"floors":[]}');
  store.setItem('proving-with-pipes-campaign', JSON.stringify({ solved: { 'Implication/deliver': true, 'Implication/keep': 'yes', bad: true }, floors: {} }));
  const game = new Game(shifts, store).resume();
  const [c, i] = [0, shifts[0].index.get('deliver')!];
  assert.equal(game.isSolved(c, i), true);
  assert.equal(game.isSolved(0, shifts[0].index.get('keep') ?? 0), false);
  game.open(c, i, true);
  assert.equal(game.solved, false, 'the board starts fresh');
  const rail = (game: Game) => game.scene.nodes[0].plugs.filter(q => q.layer === 0 && q.outlet).map(q => q.at.x);
  const [left, right] = rail(game);
  const floor = game.scene.nodes[0].floor!;
  assert.ok(right - left > floor.w / 4, 'inputs use the width of the rail');
  // Once the editor has saved progress, the old record no longer applies.
  store.setItem('proving-with-pipes-campaign', JSON.stringify({ solved: { 'Implication/first_delivery': true } }));
  const again = new Game(shifts, store).resume();
  assert.equal(again.isSolved(c, i), true);
  assert.equal(again.isSolved(0, 0), false);
  assert.deepEqual(rail(again), [left, right], 'the saved rail retains its placement');
});

test('broken progress and wrong or incomplete boards do not block opening jobs', () => {
  const wiring = load('cub-fp-2026/wiring.json');
  const shifts = loadShifts([wiring]);
  const store = memory();
  const old = 'proving-with-pipes-next:cub-fp-2026:';
  const v2 = 'proving-with-pipes-next:v2:["cub-fp-2026"]:';
  const boardKey = (level: string) => `${v2}m:["workshop_wiring","${level}"]`;
  const first = shifts[0].machine(0, { solution: true });
  store.setItem(`${old}progress`, JSON.stringify({ solved: { '0:1': true }, current: [0] }));
  store.setItem(`${old}m:0:0`, JSON.stringify(first));
  const game = deferredGame(shifts, store, 'cub-fp-2026').resume();
  assert.deepEqual([game.job.id, game.solved, game.isSolved(0, 1)], ['deliver', true, true]);

  store.setItem(`${v2}progress`, '{"current":');
  store.setItem(boardKey('build'), JSON.stringify(first));
  store.setItem(boardKey('chain'), JSON.stringify({ name: 'chain', nodes: [{ kind: 'machine', id: 'n1' }], wires: [] }));
  const reopened = deferredGame(shifts, store, 'cub-fp-2026').resume();
  assert.equal(reopened.solved, true, 'a migrated board survives truncated progress');
  reopened.open(0, 1);
  assert.deepEqual([reopened.machine.name, reopened.solved], ['build', false]);
  reopened.open(0, 2);
  assert.deepEqual([reopened.machine.name, reopened.solved], ['chain', false]);
  assert.equal(store.getItem(boardKey('build')), JSON.stringify(first), 'opening a fallback leaves the unreadable save untouched');
});

test('boards saved by the earlier board keep their machine and layers and are arranged afresh', () => {
  const shifts = naturals;
  const game = deferredGame(shifts).resume();
  const zone = game.machine.nodes[0].id;
  game.place({ kind: 'const', name: 'Nat.zero' }, zone);
  const source = game.machine.nodes.at(-1)!.id;
  game.place({ kind: 'const', name: 'Nat.succ' }, zone);
  const sink = game.machine.nodes.at(-1)!.id;
  assert.equal(game.wire({ node: source, port: { kind: 'out' } }, { node: sink, port: { kind: 'arg', index: 0 } }), undefined);
  const joint = game.machine.wires.at(-1)!;
  const flat = { ...game.machine, pins: { [source]: { x: 10, y: 20 } },
    wires: game.machine.wires.map(w => w === joint ? { ...w, docked: true } : w) };
  const v2 = 'proving-with-pipes-next:v2:["main"]:m:["Naturals","two"]';
  const anchored = { machine: game.machine, presentation: { anchors: {}, sizes: {}, pins: {}, docks: { [joint.id]: true }, decks: game.presentation.layers }, layoutVersion: 1 };
  for (const [key, saved] of [['proving-with-pipes-next:main:m:3:0', flat], [v2, flat], [v2, anchored]] as const) {
    const store = memory();
    store.setItem(key, JSON.stringify(saved));
    const resumed = deferredGame(shifts, store).resume();
    assert.deepEqual(resumed.machine, game.machine);
    assert.ok(resumed.presentation.boxes[source] && resumed.presentation.boxes[sink]);
    assert.deepEqual(Object.keys(resumed.presentation).sort(), ['boxes', 'floors', 'islands', 'layers', 'moved']);
  }
});

test("a saved board takes its job's noInfer from the job, not from the board", () => {
  const shifts = shiftFixtures('predicate.json');
  const shift = shifts[0];
  const i = shift.index.get('witness')!;
  const machine = shift.machine(i, { solution: true });
  const intro = machine.nodes.find(n => n.kind === 'const' && n.name === 'Exists.intro')!;
  const toWitness = (w: Wire) => w.to.node === intro.id && w.to.port.kind === 'arg' && w.to.port.index === 2;
  assert.ok(machine.wires.some(toWitness));
  const unwired = { ...machine, wires: machine.wires.filter(w => !toWitness(w)) };
  const loose = elaborateWorkspace({ ...shift.workspace(i, unwired), noInfer: {} }, { resultOnly: true });
  assert.equal(shift.solved(i, loose), true, 'without the rule the checker fills the input in');
  const key = 'proving-with-pipes-next:v2:["main"]:m:["Predicate","witness"]';
  for (const stored of [unwired, { ...unwired, noInfer: [] }, { ...unwired, noInfer: 'stale' }]) {
    const store = memory();
    store.setItem(key, JSON.stringify(stored));
    const game = deferredGame(shifts, store);
    game.open(0, i);
    assert.deepEqual(game.machine, unwired, 'the board loads without a noInfer field');
    assert.equal(game.solved, false, 'the witness still needs a wire');
  }
  const game = deferredGame(shifts);
  game.open(0, i);
  game.load(machine);
  assert.equal(game.solved, true);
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

test('a rewire is not judged against the expectations of the wire it replaces', () => {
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
  // The wired left socket expects p, partly through its own wire from hp.
  assert.ok(game.machine.wires.some(w => w.to.node === intro.id && w.to.port.kind === 'arg' && w.to.port.index === 2));
  assert.equal(game.wireFits(hq, left), true);
  assert.equal(game.wire(hq, left), undefined);
  // An open socket is still judged by its type: the statement asks for a proof of p.
  game.load({ ...solution, wires: solution.wires.filter(w => !(w.to.node === intro.id && w.to.port.kind === 'arg' && w.to.port.index === 2)) });
  assert.equal(game.wireFits(hq, left), false);
});

test('an old empty Match reopens with compact arms without moving the Match', () => {
  const shifts = shiftFixtures('propositional.json');
  const store = memory();
  const game = deferredGame(shifts, store);
  const i = shifts[0].index.get('or_swap')!;
  game.open(0, i, true);
  const match = game.machine.nodes.find(n => n.kind === 'match')!;
  const root = game.machine.nodes.find(n => n.kind === 'machine')!;
  const h = root.ports.find(p => p.name === 'h')!;
  assert.equal(game.wire({ node: root.id, port: { kind: 'port', port: h.id } }, { node: match.id, port: { kind: 'scrutinee' } }), undefined);
  const key = 'proving-with-pipes-next:v2:["main"]:m:["Propositional","or_swap"]';
  const saved = JSON.parse(store.getItem(key)!);
  saved.layoutVersion = 4;
  const box = saved.presentation.boxes[match.id];
  box.h += 20;
  for (const n of game.machine.nodes) if (n.kind === 'arm' && n.match === match.id) {
    saved.presentation.boxes[n.id].h += 20;
    saved.presentation.floors[n.id].h += 20;
  }
  store.setItem(key, JSON.stringify(saved));
  const reopened = deferredGame(shifts, store).resume();
  assert.deepEqual(reopened.presentation.boxes[match.id], { ...box, h: box.h - 20 });
  assert.deepEqual(reopened.machine, game.machine);
  assert.equal(reopened.scene.byId.get(match.id)!.plugs.find(q => q.key === 'out')!.text, '?');
});

test('saved blocks of the earlier size reopen slim about their centres', () => {
  const store = memory();
  const game = deferredGame(implication, store);
  game.open(0, implication[0].index.get('modus_ponens')!, true);
  game.load(implication[0].machine(implication[0].index.get('modus_ponens')!, { solution: true }));
  const build = game.machine.nodes.find(n => n.kind === 'build')!;
  const key = [...store.data.keys()].find(k => k.endsWith('"modus_ponens"]'))!;
  const saved = JSON.parse(store.getItem(key)!);
  saved.layoutVersion = 5;
  const old = { x: 200, y: 200, w: 128, h: 40 };
  saved.presentation.boxes[build.id] = old;
  store.setItem(key, JSON.stringify(saved));
  const box = deferredGame(implication, store).resume().presentation.boxes[build.id];
  assert.equal(box.h, 28);
  assert.equal(box.y + box.h / 2, old.y + old.h / 2);
  assert.equal(box.x + box.w / 2, old.x + old.w / 2);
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
  const id = game.applyHint(step)!;
  const after = game.scene.full!.byId;
  assert.deepEqual(rect(after.get(before.id)!), rect(before));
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

test('renaming a solved job keeps it solved, with its boards and seen scene', () => {
  const source = load('propositional.json');
  const chapter = {
    ...source, levels: source.levels.filter((job) => ['match_and', 'and_comm_iff'].includes(job.id)),
    scenes: source.scenes!.filter((scene) => scene.id === 'unpacking'),
  };
  const store = memory();
  const [before] = loadShifts([chapter]);
  const prefix = 'proving-with-pipes-next:v2:["main"]:';
  for (const i of [0, 1]) store.setItem(`${prefix}m:["Propositional","${chapter.levels[i].id}"]`, JSON.stringify(before.machine(i, { solution: true })));
  store.setItem(`${prefix}progress`, JSON.stringify({ current: ['Propositional', 'match_and'], solved: [['Propositional', 'match_and']] }));
  deferredGame([before], store).markScene('Propositional', 'unpacking');

  const renamed = structuredClone(chapter);
  assert.equal(renameJob(renamed, 'match_and', 'unpack_pair'), null);
  assert.equal(renameScene(renamed, 'unpacking', 'unpack'), null);
  const game = deferredGame(loadShifts([renamed]), store);
  assert.equal(game.isSolved(0, 0), true);
  assert.deepEqual(game.saved, [0, 0]);
  assert.equal(game.sawScene('Propositional', 'unpack'), true);
  game.open(0, 1);
  const names = game.machine.nodes.flatMap((n) => n.kind === 'const' ? [n.name] : []);
  assert.ok(names.includes('unpack_pair') && !names.includes('match_and'), names.join());
  assert.deepEqual(game.problems, []);
});
