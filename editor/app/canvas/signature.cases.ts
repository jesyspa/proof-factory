import assert from 'node:assert/strict';
import test from 'node:test';
import { assignLayers } from '../layers.ts';
import { show } from '../../../core/show.ts';
import { Prop, pi, variable } from '../../../core/terms.ts';
import type { Term } from '../../../core/terms.ts';
import { deferredGame, shiftFixtures } from '../game-fixture.ts';
import { K } from './geometry.ts';
import { hasSignature, readParts } from './parts.ts';
import { signatureInset, signatureTypes } from './signature.ts';

test('only exposed binders count as dependencies; variable names alone do not', () => {
  const a = variable('α'), ambient = variable('α');
  const arrow = (domain: Term, body: Term) => pi(variable('_'), domain, body);
  assert.equal(hasSignature(arrow(Prop, ambient), 1, true), false);
  assert.equal(hasSignature(arrow(Prop, pi(a, Prop, a)), 1, true), false);
  assert.equal(hasSignature(arrow(Prop, pi(a, Prop, a)), 2, true), true);
  assert.deepEqual(signatureTypes(pi(a, Prop, arrow(a, a)), 2, show), {
    direct: [[0, 1], [0, 2]], expressions: [{ text: 'Prop', ports: [0], uses: [] }],
  });
});

test('a type input’s own source feeds the value typed by it, whatever the screen order of the tags', () => {
  const shifts = shiftFixtures('fixtures/boards.json');
  const game = deferredGame(shifts);
  game.open(0, shifts[0].index.get('swap')!, true);
  assert.equal(game.place({ kind: 'const', name: 'Prod.mk' }, game.machine.nodes[0].id), undefined);
  const pair = game.scene.full!.byId.get(game.machine.nodes.at(-1)!.id)!;
  const inset = signatureInset(pair, 12, game.shift.core)!;
  const arg = (n: number) => pair.plugs.find(q => q.socket?.kind === 'arg' && q.socket.index === n)!;
  const sourceX = (q: ReturnType<typeof arg>) => (q.at.x - pair.x) / inset.unit;
  const tagX = (q: ReturnType<typeof arg>) => (q.pill!.x + K.TYPEBOX * (q.unit ?? 1) / 2 - pair.x) / inset.unit;
  for (const [value, type] of [[2, 0], [3, 1]]) {
    const w = inset.wires.find(w => w.kind === 'type' && Math.abs(w.path.at(-1)!.x - tagX(arg(value))) < 1e-6 && w.path.at(-1)!.y === 0);
    assert.ok(w, `value ${value} has a type wire`);
    assert.ok(Math.abs(w.path[0].x - sourceX(arg(type))) < 1e-6, `value ${value} takes its type from input ${type}`);
  }
});

test('a flat board keeps the input its claim mentions, and the Match on it', () => {
  const [shift] = shiftFixtures('fixtures/boards.json');
  const machine = shift.machine(shift.index.get('both_same')!);
  const { core, machines } = shift.check(shift.index.get('both_same')!, machine);
  const { analysis } = machines.at(-1)!;
  const { byId, wires } = readParts(machine, analysis, core, [], assignLayers(machine, analysis), true);
  const root = machine.nodes.find((n) => n.kind === 'machine')!, match = machine.nodes.find((n) => n.kind === 'match')!;
  assert.equal(byId.get(root.id)!.outlets.length, 1);
  assert.ok(byId.get(match.id)!.sockets.some((q) => q.key === 'scrutinee'));
  assert.ok(machine.wires.some((w) => w.to.node === match.id && wires.has(w.id)));
});

