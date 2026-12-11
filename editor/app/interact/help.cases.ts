import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readManifest } from '../../../campaign/read.mjs';
import { controlGroups, helpControls } from './help.ts';

const rowsAt = (...args: Parameters<typeof helpControls>) => helpControls(...args).flatMap(({ rows }) => rows);

test('Help covers every control across the campaign and keeps controls within a topic', () => {
  const { outline, hint } = readManifest();
  type Row = (typeof controlGroups)[number][1][number];
  const met = new Set<Row>();
  outline.forEach(({ id, levels }, c) => {
    let previous = new Set<Row>();
    levels.forEach((level, i) => {
      const rows = rowsAt(outline, c, i, hint);
      const shown = new Set(rows.filter(({ status }) => status !== 'unmet').map(({ row }) => row));
      for (const row of previous) assert.ok(shown.has(row), `${id}/${level.id} dropped ${row[0]}`);
      // The opening level of a topic that needs no other marks nothing as new: there everything is.
      if (i === 0 && !outline[c].needs?.length) assert.ok(rows.every(({ status }) => status !== 'new'), `${id}/${level.id} marks a control new`);
      if (i > 0) {
        for (const { row, status } of rows) assert.equal(status === 'new', shown.has(row) && !previous.has(row), `${id}/${level.id}: ${row[0]}`);
      }
      for (const row of shown) met.add(row);
      previous = shown;
    });
  });
  for (const [, rows] of controlGroups) for (const row of rows) assert.ok(met.has(row), `${row[0]} never met`);
  const last = outline.length - 1;
  const count = (c: number, i: number) => rowsAt(outline, c, i, hint).filter(({ status }) => status !== 'unmet').length;
  assert.ok(count(0, 0) < count(0, outline[0].levels.length - 1));
  assert.ok(count(0, 0) < count(last, outline[last].levels.length - 1));
});

test('Help inherits control introductions from only the topics it needs, transitively', () => {
  const levels = [{ id: 'one', title: '1' }, { id: 'two', title: '2' }];
  const outline = [
    { id: 'a', title: 'A', levels, needs: [], controls: { blueprint: 1 } },
    { id: 'b', title: 'B', levels, needs: [], controls: { layers: 0 } },
    { id: 'c', title: 'C', levels, needs: ['a'] },
    { id: 'd', title: 'D', levels, needs: ['c'], controls: { blueprint: 0, build: 0, 'size-part': 1 } },
  ];
  const states = (i: number) => new Map(rowsAt(outline, 3, i).map(({ row, status }) => [row[0], status]));
  const first = states(0);
  assert.equal(first.get('blueprint'), 'met');
  assert.equal(first.get('layers'), 'unmet');
  assert.equal(first.get('build'), 'new');
  assert.equal(first.get('size-part'), 'unmet');
  assert.equal(states(1).get('size-part'), 'new');
});
