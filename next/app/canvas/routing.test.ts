import assert from 'node:assert/strict';
import { test } from 'node:test';
import { remember, routeAround, wireWidth } from './routing.ts';

const from = (x: number, y: number) => ({ at: { x, y }, side: 'bottom' as const });
const to = (x: number, y: number) => ({ at: { x, y }, side: 'top' as const });

test('a type wire takes the gutter around a zone it does not enter', () => {
  const zone = { x: 20, y: 30, w: 100, h: 140 };
  const a = from(100, 0), b = to(100, 200);
  const path = routeAround(a, b, wireWidth('type'), [{ box: zone }], [])!;
  assert.deepEqual([path.at(0), path.at(-1)], [a.at, b.at]);
  const side = path.find((p, i) => i && p.y >= 170 && path[i - 1].y <= 30);
  assert.ok(side && side.x >= 124 && side.x < 130, 'takes the adjacent right-hand gutter');
});

test('parallel paths leave more clearance beside thicker pipes', () => {
  const a = from(0, 0), b = to(150, 100);
  const lane = (kind: 'type' | 'proof') => {
    const width = wireWidth(kind);
    const tracks = remember([{ x: -30, y: 85 }, { x: 180, y: 85 }], width, from(-30, 85));
    const path = routeAround(a, b, width, [], tracks)!;
    return path.find((p, i) => i && p.y === path[i - 1].y && p.x === 150)!.y;
  };
  assert.ok(85 - lane('type') >= 5);
  assert.ok(lane('type') - lane('proof') >= 6);
});
