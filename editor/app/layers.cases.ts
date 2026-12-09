import assert from 'node:assert/strict';
import test from 'node:test';
import { addWire } from '../edit.ts';
import { samePort } from '../graph.ts';
import type { End, Outlet, Socket } from '../graph.ts';
import { assignLayers, MAX_LAYER, portLayer, wireFault } from './layers.ts';
import { paletteItems } from './interact/palette.ts';
import { deferredGame, layered, shiftFixtures } from './game-fixture.ts';
import { gameProblems } from './problem-list.ts';
import type { Storage } from './state.ts';

const out = (node: string): End<Outlet> => ({ node, port: { kind: 'out' } });
const into = (node: string, index: number): End<Socket> => ({ node, port: { kind: 'arg', index } });

test('a value wired into a type socket gives no new layer', () => {
  const shifts = layered(shiftFixtures('fixtures/boards.json'));
  const game = deferredGame(shifts);
  game.open(0, shifts[0].index.get('compose')!, true);
  const root = game.machine.nodes.find(n => n.kind === 'machine')!;
  const h = { node: root.id, port: { kind: 'port', port: root.ports.at(-1)!.id } } as const;
  game.place({ kind: 'const', name: 'Classical.em' }, root.id);
  const claim = into(game.machine.nodes.at(-1)!.id, 0);
  const before = portLayer(game.layers, h.node, h.port);
  assert.equal(game.wire(h, claim), undefined);
  assert.equal(portLayer(game.layers, h.node, h.port), before);
  assert.equal(game.analysis.errors.filter(e => e.at.kind === 'wire').length, 1);
});

test('an input above its block\'s layer stands right before the input it types', () => {
  const shifts = shiftFixtures('fixtures/boards.json');
  const game = deferredGame(shifts);
  game.open(0, shifts[0].index.get('swap')!, true);
  const template = paletteItems(game).flatMap(s => s.items).find(i => i.key === 'const:Prod.mk')!.template!;
  assert.equal(game.place(template, game.machine.nodes[0].id), undefined);
  const pair = game.scene.full!.byId.get(game.machine.nodes.at(-1)!.id)!;
  const tags = pair.plugs.filter(q => q.side === 'top').toSorted((a, b) => a.pill!.x - b.pill!.x);
  assert.deepEqual(tags.map(q => q.layer - pair.layer), [1, 0, 1, 0]);
  for (const i of [0, 2]) assert.ok(tags[i + 1].pill!.x - (tags[i].pill!.x + tags[i].pill!.w) < 16);
});

test("the player's blocks on layer 1 stand between the statement and the floor", () => {
  const under = (shift: string, job: string, edit: (game: ReturnType<typeof deferredGame>, root: string) => string) => {
    const shifts = layered(shiftFixtures(shift));
    const game = deferredGame(shifts);
    game.open(0, shifts[0].index.get(job)!, true);
    const root = game.machine.nodes.find(n => n.kind === 'machine')!.id;
    const id = edit(game, root);
    const scene = game.scene.full!, mine = scene.byId.get(id)!;
    const said = game.machine.nodes.filter(n => 'zone' in n && n.zone === root && n.locked)
      .map(n => scene.byId.get(n.id)!).filter(v => v.layer === 1);
    assert.equal(mine.layer, 1);
    assert.ok(said.length && said.every(v => v.y + v.h < mine.y), `${job}: below the statement`);
    assert.ok(mine.y + mine.h < scene.nodes[0].y + game.presentation.floors[root].y, `${job}: above the floor`);
  };
  // A block the job starts with.
  under('fixtures/boards.json', 'succ_congr', game => game.machine.nodes.find(n => n.kind === 'const' && n.name === 'Nat.succ' && !n.locked)!.id);
  // One that a wire takes up from the floor.
  under('fixtures/boards.json', 'some_number', (game, root) => {
    const items = () => paletteItems(game).flatMap(s => s.items);
    assert.equal(game.place(items().find(i => i.key === 'const:Exists.intro')!.template!, root), undefined);
    const example = game.machine.nodes.at(-1)!.id;
    assert.equal(game.place({ kind: 'const', name: '0' }, root), undefined);
    const zero = game.machine.nodes.at(-1)!.id;
    assert.equal(game.wire({ node: zero, port: { kind: 'out' } }, into(example, 2)), undefined);
    return zero;
  });
});
