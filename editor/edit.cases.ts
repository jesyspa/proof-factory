import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapter as load } from '../campaign/read.mjs';
import { addBlock, addPort, addWire, freshName, moveNode, removeNode, syncArms, toggleBlueprint } from './edit.ts';
import { rootOf } from './graph.ts';
import { Shift } from './level.ts';

test('a new function takes the variable name its goal uses', () => {
  const shift = new Shift(load('fixtures/boards.json'));
  const m = shift.machine(shift.index.get('forall_trans')!);
  const [id] = addBlock(m, { kind: 'lambda' }, m.nodes.find((n) => n.kind === 'machine')!.id);
  const zone = m.nodes.find((n) => n.id === id)!;
  assert.equal(zone.kind === 'lambda' && zone.ports[0].name, 'x');
});
