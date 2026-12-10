import assert from 'node:assert/strict';
import test from 'node:test';
import { shiftFixtures } from '../game-fixture.ts';
import { makeBoard } from '../board.ts';
import { assignLayers } from '../layers.ts';
import { readParts } from './parts.ts';

const [shift] = shiftFixtures('fixtures/boards.json');

// The plugs of the board's block for `name`: its inputs, then its output.
function block(statement: string, term: string | { detached: string }, name: string, flat = false) {
  const { machine, result } = shift.sceneBoard(0, { upper: true, statement, term });
  const { analysis, problems } = result.machines.at(-1)!;
  const layers = assignLayers(machine, analysis, makeBoard(machine).presentation.layers);
  const part = [...readParts(machine, analysis, result.core, problems, layers, flat).byId.values()]
    .find((p) => p.node.kind === 'const' && p.node.name === name)!;
  return { inputs: part.sockets, out: part.outlets[0] };
}
// The names of the block's inputs that show on their sockets.
const named = (b: ReturnType<typeof block>) => b.inputs.flatMap((q) => q.showName ? [q.label] : []);
const words = (type: string | undefined): string[] => type!.match(/[^\s()→×=]+/g) ?? [];

test('a block writes its labels with the values the board names, and shows none of its own names', () => {
  const b = block('(α β : Type) (a : α) (b : β) : β × α', 'Prod.mk b a', 'Prod.mk');
  assert.deepEqual(named(b), []);
  assert.deepEqual(words(b.out.type), ['β', 'α']);
});

test('an input given a value without a name keeps the block\'s name, shown on its socket', () => {
  const b = block('(α : Type) (f : α → α) (b : α) : f b = f b', 'Eq.refl (f b)', 'Eq.refl');
  assert.deepEqual(named(b), ['a']);
  assert.deepEqual(words(b.out.type), ['a', 'a']);
});

test('a block nothing says anything about writes its own names, not unknowns', () => {
  const b = block('(α : Type) : α → α', { detached: 'Prod.mk _ _' }, 'Prod.mk');
  assert.deepEqual(named(b), ['α′', 'β']);
  assert.deepEqual(words(b.out.type), ['α′', 'β']);
  assert.ok(b.inputs.every((q) => !q.type!.includes('?')));
});

test('a flat board writes out an input whose socket it leaves out, even a value without a name', () => {
  const b = block('(a b : Nat) (h : a = b) : Nat.succ a = Nat.succ b', 'congrArg (fun x => Nat.succ (Nat.succ x)) h', 'congrArg', true);
  assert.deepEqual(named(b), []);
  assert.ok(!words(b.out.type).includes('f'));
});
