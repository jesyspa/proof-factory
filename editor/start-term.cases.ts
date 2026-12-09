import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatChapter } from '../campaign/format.mjs';
import { parseChapter } from '../campaign/schema.mjs';
import { deferredGame } from './app/game-fixture.ts';
import { elementOf, findElement, opened, shape, startOf } from './start-term.ts';
import type { Start } from './start-term.ts';

// Two jobs with no constants, so that opening one builds nothing else.
const allows = { constants: [], match: false, self: false, blueprint: true, build: true, lambda: true };
const job = (id: string, statement: string, solution: string) => ({ id, title: id, kind: 'theorem' as const, statement, solution, allows });
const chapter = parseChapter({ id: 'boards', title: 'Boards', intro: 'Boards.', levels: [
  job('apply', '(p q : Prop) (hp : p) (h : p → q) : q', 'h hp'),
  job('zone', '(p q : Prop) (hq : p → q) (h : (p → q) → q) : q', 'h (fun hp => hq hp)'),
] }, 'boards');

test('an edited starting board is written as a term that gives the same machine', () => {
  const id = 'apply';
  const game = opened(chapter, id, {}, deferredGame);
  const root = game.machine.nodes[0];
  assert.ok(root.kind === 'machine');
  assert.deepEqual(startOf(chapter, id, game), {}, 'an untouched board keeps what was authored');
  // A Build of the machine input, left loose: a detached term.
  const input = root.ports.find((p) => p.name === 'h')!;
  game.applyFunction({ node: root.id, port: { kind: 'port', port: input.id } }, root.id, { x: 0, y: 0 });
  assert.deepEqual(startOf(chapter, id, game), { start: { detached: 'h _' } });
  // Wired to the output it is the start itself, and a block beside it is a starting block.
  const build = game.machine.nodes.find((n) => n.kind === 'build' && !n.locked)!;
  game.wire({ node: build.id, port: { kind: 'out' } }, { node: root.id, port: { kind: 'result' } });
  game.place({ kind: 'build' }, root.id);
  const written = startOf(chapter, id, game) as Start;
  assert.deepEqual(written, { startingBlocks: [{ kind: 'built', x: 0, y: 0 }], start: 'h _' });

  const saved = parseChapter(JSON.parse(formatChapter({ ...chapter, levels: chapter.levels.map((l) => l.id === id ? { ...l, ...written } : l) })), 'saved');
  assert.equal(shape(opened(saved, id, written, deferredGame)), shape(game));
});

test('a board comment finds its element again after the board is laid out afresh', () => {
  const start = { start: 'h (fun (hp : p) => hq _)' };
  const game = opened(chapter, 'zone', start, deferredGame);
  const zone = game.machine.nodes.find((n) => n.kind === 'lambda')!;
  const inner = game.machine.nodes.find((n) => 'zone' in n && n.zone === zone.id && n.kind === 'build')!;
  const root = game.machine.nodes[0];
  const pins = [elementOf(game.machine, zone.id), elementOf(game.machine, inner.id), elementOf(game.machine, root.id, { kind: 'result' })];
  assert.deepEqual(pins, [{ zone: 'hp' }, { block: 'result/arg:0/result' }, { port: 'output' }]);
  game.arrange();
  const again = opened(chapter, 'zone', start, deferredGame);
  for (const [machine, ids] of [[game.machine, [zone.id, inner.id, root.id]], [again.machine, undefined]] as const) {
    const found: NonNullable<ReturnType<typeof findElement>>[] = pins.map((pin) => findElement(machine, pin)!);
    if (ids) assert.deepEqual(found.map((f) => f.node), ids);
    assert.deepEqual(found.map((f) => machine.nodes.find((n) => n.id === f.node)!.kind), ['lambda', 'build', 'machine']);
  }
  assert.equal(findElement(game.machine, { block: 'result/arg:7' }), undefined);
});

test('a board no term can say is written as wired starting blocks that give the same machine', () => {
  const built = (id: string, inputs: Record<string, string>, delivers?: boolean) =>
    ({ kind: 'built' as const, id, inputs, ...(delivers ? { delivers } : {}), x: 0, y: 0 });
  const shapes: Record<string, [string, NonNullable<Start['startingBlocks']>]> = {
    'a shared block': ['apply', [built('a', { fn: '@h' }), built('b', { fn: '@h', 'arg:0': 'a' }), built('c', { fn: '@h', 'arg:0': 'a' })]],
    'several loose trees': ['apply', [built('a', { fn: '@h' }), built('b', { fn: '@h', 'arg:0': '@hp' })]],
    'a wire into a zone from outside': ['zone', [
      built('a', { fn: '@h', 'arg:0': 'b' }, true),
      { kind: 'lambda', id: 'b', ports: ['hp'], abstract: { 'gap:0': 'hp' }, inputs: { 'type:0': '@p', result: 'c' }, x: 0, y: 0 },
      built('c', { fn: '@hq' }),
    ]],
  };
  for (const [name, [id, startingBlocks]] of Object.entries(shapes)) {
    const game = opened(chapter, id, { startingBlocks }, deferredGame);
    const written = startOf(chapter, id, game) as Start;
    assert.ok(written.startingBlocks?.every((b) => 'id' in b), name);
    const saved = parseChapter(JSON.parse(formatChapter({ ...chapter, levels: chapter.levels.map((l) => l.id === id ? { ...l, ...written } : l) })), 'saved');
    assert.equal(shape(opened(saved, id, written, deferredGame)), shape(game), name);
  }
});

test('a function zone in a function zone is nested on the board, and a two-input zone is not', () => {
  const curry = parseChapter({ id: 'curry', title: 'Curry', intro: 'Curry.', levels: [
    job('flat', '(p q r : Prop) (h : p ∧ q → r) : p → q → r', 'fun hp hq => h (And.intro hp hq)'),
    job('nest', '(p q r : Prop) (h : p ∧ q → r) : p → q → r', 'fun hp => fun hq => h (And.intro hp hq)'),
  ].map((l) => ({ ...l, allows: { ...allows, constants: ['And.intro'] } })) }, 'curry');
  const zones = (id: string, start: string) => opened(curry, id, { start }, deferredGame).machine.nodes.filter((n) => n.kind === 'lambda');
  const [two] = zones('flat', 'fun hp hq => _');
  assert.deepEqual(zones('flat', 'fun hp hq => _').map((z) => z.kind === 'lambda' && z.ports.length), [2]);
  assert.ok(two.kind === 'lambda' && two.blueprint);
  const nested = zones('nest', 'fun hp => fun hq => _');
  assert.deepEqual(nested.map((z) => z.kind === 'lambda' && z.ports.map((p) => p.name)), [['hp'], ['hq']]);
  assert.equal(nested[1].zone, nested[0].id);
  // A player's nested zones are written back as nested, and open as they were built.
  const game = opened(curry, 'nest', { start: 'fun hp => _' }, deferredGame);
  const outer = game.machine.nodes.find((n) => n.kind === 'lambda')!;
  assert.equal(game.place({ kind: 'lambda', blueprint: true }, outer.id, { x: 0, y: 0 }), undefined);
  const inner = game.machine.nodes.find((n) => n.kind === 'lambda' && n.id !== outer.id)!;
  game.wire({ node: inner.id, port: { kind: 'out' } }, { node: outer.id, port: { kind: 'result' } });
  const written = startOf(curry, 'nest', game) as Start;
  assert.match(JSON.stringify(written), /fun hp => fun \w+ => _/);
  assert.equal(shape(opened(curry, 'nest', written, deferredGame)), shape(game));
});
