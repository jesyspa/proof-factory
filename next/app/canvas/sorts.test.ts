import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapters } from '../../../campaign/read.mjs';
import { Game, loadShifts } from '../state.ts';
import { renderScene } from './render.ts';
import { plugOf } from './scene.ts';
import { PALETTES } from './theme.ts';

const game = new Game(loadShifts(readChapters()), null, 'main', 0).resume();
function open(id: string) {
  const chapter = game.outline.findIndex(s => s.levels.some(l => l.id === id));
  game.open(chapter, game.outline[chapter].levels.findIndex(l => l.id === id), true);
}
const draw = () => renderScene(game.scene, 1, { P: PALETTES.dark, selected: null });

test('given sort annotations fold into badges without altering the machine', () => {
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
  assert.match(draw(), /data-sort-badge="Prop"/);

  const editable = structuredClone(game.machine);
  editable.wires.find(w => w.id === wires[0].id)!.locked = false;
  game.load(editable);
  game.refineRoutes();
  const visible = game.scene.full ?? game.scene;
  assert.ok(visible.byId.has(wires[0].from.node));
  assert.ok(visible.wires.some(v => v.wire.id === wires[0].id));
  assert.match(draw(), /data-sort-badge="Type"/); // Prop itself has type Type.
});

test('Type badges distinguish types from values of those types', () => {
  open('map_map');
  const scene = game.scene.full ?? game.scene;
  assert.equal(scene.nodes[0].plugs.filter(q => q.outlet?.kind === 'port' && q.tag?.typeSocket === false && q.sort === 1).length, 3);
  assert.ok(scene.nodes.some(v => v.kind === 'const' && v.plugs.some(q => q.socket?.kind === 'arg' && q.sort === 1)));
  assert.ok(scene.nodes.some(v => v.plugs.some(q => q.type === 'α' && q.sort === undefined)));
  assert.match(draw(), /data-sort-badge="Type"/);
});
