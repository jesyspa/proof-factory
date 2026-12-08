import assert from 'node:assert/strict';
import test from 'node:test';
import { nightlyTest } from '../../../test-support/nightly.ts';
import { toScreen } from '../camera.ts';
import { campaignFixture, deferredGame, shiftFixtures } from '../game-fixture.ts';
import { SMALL_LEAST, floorCamera, wholeCamera } from './framing.ts';
import { CONTEXT, tagW } from './geometry.ts';
import { renderScene } from './render.ts';
import { PALETTES } from './theme.ts';

const game = deferredGame(campaignFixture());
function open(job: string) {
  const c = game.outline.findIndex(topic => topic.levels.some(level => level.id === job));
  const i = game.outline[c].levels.findIndex(level => level.id === job);
  game.open(c, i, true);
  return i;
}

test('the first frame fits the floor and job tags rather than the statement', () => {
  open('first_delivery');
  const scene = game.scene;
  const rail = 104, width = 878, height = 737;
  const camera = floorCamera(scene, width, height, rail);
  assert.ok(camera.scale > wholeCamera(scene, width, height, rail).scale);
  assert.equal(floorCamera(scene, 500, 400).scale, 1);
  // A small window shows the whole floor instead, down to a readable scale.
  const small = floorCamera(scene, 560, 516, 0, SMALL_LEAST);
  const { floor } = scene.nodes[0];
  assert.ok(small.scale < 1 && floor!.w * small.scale <= 560 && floor!.h * small.scale <= 516);
  assert.equal(floorCamera(scene, 300, 200, 0, SMALL_LEAST).scale, SMALL_LEAST);
  const root = scene.nodes[0];
  assert.ok(root.floor!.h * camera.scale > height / 2);
  for (const q of root.plugs.filter(q => q.tag && q.layer === 0)) {
    const { x, y, w, h } = q.pill!;
    const start = toScreen(camera, x, y), end = toScreen(camera, x + w, y + h);
    assert.ok(start.x >= 0 && start.y >= 0 && end.x <= width - rail && end.y <= height);
  }
});

nightlyTest('a board too large for the view still opens with its tags at their own size', () => {
  open('mirror_mirror');
  assert.equal(floorCamera(game.scene, 830, 600, 104).scale, 1);
});

test('a zone with one input stands it in the result\'s column', () => {
  for (const job of ['pred_succ', 'witness', 'assume', 'plusTwo']) {
    open(job);
    for (const zone of game.scene.full!.nodes.filter(v => v.shape === 'zone')) {
      const inputs = zone.plugs.filter(q => q.tag && !q.tag.result && q.outlet);
      const result = zone.plugs.find(q => q.tag?.result && q.socket);
      if (inputs.length === 1 && result) assert.ok(Math.abs(inputs[0].at.x - result.at.x) < 1e-6, `${job}: ${zone.id}`);
    }
  }
});

test('locked statement blocks above the work floor use a smaller scale', () => {
  open('pred_succ');
  const scene = game.scene.full!;
  const upper = scene.nodes.find(v => v.locked && v.holder === scene.nodes[0].id && v.layer > 0);
  assert.ok(upper);
  assert.equal(upper.unit, CONTEXT);
  assert.equal(upper.w, game.presentation.boxes[upper.id].w * CONTEXT);
  const root = scene.nodes[0];
  const tags = root.plugs.filter(q => q.tag && q.layer === 1);
  assert.ok(tags.length);
  for (const q of tags) {
    assert.equal(q.pill!.y, root.islands[0] ? root.islands[0].y + root.islands[0].h : root.y);
    assert.ok(q.pill!.w / q.unit! <= tagW(q.text!, false, q.boxed) + 1e-6);
  }
});

test('a Build with an elevated input has body geometry on its input layer at every zoom', () => {
  const i = open('forall_chain');
  game.load(game.shift.machine(i, { solution: true }));
  const block = game.scene.full!.nodes.find(v => v.kind === 'build' && !v.locked && v.layer === 0 && v.plugs.some(q => q.layer === 1))!;
  const body = `<g data-node="${block.id}" class="part block" data-body-layer="1">`;
  const draw = (scale: number) => renderScene(game.scene, scale, { P: PALETTES.dark, selected: null, core: game.result.core });
  game.setRange({ lower: 0, upper: 0 });
  assert.ok(draw(1).includes(`layer-above" aria-hidden="true">${body}`));
  game.setRange({ lower: 1, upper: 1 });
  for (const scale of [0.3, 1, 4.4]) {
    const markup = draw(scale);
    assert.ok(markup.includes(body));
    assert.ok(!markup.includes(`layer-above" aria-hidden="true">${body}`));
    assert.match(markup, new RegExp(`layer-below" aria-hidden="true"><g clip-path="url\\(#body-${block.id}\\)`));
    assert.doesNotMatch(markup, /LAYER \d/);
  }
});

test('a job where the player wires a claim opens with the inputs above the floor in view', () => {
  const draft = deferredGame(shiftFixtures('draft/shift4.json'), null, 'draft');
  const width = 878, height = 884;
  for (const job of ['split', 'de_morgan', 'by_contrapositive', 'not_not_elim']) {
    draft.open(0, draft.outline[0].levels.findIndex(level => level.id === job), true);
    const camera = floorCamera(draft.scene, width, height, 0, 1, true);
    const root = draft.scene.nodes[0];
    const needed = [...root.plugs.filter(q => q.tag && q.layer === 1),
      ...draft.scene.nodes.flatMap(v => v.plugs).filter(q => q.layer === 1 && q.missing)];
    assert.ok(needed.length > 1);
    // A view too small for everything keeps to the floor.
    if (job === 'by_contrapositive') assert.deepEqual(floorCamera(draft.scene, 878, 400, 0, 1, true), floorCamera(draft.scene, 878, 400));
    for (const q of needed) {
      const at = toScreen(camera, q.at.x, q.at.y);
      assert.ok(at.x >= 0 && at.x <= width && at.y >= 0 && at.y <= height, `${job}: ${q.key}`);
    }
  }
});
