import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChapterOutline } from '../../campaign/schema.mjs';
import { layoutMap, NODE_H, NODE_W, opensOf, rounded } from './campaign-map.ts';

const shift = (id: string, needs?: string[], track?: 'proofs'): ChapterOutline => ({ id, title: id, ...(needs ? { needs } : {}), ...(track ? { track } : {}), levels: [{ id: `${id}1`, title: 'One' }] });
// a, then b and c on a, d on b and c (and a), proof p on d and e on a, long edge from a to f.
const shifts = [shift('a', []), shift('b', ['a']), shift('c', ['a']), shift('d', ['a', 'b', 'c']), shift('p', ['d'], 'proofs'), shift('f', ['a', 'p'])];

test('the map puts shifts in columns by what they build on, and proofs in the lane below programs', () => {
  const { nodes, lanes } = layoutMap(shifts);
  assert.deepEqual(nodes.map((n) => n.column), [0, 1, 1, 2, 3, 4]);
  assert.deepEqual(lanes.map((l) => l.track), ['programs', 'proofs']);
  assert.ok(nodes[4].y > lanes[1].y && nodes[3].y + NODE_H < lanes[1].y, 'p stands in the proofs lane');
  for (const [i, n] of nodes.entries()) for (const m of nodes.slice(i + 1)) {
    assert.ok(n.x + NODE_W <= m.x || m.x + NODE_W <= n.x || n.y + NODE_H <= m.y || m.y + NODE_H <= n.y, 'no two nodes overlap');
  }
});

test('the map draws an edge only where no other edge implies it', () => {
  const { edges } = layoutMap(shifts);
  const named = edges.map((e) => `${shifts[e.from].id}>${shifts[e.to].id}`).sort();
  assert.deepEqual(named, ['a>b', 'a>c', 'b>d', 'c>d', 'd>p', 'p>f']);
});

test('a shift without needs builds on the one before it, and a campaign without proofs has one lane', () => {
  const chain = layoutMap([shift('a'), shift('b'), shift('c')]);
  assert.deepEqual(chain.nodes.map((n) => n.column), [0, 1, 2]);
  assert.equal(chain.lanes.length, 1);
});

test('a long edge runs through a gap between rows rather than through a shift', () => {
  const long = [shift('a', []), shift('b', ['a']), shift('c', ['b']), shift('d', ['c']), shift('x', []), shift('z', ['d', 'x'])];
  const { nodes, edges } = layoutMap(long);
  const edge = edges.find((e) => e.from === 4 && e.to === 5)!;
  const points = [...edge.path.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
  assert.ok(points.length > 3);
  for (const [i, [x, y]] of points.entries().drop(1)) {
    const [px, py] = points[i - 1];
    if (py !== y) continue;
    for (const n of nodes.filter((m) => m.column > nodes[4].column && m.column < nodes[5].column)) {
      const crosses = Math.min(x, px) < n.x + NODE_W && Math.max(x, px) > n.x && y > n.y && y < n.y + NODE_H;
      assert.equal(crosses, false, `the edge passes through shift ${n.c}`);
    }
  }
});

test('the shifts a shift opens are those that list it among their needs', () => {
  assert.deepEqual(opensOf(shifts, 0), [1, 2, 3, 5]);
  assert.deepEqual(opensOf(shifts, 3), [4]);
});

test('rounded paths round corners and drop points on a straight run', () => {
  assert.equal(rounded([[0, 0], [10, 0], [20, 0]]), 'M0 0L20 0');
  assert.match(rounded([[0, 0], [20, 0], [20, 20]]), /^M0 0L13 0Q20 0 20 7L20 20$/);
});

test('edges keep clear of the lane borders, and the edges leaving one shift share their upright run', () => {
  const long = [shift('a', []), shift('b', ['a']), shift('c', ['b']), shift('d', ['c']), shift('x', []), shift('z', ['d', 'x']), shift('p', ['a', 'x'], 'proofs'), shift('q', ['p', 'z'], 'proofs')];
  const { lanes, edges } = layoutMap(long);
  for (const e of edges) {
    const points = [...e.path.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
    for (const [i, [x, y]] of points.entries().drop(1)) {
      if (points[i - 1][1] !== y || points[i - 1][0] === x) continue;
      for (const l of lanes) for (const border of [l.y, l.y + l.height]) assert.ok(Math.abs(y - border) >= 12, `edge ${e.from}>${e.to} runs at ${y}, on a border at ${border}`);
    }
  }
  const fan = layoutMap([shift('a', []), shift('b', ['a']), shift('c', ['a'])]).edges;
  const uprights = fan.map((e) => [...e.path.matchAll(/M[\d.]+ [\d.]+L([\d.]+)/g)][0]?.[1]);
  assert.equal(uprights[0], uprights[1]);
});
