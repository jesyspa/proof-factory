import assert from 'node:assert/strict';
import test from 'node:test';
import { rootOf, samePort } from '../graph.ts';
import { inside } from './canvas/geometry.ts';
import { aimed } from './canvas/render.ts';
import { PALETTES } from './canvas/theme.ts';
import { controlSelector, controlUses, pendingHighlights } from './interact/first-use.ts';
import { BETWEEN_ARMS, NO_ROOM, placementAreas, placementOutcome, plainWash } from './interact/placement.ts';
import { GRID } from './canvas/geometry.ts';
import type { Placement } from './state.ts';
import type { Template } from '../edit.ts';
import type { View } from './view.ts';
import { paletteItems } from './interact/palette.ts';
import { deferredGame, layered, shiftFixtures } from './game-fixture.ts';
import type { Game } from './state.ts';
import { readChapter } from '../../campaign/read.mjs';
import { Shift } from '../level.ts';

const files = ['fixtures/boards.json'];
const shifts = layered(shiftFixtures(...files));
const game = deferredGame(shifts);
function open(id: string) {
  game.open(0, shifts[0].index.get(id)!, true);
  return game;
}
const pending = (game: Game) => {
  const zones = game.shift.zones[game.i];
  const families = { map: zones.map?.map((z) => z.name), bind: zones.bind?.map((z) => z.name) };
  return pendingHighlights(game.job.highlights, controlUses(game.machine, families), controlUses(game.start(), families));
};
const root = (game: Game) => game.machine.nodes.find((n) => n.kind === 'machine')!.id;

test('each highlight names its page control', () => {
  assert.match(controlSelector('built'), /\[data-palette="build"\]/);
  assert.match(controlSelector('True.intro'), /\[data-palette="const:True\.intro"\]/);
  assert.match(controlSelector('input'), /\[data-addport\]/);
  assert.equal(controlSelector('blueprint'), '#blueprint');
});

test('a job block takes its statement\'s inputs and hands on a function its job returns', () => {
  const chapter = readChapter('fixtures/boards.json');
  const shift = new Shift({ ...chapter, levels: [...chapter.levels, {
    id: 'paint_in_steps', title: 'Paint in two steps', kind: 'def', statement: '(c : Color) (s : Shape) : Image',
    allows: { constants: ['paint_with'], match: false, self: false, blueprint: false, build: true, lambda: false },
    solution: 'paint_with c s',
  }] });
  const game = deferredGame([shift]);
  game.open(0, shift.index.get('paint_in_steps')!, true);
  const { template } = paletteItems(game).flatMap((s) => s.items).find((item) => item.key === 'const:paint_with')!;
  game.place(template, root(game));
  assert.ok(template.kind === 'const');
  const block = game.machine.nodes.find((n) => n.kind === 'const' && n.name === template.name);
  assert.ok(block?.kind === 'const');
  assert.equal(block.applyCount, 1);
});

test('Build lets arguments go in before the function and only removes an unused last input', () => {
  const chapter = readChapter('fixtures/boards.json');
  const shift = new Shift({ ...chapter, levels: [...chapter.levels, {
    id: 'apply_painter', title: 'Apply a painter', kind: 'def', statement: '(f : Color → Shape → Image) (c : Color) (s : Shape) : Image',
    allows: { constants: [], match: false, self: false, blueprint: false, build: true, lambda: false },
    solution: 'f c s',
  }] });
  const game = deferredGame([shift]);
  game.open(0, shift.index.get('apply_painter')!, true);
  const board = rootOf(game.machine)!;
  game.place({ kind: 'build' }, board.id);
  const build = game.scene.nodes.find(n => n.kind === 'build')!.id;
  const plug = (index: number) => game.scene.byId.get(build)!.plugs.find(q => q.socket?.kind === 'arg' && q.socket.index === index);
  const end = (i: number) => ({ node: board.id, port: { kind: 'port', port: board.ports[i].id } } as const);
  const arg = (index: number) => ({ node: build, port: { kind: 'arg', index } } as const);
  const steps = () => game.buildSteps(build);
  assert.ok(plug(0)?.wireable && plug(0)?.pill);
  assert.equal(plug(1), undefined);
  assert.ok(game.wireFits(end(1), arg(0)));
  assert.equal(game.wire(end(1), arg(0)), undefined);
  assert.ok(plug(0)?.wired);
  assert.equal(game.wire(end(0), { node: build, port: { kind: 'fn' } }), undefined);
  assert.ok(plug(1)?.pill);
  assert.equal(steps()?.less, true);
  assert.equal(game.wire(end(2), arg(1)), undefined);
  assert.equal(steps()?.less, false);
  assert.ok(game.stepBuild(build, -1));
  const wireTo = (kind: string, index?: number) => game.machine.wires.find(w => w.to.node === build && w.to.port.kind === kind && (index === undefined || samePort(w.to.port, arg(index).port)))!.id;
  game.remove({ kind: 'wire', id: wireTo('arg', 1) });
  assert.equal(game.stepBuild(build, -1), undefined);
  assert.equal(game.stepBuild(build, 1), undefined);
  game.remove({ kind: 'wire', id: wireTo('fn') });
  assert.ok(plug(1)?.wireable && plug(1)?.pill);
  assert.equal(plug(2), undefined);
});

test('a Match let go just under a block lands below it, close by', () => {
  const game = open('not_not_elim');
  const f = game.scene.nodes[0].floor!;
  assert.equal(game.place({ kind: 'const', name: 'Classical.em' }, root(game), { x: f.x + f.w / 2, y: f.y + 100 }, { centerd: true }), undefined);
  const above = game.scene.nodes.find((v) => v.title === 'excluded middle')!;
  const view = { placing: { kind: 'match' }, feeding: null, zoneDraft: null, camera: { x: 0, y: 0, scale: 1 } } as unknown as View;
  const { aim } = placementOutcome(game, view, { x: above.x + above.w / 2, y: above.y + above.h + 14 });
  assert.equal(aim.refusal, undefined);
  assert.ok(aim.box!.y > above.y + above.h);
});

test('a block let go just over a full output stands there and the build grows down', () => {
  const game = open('badge_zone');
  const output = () => game.scene.nodes[0].plugs.find((q) => q.socket?.kind === 'result')!.at;
  const zone = game.scene.nodes.find((v) => v.holder === root(game) && v.shape === 'zone')!;
  const before = output().y;
  const view = { placing: { kind: 'const', name: 'Shape.turn' }, feeding: null, zoneDraft: null, camera: { x: 0, y: 0, scale: 1 } } as unknown as View;
  const pointer = { x: zone.x + zone.w / 2, y: (zone.y + zone.h + before) / 2 };
  const { aim, at, options, blocked } = placementOutcome(game, view, pointer);
  assert.deepEqual([aim.refusal, blocked], [undefined, false]);
  assert.equal(game.place(view.placing as Template, root(game), at, options), undefined);
  assert.ok(output().y > before);
});

test('a function zone too big for the space over a block pushes the block down', () => {
  const game = open('de_morgan');
  const arm = game.scene.nodes.find((v) => v.kind === 'arm')!.id;
  const middle = () => game.scene.byId.get(arm)!.x + game.scene.byId.get(arm)!.w / 2;
  const top = game.scene.byId.get(arm)!.y;
  assert.equal(game.place({ kind: 'const', name: 'Or.inr' }, arm, { x: middle(), y: top + 120 }, { centerd: true }), undefined);
  const fed = game.machine.nodes.at(-1)!.id;
  const view = { placing: { kind: 'lambda', blueprint: true }, feeding: null, zoneDraft: null, camera: { x: 0, y: 0, scale: 1 } } as unknown as View;
  const { aim, at, options, blocked } = placementOutcome(game, view, { x: middle(), y: top + 60 });
  assert.deepEqual([aim.refusal, blocked], [undefined, false]);
  assert.equal(game.place(view.placing as Template, arm, at, options), undefined);
  const zone = game.scene.byId.get(game.machine.nodes.find((n) => n.kind === 'lambda' && !n.locked)!.id)!;
  assert.ok(zone.y + zone.h < game.scene.byId.get(fed)!.y);
});

function placing(tool: Placement) {
  return { placing: tool, feeding: null, camera: { x: 0, y: 0, scale: 1 } } as unknown as View;
}

test('a Match gap masks the parent floor; only a clear spot in a case takes the block', () => {
  const shift = new Shift({ id: 'match_drop', title: 'Match drop', intro: '', layers: false, levels: [{
    id: 'predecessor', title: 'Predecessor', kind: 'def', statement: '(n : Nat) : Nat',
    start: 'match n with\n| Nat.zero => _\n| Nat.succ k => _',
    solution: 'match n with\n| Nat.zero => 0\n| Nat.succ k => k', allows: { constants: ['Nat.succ'], match: true },
  }] });
  const game = deferredGame([shift]);
  game.open(0, 0, true);
  const match = game.scene.nodes.find(v => v.kind === 'match')!;
  const [left, right] = game.scene.nodes.filter(v => v.holder === match.id);
  const floor = right.floor!;
  const view = placing({ kind: 'const', name: 'Nat.succ' });
  const areas = placementAreas(game, view);
  const areaAt = (p: { x: number; y: number }) => areas.findLast(a => inside(a.box, p))!;
  const center = { x: floor.x + floor.w / 2, y: floor.y + floor.h / 2 };
  const gap = { x: (left.x + left.w + right.x) / 2, y: center.y };
  const beside = { x: match.x - 1, y: center.y };
  assert.deepEqual([areaAt(beside).fits, areaAt(gap).fits, areaAt(center).fits], [true, false, true]);
  const refused = placementOutcome(game, view, gap);
  assert.ok(refused.blocked && refused.aim.refusal === BETWEEN_ARMS);

  const washed = (p: typeof center) => {
    const { tint, holes } = areaAt(p);
    return !!tint && inside(tint, p) && !holes.some(h => inside(h, p));
  };
  const nearTag = { ...center, y: right.y + 1 };
  const landing = placementOutcome(game, view, center);
  assert.equal(landing.zone, right.id);
  assert.equal(landing.aim.refusal, undefined);
  assert.ok(washed(center));
  assert.equal(placementOutcome(game, view, nearTag).aim.refusal, NO_ROOM);
  assert.ok(!washed(nearTag));
});

test('the starting pair case takes a pair without growing', () => {
  const game = open('swap');
  const arm = game.scene.nodes.find(v => v.kind === 'arm')!;
  const { x, y, w, h } = arm.floor!;
  const { zone, aim } = placementOutcome(game, placing({ kind: 'const', name: 'Prod.mk' }), { x: x + w / 2, y: y + h / 2 });
  assert.equal(zone, arm.id);
  assert.deepEqual([aim.refusal, aim.grown], [undefined, []]);
});

// A narrow break in the wash reads as a drawing fault, not a drop boundary.
test('the wash keeps a wide gap but paints over a narrow notch', () => {
  const band = (x: number) => ({ x, y: 0, w: 4 * GRID, h: 4 * GRID });
  const { tint, holes } = plainWash([band(0), band(5 * GRID), band(12 * GRID)]);
  const middle = (x: number) => ({ x: x * GRID, y: 2 * GRID });
  assert.ok(tint && inside(tint, middle(10)));
  assert.equal(holes.length, 1);
  assert.ok(inside(holes[0], middle(10)));
  assert.ok(!inside(holes[0], middle(4.5)));
});

test('a placed block stays under the pointer, with its landing marked apart', () => {
  const held = { x: 100, y: 100, w: 80, h: 30 };
  const drawn = (box: typeof held) => [...aimed(held, { box }, PALETTES.light, 1).matchAll(/<rect x="([\d.]+)" y="([\d.]+)"/g)].map(([, x, y]) => [+x, +y]);
  assert.deepEqual(drawn({ ...held, x: 104 }), [[100, 100]]);
  assert.deepEqual(drawn({ ...held, x: 160 }), [[160, 100], [100, 100]]);
});
