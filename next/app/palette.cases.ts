import assert from 'node:assert/strict';
import test from 'node:test';
import { controlSelector, controlUses, pendingHighlights } from './interact/first-use.ts';
import { paletteItems, shortcutItem } from './interact/palette.ts';
import { deferredGame, shiftFixtures } from './game-fixture.ts';
import type { Game } from './state.ts';

const files = ['inductive.json', 'implication.json', 'functors-monads.json'];
const shifts = shiftFixtures(...files);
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
  assert.deepEqual(sections.map((s) => [s.title, !!s.family]).slice(0, 3), [['Blocks', false], ['Nat', true], ['Even', true]]);
  assert.deepEqual(sections[0].items.map((i) => i.key), ['const:double', 'const:congrArg', 'number']);
  const shortcuts = sections.flatMap((s) => s.items).map((i) => i.shortcut);
  assert.deepEqual(shortcuts.slice(0, 3), ['Shift+1', 'Shift+2', '5']);
});

test('a tool has the same digit in every job and constants take Shift+digits', () => {
  const keys = (file: string, id: string) => Object.fromEntries(paletteItems(open(file, id)).flatMap((s) => s.items).filter((i) => !i.key.startsWith('const:')).map((i) => [i.key, i.shortcut]));
  const seen = new Map<string, string | undefined>();
  for (const [f, id] of [['inductive.json', 'even_half'], ['implication.json', 'chain'], ['functors-monads.json', 'chain_again']])
    for (const [k, v] of Object.entries(keys(f, id))) { assert.ok(!seen.has(k) || seen.get(k) === v, k); seen.set(k, v); }
  assert.equal(seen.get('build'), '1');
  const sections = paletteItems(open('inductive.json', 'even_half'));
  const items = sections.flatMap((s) => s.items);
  assert.equal(shortcutItem(sections, { key: '@', code: 'Digit2', shiftKey: true }), items[1]);
  assert.equal(shortcutItem(sections, { key: '5', code: 'Digit5', shiftKey: false }), items.find((i) => i.key === 'number'));
  assert.equal(shortcutItem(sections, { key: 'p', code: 'KeyP', shiftKey: false }), undefined);
});

test('a highlighted block stays lit until the player places one more than the job starts with', () => {
  const game = open('implication.json', 'chain');
  assert.deepEqual(pending(game), ['built']);
  game.place({ kind: 'build' }, root(game));
  assert.deepEqual(pending(game), []);
});

test('Number counts numerals, and Add input counts the λ zone\'s extra inputs', () => {
  const double = open('inductive.json', 'double');
  assert.deepEqual(pending(double), ['number']);
  double.place({ kind: 'const', name: '3' }, root(double));
  assert.deepEqual(pending(double), []);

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

test('each highlight names its page control', () => {
  assert.match(controlSelector('built'), /\[data-palette="build"\]/);
  assert.match(controlSelector('True.intro'), /\[data-palette="const:True\.intro"\]/);
  assert.match(controlSelector('up'), /\[data-control="up"\]/);
  assert.match(controlSelector('input'), /\[data-addport\]/);
  assert.match(controlSelector('blueprint'), /\[data-control="blueprint"\]/);
});
