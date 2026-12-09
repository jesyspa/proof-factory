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

test('a Match on False shrinks and says it has no cases', () => {
  const i = open('explosion');
  const solution = game.shift.machine(i, { solution: true });
  const nodes = [...game.machine.nodes, ...solution.nodes.filter(n => n.kind === 'match')];
  game.load({ ...game.machine, nodes });
  const placed = game.scene.full!.nodes.find(v => v.kind === 'match')!;
  assert.doesNotMatch(draw(), /no cases/);
  game.load({ ...game.machine, wires: [...game.machine.wires, ...solution.wires.filter(w => w.to.port.kind === 'scrutinee')] });
  const wired = game.scene.full!.byId.get(placed.id)!;
  assert.ok(wired.h < placed.h);
  assert.match(draw(), /no cases/);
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

test('or_swap centers arm inputs on the top walls and labels the unknown Match type', () => {
  const i = open('or_swap');
  const solution = game.shift.machine(i, { solution: true });
  game.load({ ...game.machine,
    nodes: [...game.machine.nodes, ...solution.nodes.filter(n => n.kind === 'match' || n.kind === 'arm')],
    wires: [...game.machine.wires, ...solution.wires.filter(w => w.to.port.kind === 'scrutinee')],
  });
  const scene = game.scene.full!;
  const match = scene.nodes.find(v => v.kind === 'match')!;
  const arm = scene.nodes.find(v => v.kind === 'arm' && v.title === 'left')!;
  const input = arm.plugs.find(q => q.outlet?.kind === 'port')!;
  assert.equal(input.text, 'k : p');
  assert.equal(input.pill!.y, arm.y);
  // Wire points, not outlines, share the column, so that a straight wire joins them.
  const result = arm.plugs.find(q => q.socket?.kind === 'result')!;
  assert.ok(close(input.at.x, arm.x + arm.w / 2));
  assert.ok(close(result.at.x, input.at.x));
  assert.equal(plugOf(match, 'socket', 'motive')?.text, '?');
  assert.equal(plugOf(match, 'outlet', 'out')?.text, '?');
  const root = scene.nodes[0];
  const proof = root.plugs.find(q => q.outlet?.kind === 'port' && q.type === 'p ∨ q')!;
  assert.equal(proof.text, 'p ∨ q');
  const proposition = root.plugs.find(q => q.outlet?.kind === 'port' && q.label === 'p')!;
  assert.equal(proposition.text, 'p : Prop');
});

test('wiring a Match with no value to the job output shows what it must make', () => {
  open('or_swap');
  const root = game.machine.nodes.find(n => n.kind === 'machine')!;
  const match = game.machine.nodes.find(n => n.kind === 'match')!;
  assert.equal(game.wire({ node: match.id, port: { kind: 'out' } }, { node: root.id, port: { kind: 'result' } }), undefined);
  const part = game.scene.full!.nodes.find(v => v.id === match.id)!;
  assert.equal(plugOf(part, 'outlet', 'out')?.text, 'q ∨ p');
  assert.equal(plugOf(part, 'socket', 'motive')?.text, 'q ∨ p');
  assert.equal(plugOf(part, 'socket', 'motive')?.label, 'result type');
  assert.match(draw(), /<title>result type : q ∨ p/);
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
  assert.equal(plugOf(match, 'socket', 'motive')?.text, 'r');
  for (const arm of scene.nodes.filter(v => v.kind === 'arm')) {
    const input = arm.plugs.find(q => q.outlet?.kind === 'port')!.pill!;
    assert.ok(arm.chip!.x + arm.chip!.w <= input.x && arm.chip!.y === input.y);
  }
});

test('a block shows its output type even where its destination shows it too', () => {
  const i = open('match_and');
  game.load(game.shift.machine(i, { solution: true }));
  const block = game.scene.full!.nodes.find(v => v.kind === 'ctor' && v.title === 'both')!;
  assert.equal(plugOf(block, 'outlet', 'out')?.text, 'q ∧ p');
});

test('a Build shows the type of its output', () => {
  open('modus_ponens');
  const build = (game.scene.full ?? game.scene).nodes.find(v => v.kind === 'build')!;
  const output = plugOf(build, 'outlet', 'out')!;
  assert.equal(output.type, 'q');
  assert.equal(output.text, 'q');
  assert.match(draw(), /data-outlet="[^"]*\|out"[^]*?>[^]*?<text[^>]*>q<\/text>/);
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

test('a type port is labelled Type, like a value port, without a badge', () => {
  open('map_map');
  const scene = game.scene.full ?? game.scene;
  assert.equal(scene.nodes[0].plugs.filter(q => q.outlet?.kind === 'port' && q.tag?.typeSocket === false && q.sort === 1).length, 3);
  assert.ok(scene.nodes.some(v => v.kind === 'const' && v.plugs.some(q => q.socket?.kind === 'arg' && q.sort === 1)));
  assert.ok(scene.nodes.some(v => v.plugs.some(q => q.type === 'α' && q.sort === undefined)));
  assert.deepEqual(scene.nodes.flatMap(v => v.plugs.filter(q => q.sort === 1 && !q.badge && q.text && !/^(.+ : )?Type$/.test(q.text)).map(q => q.text)), []);
});

test('an excluded middle block names the proposition it is applied to', () => {
  const shows = (id: string, solved: string, fresh: string) => {
    const i = open(id);
    assert.ok(draw().includes(`>${fresh}<`), `${id} starts as ${fresh}`);
    game.load(game.shift.machine(i, { solution: true }));
    assert.ok(draw().includes(`>${solved}<`), `${id} shows ${solved}`);
  };
  shows('by_contrapositive', 'q holds or not', 'q holds or not');
  shows('forall_em', '(∀ n, P n) holds or not', 'holds or not');
});

test('the claim sockets of an Or block name the claims, once known', () => {
  const i = open('de_morgan');
  const labels = () => (game.scene.full ?? game.scene).nodes.filter(v => v.title === 'left' && v.kind === 'ctor')
    .map(v => v.plugs.filter(q => q.socket?.kind === 'arg').slice(0, 2).map(q => q.label));
  game.load(game.shift.machine(i, { solution: true }));
  assert.deepEqual(labels(), [['¬p', '¬q']]);
});

test('a plug’s dot stands clear of its tag’s label', () => {
  const i = open('or_swap');
  game.load(game.shift.machine(i, { solution: true }));
  const plugs = game.scene.full!.nodes.flatMap(v => v.plugs)
    .filter(q => q.pill && !q.badge && (q.side === 'top' || q.side === 'bottom'));
  assert.ok(plugs.length);
  for (const q of plugs) {
    const { y } = dotCentre(q), u = q.unit ?? 1, r = K.PLUG_R * u;
    const into = q.side === 'top' ? y + r - q.pill!.y : q.pill!.y + q.pill!.h - (y - r);
    assert.ok(into <= u + 1e-6, `${q.key} reaches ${into} into its tag`);
  }
});

test('inputs used only inside a standing zone or Match stand beside it', () => {
  for (const id of ['cases', 'modus_tollens']) {
    open(id);
    const scene = game.scene.full!;
    const holder = scene.nodes.find(v => v.depth === 1 && v.shape !== 'block');
    assert.ok(holder, id);
    const outer = holder.sheet ?? holder;
    const beside = scene.nodes[0].plugs.filter(q => q.outlet && (q.at.x < outer.x || q.at.x > outer.x + outer.w));
    assert.equal(beside.length, 2, id);
  }
});

test('a block widened by its types keeps its column', () => {
  const draft = deferredGame(shiftFixtures('draft/numbers.json', 'draft/products.json'));
  draft.open(1, draft.outline[1].levels.findIndex(level => level.id === 'copy'), true);
  const solution = draft.shift.machine(draft.i, { solution: true });
  const nodes = [...draft.machine.nodes, ...solution.nodes.filter(n => !draft.machine.nodes.some(m => m.id === n.id))];
  const column = () => {
    const floor = draft.scene.full!.nodes[0], block = draft.scene.full!.nodes.find(v => v.kind === 'ctor')!;
    return { off: block.x + block.w / 2 - floor.w / 2, w: block.w };
  };
  draft.load({ ...draft.machine, nodes });
  const before = column();
  assert.equal(draft.edit(m => { m.wires.splice(0, m.wires.length, ...solution.wires); }), undefined);
  const after = column();
  assert.ok(after.w > before.w);
  assert.ok(close(before.off, after.off));
});

test('a zone input a few pixels off the inlet it feeds stands over it', () => {
  const draft = deferredGame(shiftFixtures('draft/numbers.json', 'draft/products.json', 'draft/shift3.json'));
  draft.open(2, draft.outline[2].levels.findIndex(level => level.id === 'from_curried'), true);
  draft.load(draft.shift.machine(draft.i, { solution: true }));
  draft.refineRoutes();
  const { wires } = draft.scene.full!;
  const fed = wires.filter(w => w.wire.from.port.kind === 'port' && w.wire.to.port.kind === 'arg');
  assert.ok(fed.length);
  for (const { path } of fed) {
    const off = Math.abs(path.at(-1)!.x - path[0].x);
    assert.ok(off < 0.5 || off > 12, `${off}`);
  }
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

nightlyTest('a type block names what it makes under it', () => {
  open('de_morgan');
  const made = game.scene.full!.nodes.flatMap(v => v.plugs.flatMap(q => q.makes ? [q.makes] : []));
  for (const type of ['p ∧ q', '¬p', '¬q', '¬p ∨ ¬q']) assert.ok(made.includes(type), `${type} is not named: ${made.join(', ')}`);
});
