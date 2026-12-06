import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapters } from '../../../campaign/read.mjs';
import { Game, loadShifts } from '../state.ts';
import { renderScene } from './render.ts';
import { PALETTES } from './theme.ts';

const game = new Game(loadShifts(readChapters()), null, 'main', 0).resume();
function open(id: string) {
  const chapter = game.outline.findIndex(s => s.levels.some(l => l.id === id));
  game.open(chapter, game.outline[chapter].levels.findIndex(l => l.id === id), true);
}
const draw = () => renderScene(game.scene, 1, { P: PALETTES.dark, selected: null });

test('Type badges distinguish types from values of those types', () => {
  open('map_map');
  const scene = game.scene.full ?? game.scene;
  assert.equal(scene.nodes[0].plugs.filter(q => q.outlet?.kind === 'port' && q.tag?.typeSocket === false && q.sort === 1).length, 3);
  assert.ok(scene.nodes.some(v => v.kind === 'const' && v.plugs.some(q => q.socket?.kind === 'arg' && q.sort === 1)));
  assert.ok(scene.nodes.some(v => v.plugs.some(q => q.type === 'α' && q.sort === undefined)));
  assert.match(draw(), /data-sort-badge="Type"/);
});
