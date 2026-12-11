import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { rootOf, samePort } from '../graph.ts';
import { inside } from './canvas/geometry.ts';
import { aimed, renderScene } from './canvas/render.ts';
import { PALETTES } from './canvas/theme.ts';
import { controlSelector, controlUses, pendingHighlights } from './interact/first-use.ts';
import { NO_ROOM, placementAim, placementAreas, placementOutcome } from './interact/placement.ts';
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
  const buttons = () => [...renderScene(game.scene, 1, { P: PALETTES.light, selected: null, buildSteps: id => game.buildSteps(id) })
    .matchAll(/data-stepbuild="[^"]*" data-delta="(-?1)"/g)].map(m => Number(m[1]));
  assert.ok(plug(0)?.wireable && plug(0)?.pill);
  assert.equal(plug(1), undefined);
  assert.ok(game.wireFits(end(1), arg(0)));
  assert.equal(game.wire(end(1), arg(0)), undefined);
  assert.ok(plug(0)?.wired);
  assert.equal(game.wire(end(0), { node: build, port: { kind: 'fn' } }), undefined);
  assert.ok(plug(1)?.pill);
  assert.deepEqual(buttons(), [-1, 1]);
  assert.equal(game.wire(end(2), arg(1)), undefined);
  assert.deepEqual(buttons(), [1]);
  assert.ok(game.stepBuild(build, -1));
  const wireTo = (kind: string, index?: number) => game.machine.wires.find(w => w.to.node === build && w.to.port.kind === kind && (index === undefined || samePort(w.to.port, arg(index).port)))!.id;
  game.remove({ kind: 'wire', id: wireTo('arg', 1) });
  assert.equal(game.stepBuild(build, -1), undefined);
  assert.deepEqual(buttons(), [1]);
  assert.equal(game.stepBuild(build, 1), undefined);
  game.remove({ kind: 'wire', id: wireTo('fn') });
  assert.ok(plug(1)?.wireable && plug(1)?.pill);
  assert.equal(plug(2), undefined);
});

test('a block dropped anywhere on the floor of a new function zone is taken', () => {
  const game = open('de_morgan');
  assert.equal(game.place({ kind: 'lambda', blueprint: true }, root(game)), undefined);
  const zone = game.scene.nodes.find((v) => v.kind === 'lambda' && !v.locked)!;
  const view = { placing: { kind: 'const', name: 'And.intro' }, feeding: null, zoneDraft: null, camera: { x: 0, y: 0, scale: 1 } } as unknown as View;
  const { x, y, w, h } = zone.floor!;
  for (const u of [0.1, 0.5, 0.9]) for (const v of [0.1, 0.3, 0.6, 0.9]) {
    const { aim } = placementOutcome(game, view, { x: x + w * u, y: y + h * v });
    assert.equal(aim.refusal, undefined, `${u}, ${v}`);
  }
});

test('a Match let go just under a block lands below it, close by', () => {
  const game = open('not_not_elim');
  const f = game.scene.nodes[0].floor!;
  assert.equal(game.place({ kind: 'const', name: 'Classical.em' }, root(game), { x: f.x + f.w / 2, y: f.y + 100 }, { centerd: true }), undefined);
  const above = game.scene.nodes.find((v) => v.title === 'excluded middle')!;
  const view = { placing: { kind: 'match' }, feeding: null, zoneDraft: null, camera: { x: 0, y: 0, scale: 1 } } as unknown as View;
  for (const under of [14, 54, 94]) {
    const { aim } = placementOutcome(game, view, { x: above.x + above.w / 2, y: above.y + above.h + under });
    assert.equal(aim.refusal, undefined, `${under}`);
    assert.ok(aim.box!.y > above.y + above.h);
  }
});

test('a block let go on a Match, between its arms, is refused', () => {
  const game = open('by_contrapositive');
  const match = game.scene.nodes.find((v) => v.kind === 'match')!;
  const [left, right] = game.scene.nodes.filter((v) => v.holder === match.id);
  const view = { placing: { kind: 'const', name: 'Or.inl' }, feeding: null, zoneDraft: null, camera: { x: 0, y: 0, scale: 1 } } as unknown as View;
  const gap = { x: (left.x + left.w + right.x) / 2, y: left.y + left.h / 2 };
  const { aim, blocked } = placementOutcome(game, view, gap);
  assert.deepEqual([!!aim.refusal, blocked], [true, true]);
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

test('the placement areas take nothing on a Match outside its arms and the arms alone take blocks inside it', () => {
  const game = open('by_contrapositive');
  const match = game.scene.nodes.find((v) => v.kind === 'match')!;
  const arms = game.scene.nodes.filter((v) => v.holder === match.id);
  const view = { placing: { kind: 'const', name: 'Or.inl' }, feeding: null, zoneDraft: null, camera: { x: 0, y: 0, scale: 1 } } as unknown as View;
  const areas = placementAreas(game, view);
  const fits = (p: { x: number; y: number }) => areas.findLast((a) => inside(a.box, p))?.fits;
  const mid = (v: { x: number; y: number; w: number; h: number }) => ({ x: v.x + v.w / 2, y: v.y + v.h / 2 });
  for (let x = match.x - 20; x <= match.x + match.w + 20; x += 6) for (let y = match.y - 20; y <= match.y + match.h + 20; y += 6) {
    const p = { x, y }, inArm = arms.some((a) => inside(a, p));
    if (!inside(match, p)) continue;
    if (!inArm) assert.equal(fits(p), false, `${x},${y}`);
    // Only an unmarked point in an arm needs an edit to check the refusal.
    else if (!fits(p)) assert.notEqual(placementOutcome(game, view, p).aim.refusal, undefined, `${x},${y}`);
  }
  assert.equal(fits({ x: match.x + 2, y: match.y + 2 }), false);
  assert.equal(fits(mid(arms[0])), true);
  assert.equal(fits({ x: match.x - 10, y: match.y + match.h / 2 }), true);
});

test('a Match that opens on a pair case lets that case take a pair as it is, and only that case take one inside the Match', () => {
  const game = open('swap');
  const match = game.scene.nodes.find((v) => v.kind === 'match')!;
  const arm = game.scene.nodes.find((v) => v.holder === match.id)!;
  const pair: Placement = { kind: 'const', name: 'Prod.mk' };
  const view = { placing: pair, feeding: null, zoneDraft: null, camera: { x: 0, y: 0, scale: 1 } } as unknown as View;
  const middle = { x: arm.x + arm.w / 2, y: arm.y + arm.h / 2 };
  const check = game.placementCheck(pair, arm.id, middle, { centerd: true });
  assert.deepEqual([check.refusal, check.grown], [undefined, []], 'the case holds the pair without growing');
  const areas = placementAreas(game, view);
  const fits = (p: { x: number; y: number }) => areas.findLast((a) => inside(a.box, p))?.fits;
  for (let x = match.x - 20; x <= match.x + match.w + 20; x += 6) for (let y = match.y - 20; y <= match.y + match.h + 20; y += 6) {
    const p = { x, y };
    if (inside(match, p) && !inside(arm, p)) assert.equal(fits(p), false, `${x},${y}`);
  }
  assert.equal(fits(middle), true);
});

test('the wash keeps off spots where a drop finds no room', () => {
  const game = open('de_morgan');
  const view = { placing: { kind: 'const', name: 'Or.inl' }, feeding: null, zoneDraft: null, camera: { x: 0, y: 0, scale: 1 } } as unknown as View;
  const areas = placementAreas(game, view);
  const root = game.scene.nodes[0];
  let washed = 0, washedRefused = 0, keptOff = 0;
  for (let x = root.x; x < root.x + root.w; x += 40) for (let y = root.y; y < root.y + root.h; y += 40) {
    const p = { x, y }, area = areas.findLast((a) => inside(a.box, p));
    if (!area?.fits) continue;
    const refused = placementOutcome(game, view, p).aim.refusal === NO_ROOM;
    if (area.tint && inside(area.tint, p) && !area.holes.some((h) => inside(h, p))) { washed++; if (refused) washedRefused++; }
    else if (refused) keptOff++;
  }
  assert.ok(washed > 0 && keptOff > 0, `${washed} ${keptOff}`);
  assert.ok(washedRefused <= washed / 50, `${washedRefused} of ${washed}`);
});

// A wash cut round every neighbor reads as a drawing fault, so it is a
// rectangle less a few rectangles that stand apart from each other.
test('the wash is made of plain rectangles with no notches', () => {
  const game = open('de_morgan');
  const view = { placing: { kind: 'const', name: 'Or.inl' }, feeding: null, zoneDraft: null, camera: { x: 0, y: 0, scale: 1 } } as unknown as View;
  for (const { holes } of placementAreas(game, view)) {
    holes.forEach((a, i) => {
      assert.ok(Math.min(a.w, a.h) >= 2 * GRID, `${a.w}×${a.h}`);
      for (const b of holes.slice(i + 1)) assert.ok(a.x > b.x + b.w || b.x > a.x + a.w || a.y > b.y + b.h || b.y > a.y + a.h);
    });
  }
});

test('a placed block stays under the pointer, with its landing marked apart', () => {
  const held = { x: 100, y: 100, w: 80, h: 30 };
  const drawn = (box: typeof held) => [...aimed(held, { box }, PALETTES.light, 1).matchAll(/<rect x="([\d.]+)" y="([\d.]+)"/g)].map(([, x, y]) => [+x, +y]);
  assert.deepEqual(drawn({ ...held, x: 104 }), [[100, 100]]);
  assert.deepEqual(drawn({ ...held, x: 160 }), [[160, 100], [100, 100]]);
});
