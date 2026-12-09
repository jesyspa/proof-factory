import assert from 'node:assert/strict';
import test from 'node:test';
import { nightlyTest } from '../../../test-support/nightly.ts';
import { readManifest } from '../../../campaign/read.mjs';
import { campaignFixture, deferredGame, layered, shiftFixtures } from '../game-fixture.ts';
import { K, tagBox } from './geometry.ts';
import { hops, renderScene, valueRoom, portValueTags, valueTag } from './render.ts';
import { dotCentre, plugOf } from './scene.ts';
import { checkCampaignTags, checkJobTags } from './tags.check.ts';
import { PALETTES } from './theme.ts';

const close = (a: number, b: number) => Math.abs(a - b) < 1e-6;

const game = deferredGame(layered(campaignFixture()));
function open(id: string) {
  const c = game.outline.findIndex(ch => ch.levels.some(level => level.id === id));
  const i = game.outline[c].levels.findIndex(level => level.id === id);
  game.open(c, i, true);
  return i;
}
const draw = () => renderScene(game.scene, 1, { P: PALETTES.dark, selected: null });

nightlyTest('map_map shortens long types in its port tags', () => checkJobTags('map_map', game));
test('a blueprint block has its port tags flush on its edges', () => checkJobTags('pred_succ', game));

nightlyTest('fresh and solved campaign boards attach type labels to their walls', () => {
  checkCampaignTags(deferredGame(campaignFixture()));
  const dir = 'cub-fp-2026/';
  checkCampaignTags(deferredGame(shiftFixtures(...readManifest(dir).chapters.map(file => dir + file))));
});

test('a Match draws its value going into every arm and their results coming out', () => {
  const i = open('cases');
  game.load(game.shift.machine(i, { solution: true }));
  const flow = draw().match(/class="match-flow".*?<path d="([^"]*)".*?<path d="([^"]*)"/)!;
  const match = game.scene.full!.nodes.find(v => v.kind === 'match')!;
  // A head into each arm's input and one out of the Match; both results join below.
  assert.equal(flow[2].split('M').length - 1, 3);
  for (const arm of game.scene.full!.nodes.filter(v => v.holder === match.id)) {
    for (const q of arm.plugs.filter(q => q.outlet?.kind === 'port' || q.socket?.kind === 'result')) {
      assert.ok(flow[1].includes(`M${+q.at.x.toFixed(1)} `), `${arm.title} ${q.key} has no branch`);
    }
  }
});

test('a wire hops over another outlet\'s wire, and not over its own fork', () => {
  const wire = (id: string, node: string, ...path: [number, number][]) =>
    ({ wire: { id, from: { node, port: { kind: 'out' } } }, path: path.map(([x, y]) => ({ x, y })) }) as unknown as Parameters<typeof hops>[0][number];
  const level = wire('level', 'a', [100, 50], [0, 50]);
  const crossing = wire('crossing', 'b', [60, 0], [60, 100]);
  const fork = wire('fork', 'a', [30, 0], [30, 100]);
  assert.deepEqual(hops([level, crossing, fork]).get('level'), [[{ x: 60 }]]);
  // Just under the dot that wire leaves, the hop goes below.
  assert.deepEqual(hops([level, wire('under', 'b', [60, 40], [60, 100])]).get('level'), [[{ x: 60, under: true }]]);
});

test('a value tag stands clear of ports and blocks', () => {
  const i = open('cases');
  game.load(game.shift.machine(i, { solution: true }));
  game.refineRoutes();
  const scene = game.scene, room = valueRoom(scene);
  for (const w of scene.wires) valueTag({ ...w, info: { ...w.info, carries: 'data' } }, scene, '8', PALETTES.dark, room);
  assert.ok(room.tags.length);
  for (const tag of room.tags) for (const r of room.taken.filter(r => r.w > 0 && r.h > 0)) {
    assert.ok(tag.x >= r.x + r.w || r.x >= tag.x + tag.w || tag.y >= r.y + r.h || r.y >= tag.y + tag.h);
  }
});

test('an unwired input\'s value keeps off another input\'s wire', () => {
  const plug = { key: 'x', outlet: { kind: 'port' }, at: { x: 100, y: 20 }, pill: { x: 70, y: 0, w: 60, h: 18 } };
  const scene = { range: { lower: 0, upper: 0 }, nodes: [{ id: 'n', plugs: [{ ...plug, layer: 0 }] }] } as unknown as Parameters<typeof portValueTags>[0];
  const run = { source: 'other', box: { x: 0, y: 26, w: 200, h: 4 } };
  const room: ReturnType<typeof valueRoom> = { taken: [], runs: [run], tags: [], marks: [] };
  portValueTags(scene, new Map([['n|x', '5']]), PALETTES.dark, room);
  const [tag] = room.tags;
  assert.ok(tag && (tag.y + tag.h <= run.box.y || tag.y >= run.box.y + run.box.h), JSON.stringify(tag));
});

nightlyTest('outside wires reach their Match arms down the gutters without crossing', () => {
  const i = open('cases');
  game.load(game.shift.machine(i, { solution: true }));
  game.refineRoutes();
  const scene = game.scene.full!;
  const segments = scene.wires.filter(w => w.info.carries !== 'type')
    .flatMap(w => w.path.slice(1).map((b, i) => ({ id: w.wire.id, a: w.path[i], b })));
  const strictly = (v: number, a: number, b: number) => v > Math.min(a, b) && v < Math.max(a, b);
  for (const v of segments) for (const h of segments) {
    if (v.id === h.id || v.a.x !== v.b.x || h.a.y !== h.b.y) continue;
    assert.ok(!(strictly(v.a.x, h.a.x, h.b.x) && strictly(h.a.y, v.a.y, v.b.y)), `${v.id} crosses ${h.id}`);
  }
  const match = scene.nodes.find(v => v.kind === 'match')!;
  for (const arm of scene.nodes.filter(v => v.kind === 'arm')) {
    const input = arm.plugs.find(q => q.outlet?.kind === 'port')!.pill!;
    assert.ok(arm.chip!.x + arm.chip!.w <= input.x && arm.chip!.y === input.y);
  }
});

nightlyTest('captured Match-arm inputs keep off the header, and type wires enter their box', () => {
  const i = open('tree_map');
  game.load(game.shift.machine(i, { solution: true }));
  game.refineRoutes();
  const scene = game.scene.full!;
  const match = scene.nodes.find(v => v.shape === 'match')!;
  const captured = scene.wires.filter(w => w.wire.from.node === scene.nodes[0].id && scene.byId.get(w.wire.to.node)?.kind === 'self');
  assert.equal(captured.length, 6);
  for (const w of captured) {
    const inHeader = w.path.slice(1).some((b, i) => {
      const a = w.path[i];
      return Math.max(a.x, b.x) > match.x && Math.min(a.x, b.x) < match.x + match.w &&
        Math.max(a.y, b.y) > match.y && Math.min(a.y, b.y) < match.y + K.TITLE * match.unit;
    });
    assert.ok(!inHeader, w.wire.id);
    if (w.info.carries !== 'type') continue;
    const self = scene.byId.get(w.wire.to.node)!;
    const inlet = self.plugs.find(q => q.socket && q.at === w.to)!;
    const box = tagBox(inlet.pill!, inlet.unit);
    assert.ok(close(w.to.x, box.x + box.w / 2) && close(w.to.y, box.y));
    assert.equal(w.path.at(-2)?.x, w.to.x);
  }
});

test('given sort annotations fold into type ports without altering the machine', () => {
  open('machine_socket');
  const given = game.machine.nodes.filter(n => n.kind === 'sort');
  const wires = game.machine.wires.filter(w => given.some(n => n.id === w.from.node));
  assert.equal(wires.length, 3);
  const scene = game.scene.full ?? game.scene;
  for (const w of wires) {
    assert.equal(w.to.port.kind, 'type');
    const part = scene.nodes[0];
    const port = w.to.port.port;
    assert.equal(plugOf(part, 'outlet', `port:${port}`)?.sort, 0);
    assert.equal(plugOf(part, 'outlet', `port:${port}`)?.tag?.typeSocket, false);
    assert.equal(plugOf(part, 'socket', `type:${port}`), undefined);
    assert.ok(!scene.byId.has(w.from.node));
    assert.ok(!scene.wires.some(v => v.wire.id === w.id));
  }
  assert.doesNotMatch(draw(), /data-sort-badge/);

  const editable = structuredClone(game.machine);
  editable.wires.find(w => w.id === wires[0].id)!.locked = false;
  game.load(editable);
  game.refineRoutes();
  const visible = game.scene.full ?? game.scene;
  assert.ok(visible.byId.has(wires[0].from.node));
  assert.ok(visible.wires.some(v => v.wire.id === wires[0].id));
  assert.doesNotMatch(draw(), /data-sort-badge/);
});

nightlyTest('a function socket faces the wire that would otherwise cross another', () => {
  const sides = (job: string) => {
    const i = open(job);
    game.load(game.shift.machine(i, { solution: true }));
    return game.scene.full!.nodes.filter(v => v.kind === 'build')
      .map(v => v.plugs.find(q => q.socket?.kind === 'fn')!.side).sort();
  };
  assert.deepEqual(sides('cases'), ['left', 'right']);
  assert.deepEqual(sides('double_negation'), ['right']);
});

nightlyTest('a function from above a Match enters on the side of its arm', () => {
  const draft = deferredGame(shiftFixtures(...readManifest().chapters));
  const sides = (c: number, i: number) => {
    draft.open(c, i, true);
    draft.load(draft.shift.machine(i, { solution: true }));
    return [draft.outline[c].levels[i].id, draft.scene.full!.nodes.filter(v => v.kind === 'build').toSorted((u, v) => u.x - v.x)
      .map(v => v.plugs.find(q => q.socket?.kind === 'fn')!.side)];
  };
  const c = draft.outline.findIndex(ch => ch.levels.some(level => level.id === 'split'));
  for (const [chapter, i] of [[c, draft.outline[c].levels.findIndex(level => level.id === 'split')], [2, 21], [3, 7]]) {
    const [id, found] = sides(chapter, i);
    assert.deepEqual(found, ['left', 'right'], `${id}`);
  }
});

