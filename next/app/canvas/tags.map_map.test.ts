import assert from 'node:assert/strict';
import test from 'node:test';
import { checkShard, newGame } from './tags.check.ts';
import { renderScene } from './render.ts';
import { PALETTES } from './theme.ts';

// One game for both: opening map_map is the slowest step in the suite, and
// a game keeps its routes for the next time it opens the same job.
const game = newGame();

test('every port tag of map_map has the job-port shape and lies flush on its edge', () => checkShard('map_map', game));

test('Type badges distinguish types from values of those types', () => {
  const chapter = game.outline.findIndex(s => s.levels.some(l => l.id === 'map_map'));
  game.open(chapter, game.outline[chapter].levels.findIndex(l => l.id === 'map_map'), true);
  const scene = game.scene.full ?? game.scene;
  assert.equal(scene.nodes[0].plugs.filter(q => q.outlet?.kind === 'port' && q.tag?.typeSocket === false && q.sort === 1).length, 3);
  assert.ok(scene.nodes.some(v => v.kind === 'const' && v.plugs.some(q => q.socket?.kind === 'arg' && q.sort === 1)));
  assert.ok(scene.nodes.some(v => v.plugs.some(q => q.type === 'α' && q.sort === undefined)));
  assert.match(renderScene(game.scene, 1, { P: PALETTES.dark, selected: null }), /data-sort-badge="Type"/);
});
