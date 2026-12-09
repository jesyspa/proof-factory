import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { samePort } from '../graph.ts';
import { inside } from './canvas/geometry.ts';
import { controlSelector, controlUses, pendingHighlights } from './interact/first-use.ts';
import { placementAim, placementAreas, placementOutcome } from './interact/placement.ts';
import { GRID } from './canvas/geometry.ts';
import type { Placement } from './state.ts';
import type { Template } from '../edit.ts';
import type { View } from './view.ts';
import { paletteItems } from './interact/palette.ts';
import { campaignFixture, deferredGame, layered, shiftFixtures } from './game-fixture.ts';
import type { Game } from './state.ts';
import { readChapter } from '../../campaign/read.mjs';
import { Shift } from '../level.ts';

const files = ['inductive.json', 'implication.json', 'functors-monads.json', 'draft/numbers.json', 'draft/shift4.json', 'draft/shift5.json', 'draft/classical.json'];
const shifts = layered(shiftFixtures(...files));
const game = deferredGame(shifts);
function open(file: string, id: string) {
  const c = files.indexOf(file);
  game.open(c, shifts[c].index.get(id)!, true);
  return game;
}
const pending = (game: Game) => {
  const zones = game.shift.zones[game.i];
  const families = { map: zones.map?.map((z) => z.name), bind: zones.bind?.map((z) => z.name) };
  return pendingHighlights(game.job.highlights, controlUses(game.machine, families), controlUses(game.start(), families));
};
const root = (game: Game) => game.machine.nodes.find((n) => n.kind === 'machine')!.id;

test('the palette lists loose blocks and Number, then each family, Structure and Functions', () => {
  const sections = paletteItems(open('inductive.json', 'even_half'));
  assert.deepEqual(sections.map((s) => [s.title, !!s.family]).slice(0, 3), [['Machines', false], ['Numbers', true], ['Even numbers', true]]);
  assert.deepEqual(sections[0].items.map((i) => i.key), ['const:double', 'number']);
  assert.deepEqual(sections.find((s) => s.title === 'Equality')?.items.map((i) => i.key).includes('const:congrArg'), true);
});

test('a highlighted block stays lit until the player places one more than the job starts with', () => {
  const game = open('implication.json', 'chain');
  assert.deepEqual(pending(game), ['built']);
  game.place({ kind: 'build' }, root(game));
  assert.deepEqual(pending(game), []);
});

test('Add input counts the λ zone\'s extra inputs', () => {
  const assume = open('implication.json', 'assume');
  assert.deepEqual(pending(assume), ['input']);
  const lam = assume.machine.nodes.find((n) => n.kind === 'lambda' && !n.locked);
  assert.ok(lam);
  assume.addPort(lam.id);
  assert.deepEqual(pending(assume), []);
});

test('a bind zone counts as bind, by its implementation block', () => {
  const game = open('functors-monads.json', 'chain_again');
  assert.deepEqual(pending(game), ['bind']);
  const impl = game.shift.zones[game.i].bind![0];
  game.place({ kind: 'bind', impl }, root(game));
  assert.deepEqual(pending(game), []);
});

test('drag sizing previews and commits the zone body, not the Map or Bind block', () => {
  const game = open('functors-monads.json', 'map_then_bind');
  const impl = game.shift.zones[game.i];
  // A plain zone, a Match, and a block that builds a λ zone.
  const templates = [{ kind: 'lambda' }, { kind: 'match' }, { kind: 'map', impl: impl.map![0] }] as const;
  for (const placing of templates) {
    const floor = game.scene.nodes[0].floor!;
    const press = { x: floor.x + floor.w - 24, y: floor.y + floor.h - 18 };
    const camera = { x: 0, y: 0, scale: 1 };
    const view = { placing, feeding: null, camera, zoneDraft: { tool: placing, presentation: game.presentation, range: game.range, camera, press } } as View;
    const click = placementAim(game, view, press);
    assert.equal(click.options.size, undefined);
    const natural = game.landing(placing, click.zone!, click.at, click.options)!;
    view.zoneDraft!.to = { x: press.x + 396, y: press.y + 344 };
    const drag = placementAim(game, view, press);
    assert.equal(drag.zone, root(game));
    const ghost = game.landing(placing, drag.zone!, drag.at, drag.options)!;
    assert.ok(Math.abs(ghost.w - 396) < 1e-6 && Math.abs(ghost.h - 344) < 1e-6, `${ghost.w} × ${ghost.h}`);
    assert.ok(ghost.w > natural.w || ghost.h > natural.h);
    assert.equal(game.place(placing, drag.zone!, drag.at, drag.options), undefined);
    const id = game.machine.nodes.at(-1)!.id;
    const { x, y, w, h, kind } = game.scene.full!.byId.get(id)!;
    assert.equal(kind, placing.kind === 'map' ? 'lambda' : placing.kind);
    assert.deepEqual({ x, y, w, h }, ghost);
    assert.equal(game.undo(), true);
  }
});

test('placement areas distinguish hidden layers from a visible zone that cannot feed the socket', () => {
  const game = open('implication.json', 'first_delivery');
  const zone = root(game);
  const lambda = { kind: 'lambda' } as const;
  assert.equal(game.place(lambda, zone, undefined, { layer: 1 }), undefined);
  const high = game.machine.nodes.at(-1)!.id;
  const space = game.scene.full!.byId.get(high)!;
  const nested = { x: space.x + space.w / 2, y: space.y + space.h / 2 };
  const floor = game.scene.nodes[0].floor!;
  const main = { x: floor.x + floor.w / 2, y: floor.y + floor.h / 2 };
  const placing: Placement = { kind: 'lambda' };
  const view = { placing, feeding: null } as View;
  const fits = (p: { x: number; y: number }) => {
    const a = placementAreas(game, view).findLast(a => inside(a.box, p));
    return !!a?.fits && inside(a.tint, p);
  };
  game.setRange({ lower: 0, upper: 0 });
  assert.equal(fits(nested), false);
  assert.equal(placementAim(game, view, nested).zone, undefined);
  game.setRange({ lower: 0, upper: 1 });
  assert.equal(fits(nested), true);
  view.feeding = { node: zone, port: { kind: 'result' } };
  assert.equal(fits(nested), false);
  const refusal = placementAim(game, view, nested);
  assert.equal(refusal.zone, high);
  assert.ok(game.place(placing, high, refusal.at, refusal.options));
  assert.equal(fits(main), true);
  const accept = placementAim(game, view, main);
  assert.equal(game.place(placing, accept.zone!, accept.at, accept.options), undefined);
});

test('a preview shows where a part will land and whether the machine grows, and a refusal says why', () => {
  const game = open('implication.json', 'first_delivery');
  const zone = root(game);
  const sort = { kind: 'sort', level: 0 } as const;
  const floor = game.scene.nodes[0].floor!;
  const middle = { x: floor.x + floor.w / 2, y: floor.y + floor.h / 2 };
  const free = game.placementCheck(sort, zone, middle, { centred: true });
  assert.deepEqual([free.refusal, free.grown], [undefined, []]);
  assert.equal(game.place(sort, zone, middle, { centred: true }), undefined);
  const { x, y } = game.presentation.boxes[game.machine.nodes.at(-1)!.id];
  assert.deepEqual([x % GRID, y % GRID], [0, 0], 'hand-placed parts snap to the grid');
  const huge = { size: { w: floor.w * 2, h: floor.h * 2 } };
  const { grown } = game.placementCheck({ kind: 'lambda' }, zone, middle, huge);
  assert.equal(game.place({ kind: 'lambda' }, zone, middle, huge), undefined);
  const machine = game.scene.full!.byId.get(zone)!;
  assert.deepEqual(grown, [game.presentation.boxes[zone]], 'the dashed edge is where the wall lands');
  assert.ok(machine.w > floor.w * 2);
  assert.equal(game.undo(), true);
  const lambda = { kind: 'lambda' } as const;
  assert.equal(game.place(lambda, zone, undefined, { layer: 1 }), undefined);
  const high = game.machine.nodes.at(-1)!.id;
  const refused = game.placementCheck(lambda, high, middle, { feeds: { node: zone, port: { kind: 'result' } } });
  assert.ok(refused.refusal);
});

test('each highlight names its page control', () => {
  assert.match(controlSelector('built'), /\[data-palette="build"\]/);
  assert.match(controlSelector('True.intro'), /\[data-palette="const:True\.intro"\]/);
  assert.match(controlSelector('input'), /\[data-addport\]/);
  assert.equal(controlSelector('blueprint'), '#blueprint');
});

test('every job highlight names a control the editor has', () => {
  const page = readFileSync(new URL('index.html', import.meta.url), 'utf8');
  for (const shift of campaignFixture()) {
    shift.chapter.levels.forEach((job, i) => {
      const keys = paletteItems({ job, shift, i } as unknown as Game).flatMap((s) => s.items).map((item) => item.key);
      for (const name of job.highlights ?? []) {
        const selector = controlSelector(name);
        // Add input is drawn on λ zones; the other controls are in the palette or the page.
        const found = selector === '#board [data-addport]' ? job.allows.lambda
          : selector === '#blueprint' ? page.includes('id="blueprint"')
          : [...selector.matchAll(/data-palette(\^?)="([^"]+)"/g)].some(([, prefix, key]) => keys.some((k) => prefix ? k.startsWith(key) : k === key));
        assert.ok(found, `${job.id}: no control for ${name}`);
      }
    });
  }
});

test('wire labels and zone blocks use the palette’s names', () => {
  const g = open('inductive.json', 'next_cycle');
  g.load(g.shift.machine(g.i, { solution: true }));
  const { outlets, metas } = g.analysis;
  const wires = g.machine.wires.map(({ from }) => {
    const type = outlets.get(from.node)?.find((o) => samePort(o.outlet, from.port))?.type;
    return type && metas.show(type);
  }).join();
  assert.match(wires, /red/);
  assert.doesNotMatch(wires, /Light\./);
  const zoned = open('functors-monads.json', 'chain_option');
  zoned.load(zoned.shift.machine(zoned.i, { solution: true, locked: false }));
  const titles = zoned.scene.nodes.map((v) => v.title);
  assert.ok(titles.includes('Bind zone'), titles.join());
});

test('a job block takes its statement\'s inputs and hands on a function its job returns', () => {
  const chapter = readChapter('draft/numbers.json');
  const shift = new Shift({ ...chapter, levels: [...chapter.levels, {
    id: 'sum_in_steps', title: 'Add in two steps', kind: 'def', statement: '(m n : Nat) : Nat',
    allows: { constants: ['add_from'], match: false, self: false, blueprint: false, build: true, lambda: false },
    solution: 'add_from m n',
  }] });
  const game = deferredGame([shift]);
  game.open(0, shift.index.get('sum_in_steps')!, true);
  const { template } = paletteItems(game).flatMap((s) => s.items).find((item) => item.key === 'const:add_from')!;
  game.place(template, root(game));
  assert.ok(template.kind === 'const');
  const block = game.machine.nodes.find((n) => n.kind === 'const' && n.name === template.name);
  assert.ok(block?.kind === 'const');
  assert.equal(block.applyCount, 1);
});

test('a dropped block lines up with a wire it nearly runs straight with', () => {
  const game = open('inductive.json', 'even_half');
  assert.equal(game.place({ kind: 'const', name: 'double' }, root(game)), undefined);
  const id = game.machine.nodes.at(-1)!.id;
  // The input's dot can slide along its tag, so read it from the current scene.
  const input = () => game.scene.byId.get(root(game))!.plugs.find(q => q.outlet?.kind === 'port')!;
  assert.equal(game.wire({ node: root(game), port: input().outlet! }, { node: id, port: { kind: 'arg', index: 0 } }), undefined);
  const lean = () => game.scene.byId.get(id)!.plugs.find(q => q.key === 'arg:0')!.at.x - input().at.x;
  const drop = (off: number) => {
    const block = game.scene.byId.get(id)!;
    assert.equal(game.drop(id, root(game), { x: block.x - lean() + off, y: block.y }, 0), undefined);
  };
  drop(9);
  assert.ok(Math.abs(lean()) < 1e-6);
  drop(40);
  assert.ok(Math.abs(lean()) > 30, 'a farther drop stays where it is');
});

test('the λ entry shows only where the job needs a zone the board does not start with', () => {
  const offers = (id: string) => paletteItems(open('implication.json', id)).some((s) => s.items.some((i) => i.key === 'lambda'));
  assert.deepEqual([offers('identity'), offers('compose')], [false, true]);
});

test('a Build that gains an input moves clear of the part above it', () => {
  const game = open('implication.json', 'choose_chain');
  const zone = root(game);
  const floor = game.scene.nodes[0].floor!;
  const at = { x: floor.x + floor.w / 2, y: floor.y + 160 };
  const add = (t: Template, y: number) => {
    assert.equal(game.place(t, zone, { ...at, y }, { centred: true }), undefined);
    return game.machine.nodes.at(-1)!.id;
  };
  const above = add({ kind: 'sort', level: 0 }, at.y);
  const build = add({ kind: 'build' }, at.y + 60);
  const gap = () => game.presentation.boxes[build].y - game.presentation.boxes[above].y - game.presentation.boxes[above].h;
  const placed = gap();
  const fn = game.scene.nodes[0].plugs.find(q => q.outlet?.kind === 'port' && q.type?.includes('→'))!;
  game.wire({ node: zone, port: fn.outlet! }, { node: build, port: { kind: 'fn' } });
  assert.ok(game.scene.byId.get(build)!.plugs.some(q => q.missing), 'the Build has its input');
  // The part above has its outlet tag, and the Build now its input tag.
  assert.ok(placed < 36 && gap() >= 36, `${placed} → ${gap()}`);
});

test('a part with no room on the machine floor widens it toward the pointer', () => {
  const game = open('implication.json', 'choose_chain');
  const zone = root(game);
  const before = { ...game.scene.nodes[0].floor! };
  const drop = (x: number) => game.place({ kind: 'lambda' }, zone, { x, y: before.y + before.h / 2 }, { centred: true });
  for (const part of [0.5, 0.9]) assert.equal(drop(before.x + before.w * part), undefined);
  const after = game.scene.nodes[0].floor!;
  assert.ok(after.w > before.w);
  assert.ok(after.h - before.h < 100, `grew ${after.h - before.h} deeper`);
});

test('a part with no room left of the work widens the machine that way, moving nothing', () => {
  const game = open('implication.json', 'choose_chain');
  const zone = root(game);
  const middle = () => { const f = game.scene.nodes[0].floor!; return { x: f.x + f.w / 2, y: f.y + f.h / 2 }; };
  assert.equal(game.place({ kind: 'lambda' }, zone, middle(), { centred: true }), undefined);
  const first = game.machine.nodes.find((n) => n.kind === 'lambda' && !n.locked)!.id;
  const stood = { ...game.scene.byId.get(first)! }, before = { ...game.scene.nodes[0] };
  assert.equal(game.place({ kind: 'lambda' }, zone, { x: before.floor!.x + 40, y: middle().y }, { centred: true }), undefined);
  const after = game.scene.nodes[0], now = game.scene.byId.get(first)!;
  assert.ok(after.x < before.x, 'widened to the left');
  assert.deepEqual([now.x, now.y], [stood.x, stood.y]);
  const added = game.scene.byId.get(game.machine.nodes.filter((n) => n.kind === 'lambda' && !n.locked).at(-1)!.id)!;
  assert.ok(added.x + added.w <= stood.x);
});

test('a block dropped anywhere on the floor of a new function zone is taken', () => {
  const game = open('draft/classical.json', 'de_morgan');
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
  const game = open('draft/classical.json', 'not_not_elim');
  const f = game.scene.nodes[0].floor!;
  assert.equal(game.place({ kind: 'const', name: 'Classical.em' }, root(game), { x: f.x + f.w / 2, y: f.y + 100 }, { centred: true }), undefined);
  const above = game.scene.nodes.find((v) => v.title === 'holds or not')!;
  const view = { placing: { kind: 'match' }, feeding: null, zoneDraft: null, camera: { x: 0, y: 0, scale: 1 } } as unknown as View;
  for (const under of [14, 54, 94]) {
    const { aim } = placementOutcome(game, view, { x: above.x + above.w / 2, y: above.y + above.h + under });
    assert.equal(aim.refusal, undefined, `${under}`);
    assert.ok(aim.box!.y > above.y + above.h);
  }
});

test('a block let go on a Match, between its arms, is refused', () => {
  const game = open('draft/classical.json', 'by_contrapositive');
  const match = game.scene.nodes.find((v) => v.kind === 'match')!;
  const [left, right] = game.scene.nodes.filter((v) => v.holder === match.id);
  const view = { placing: { kind: 'const', name: 'Or.inl' }, feeding: null, zoneDraft: null, camera: { x: 0, y: 0, scale: 1 } } as unknown as View;
  const gap = { x: (left.x + left.w + right.x) / 2, y: left.y + left.h / 2 };
  const { aim, blocked } = placementOutcome(game, view, gap);
  assert.deepEqual([!!aim.refusal, blocked], [true, true]);
});

test('a block let go just over a full output stands there and the build grows down', () => {
  const game = open('draft/numbers.json', 'triple_plus_one');
  const output = () => game.scene.nodes[0].plugs.find((q) => q.socket?.kind === 'result')!.at;
  const zone = game.scene.nodes.find((v) => v.holder === root(game) && v.shape === 'zone')!;
  const before = output().y;
  const view = { placing: { kind: 'const', name: 'Nat.succ' }, feeding: null, zoneDraft: null, camera: { x: 0, y: 0, scale: 1 } } as unknown as View;
  const pointer = { x: zone.x + zone.w / 2, y: (zone.y + zone.h + before) / 2 };
  const { aim, at, options, blocked } = placementOutcome(game, view, pointer);
  assert.deepEqual([aim.refusal, blocked], [undefined, false]);
  assert.equal(game.place(view.placing as Template, root(game), at, options), undefined);
  assert.ok(output().y > before);
});

test('a function zone too big for the space over a block pushes the block down', () => {
  const game = open('draft/classical.json', 'de_morgan');
  const arm = game.scene.nodes.find((v) => v.kind === 'arm')!.id;
  const middle = () => game.scene.byId.get(arm)!.x + game.scene.byId.get(arm)!.w / 2;
  const top = game.scene.byId.get(arm)!.y;
  assert.equal(game.place({ kind: 'const', name: 'Or.inr' }, arm, { x: middle(), y: top + 120 }, { centred: true }), undefined);
  const fed = game.machine.nodes.at(-1)!.id;
  const view = { placing: { kind: 'lambda', blueprint: true }, feeding: null, zoneDraft: null, camera: { x: 0, y: 0, scale: 1 } } as unknown as View;
  const { aim, at, options, blocked } = placementOutcome(game, view, { x: middle(), y: top + 60 });
  assert.deepEqual([aim.refusal, blocked], [undefined, false]);
  assert.equal(game.place(view.placing as Template, arm, at, options), undefined);
  const zone = game.scene.byId.get(game.machine.nodes.find((n) => n.kind === 'lambda' && !n.locked)!.id)!;
  assert.ok(zone.y + zone.h < game.scene.byId.get(fed)!.y);
});

test('two Builds that gain tags keep the upper outlet clear of the lower input', () => {
  for (const apart of [44, 50, 56, 62, 68]) {
    const game = open('implication.json', 'choose_chain');
    const zone = root(game);
    const floor = game.scene.nodes[0].floor!;
    const add = (y: number) => {
      assert.equal(game.place({ kind: 'build' }, zone, { x: floor.x + floor.w / 2, y }, { centred: true }), undefined);
      return game.machine.nodes.at(-1)!.id;
    };
    const builds = [add(floor.y + 160), add(floor.y + 160 + apart)];
    const fn = game.scene.nodes[0].plugs.find(q => q.outlet?.kind === 'port' && q.type?.includes('→'))!;
    for (const node of builds) game.wire({ node: zone, port: fn.outlet! }, { node, port: { kind: 'fn' } });
    const [upper, lower] = builds.map((id) => game.scene.byId.get(id)!);
    const out = upper.plugs.find((q) => q.outlet)!.at;
    for (const q of lower.plugs.filter((q) => q.socket && q.missing && q.key !== 'fn')) {
      assert.ok(Math.hypot(q.at.x - out.x, q.at.y - out.y) >= 18, `${apart}: ${q.at.y - out.y}`);
    }
  }
});

test('the placement areas take nothing on a Match outside its arms and the arms alone take blocks inside it', () => {
  const game = open('draft/classical.json', 'by_contrapositive');
  const match = game.scene.nodes.find((v) => v.kind === 'match')!;
  const arms = game.scene.nodes.filter((v) => v.holder === match.id);
  const view = { placing: { kind: 'const', name: 'Or.inl' }, feeding: null, zoneDraft: null, camera: { x: 0, y: 0, scale: 1 } } as unknown as View;
  const areas = placementAreas(game, view);
  const fits = (p: { x: number; y: number }) => areas.findLast((a) => inside(a.box, p))?.fits;
  const mid = (v: { x: number; y: number; w: number; h: number }) => ({ x: v.x + v.w / 2, y: v.y + v.h / 2 });
  for (let x = match.x - 20; x <= match.x + match.w + 20; x += 6) for (let y = match.y - 20; y <= match.y + match.h + 20; y += 6) {
    const p = { x, y }, inArm = arms.some((a) => inside(a, p));
    if (inside(match, p)) assert.equal(fits(p), inArm && placementOutcome(game, view, p).aim.refusal === undefined ? true : inArm ? fits(p) : false, `${x},${y}`);
  }
  assert.equal(fits({ x: match.x + 2, y: match.y + 2 }), false);
  assert.equal(fits(mid(arms[0])), true);
  assert.equal(fits({ x: match.x - 10, y: match.y + match.h / 2 }), true);
});

test('the polymorphic swap starts with a Match whose case takes a pair as it is, and only that case takes one inside the Match', () => {
  const game = open('draft/shift4.json', 'swap');
  const match = game.scene.nodes.find((v) => v.kind === 'match')!;
  const arm = game.scene.nodes.find((v) => v.holder === match.id)!;
  const pair: Placement = { kind: 'const', name: 'Prod.mk' };
  const view = { placing: pair, feeding: null, zoneDraft: null, camera: { x: 0, y: 0, scale: 1 } } as unknown as View;
  const middle = { x: arm.x + arm.w / 2, y: arm.y + arm.h / 2 };
  const check = game.placementCheck(pair, arm.id, middle, { centred: true });
  assert.deepEqual([check.refusal, check.grown], [undefined, []], 'the case holds the pair without growing');
  const areas = placementAreas(game, view);
  const fits = (p: { x: number; y: number }) => areas.findLast((a) => inside(a.box, p))?.fits;
  for (let x = match.x - 20; x <= match.x + match.w + 20; x += 6) for (let y = match.y - 20; y <= match.y + match.h + 20; y += 6) {
    const p = { x, y };
    if (inside(match, p) && !inside(arm, p)) assert.equal(fits(p), false, `${x},${y}`);
  }
  assert.equal(fits(middle), true);
});
