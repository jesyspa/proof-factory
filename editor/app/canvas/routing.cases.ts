import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Pt, Rect } from '../board.ts';
import { JOG, remember, routeAround, straighten, wireWidth } from './routing.ts';

const from = (x: number, y: number) => ({ at: { x, y }, side: 'bottom' as const });
const to = (x: number, y: number) => ({ at: { x, y }, side: 'top' as const });

function segments(path: Pt[]) {
  return path.slice(1).map((b, i) => [path[i], b] as const);
}

const enters = ([a, b]: readonly [Pt, Pt], r: Rect) =>
  Math.max(a.x, b.x) > r.x && Math.min(a.x, b.x) < r.x + r.w &&
  Math.max(a.y, b.y) > r.y && Math.min(a.y, b.y) < r.y + r.h;

test('a type wire takes the nearer gutter without needless short turns when it has room', () => {
  const zone = { x: 20, y: 30, w: 100, h: 140 };
  const a = from(100, 0), b = to(100, 200);
  const width = wireWidth('type');
  const path = routeAround(a, b, width, [{ box: zone }], [])!;
  assert.deepEqual([path.at(0), path.at(-1)], [a.at, b.at]);
  assert.ok(segments(path).every(([p, q]) => p.x === q.x || p.y === q.y));
  assert.ok(!segments(path).some(s => enters(s, { x: zone.x - width, y: zone.y - width, w: zone.w + 2 * width, h: zone.h + 2 * width })));
  assert.ok(path.every(p => p.x >= a.at.x), 'takes the nearer right gutter');
  const turns = path.filter((p, i) => {
    const before = path[i - 1], after = path[i + 1];
    return before && after && before.x !== after.x && before.y !== after.y;
  });
  assert.ok(turns.length >= 2);
  assert.ok(segments(turns).every(([p, q]) => Math.hypot(p.x - q.x, p.y - q.y) >= JOG - .5));
});

test('a wire can go around the end of a short perpendicular track in an empty gutter', () => {
  const width = wireWidth('type');
  const track = remember([{ x: 45, y: 50 }, { x: 60, y: 50 }], width, from(45, 50));
  const path = routeAround(from(50, 0), to(50, 80), width, [], track)!;
  const across = path.findIndex((p, i) => i > 0 && path[i - 1].y < 50 && p.y > 50);
  assert.ok(across > 0);
  assert.ok(path[across].x < 45 - 2 * width || path[across].x > 60 + 2 * width);
  assert.equal(path.at(-2)?.x, 50, 'enters the socket straight');
});

test('a descending wire crosses tracks rather than returning above its outlet', () => {
  const width = wireWidth('data');
  const tracks = [37, 42].flatMap(x => remember([{ x, y: 12 }, { x, y: 150 }], width, from(x, 12)));
  const a = from(145, 20), b = to(25, 115);
  const path = routeAround(a, b, width, [], tracks, { x: 0, y: 0, w: 180, h: 160 })!;
  assert.deepEqual([path.at(0), path.at(-1)], [a.at, b.at]);
  assert.ok(path.every((p, i) => !i || p.y >= path[i - 1].y));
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

test('a wire with both ends off layer 0 runs around it, mid-band, and enters from below', () => {
  const room = { x: 0, y: 0, w: 300, h: 260, floor: { x: 30, y: 100, w: 240, h: 130 } };
  const a = from(200, 60), b = { at: { x: 150, y: 220 }, side: 'bottom' as const };
  const plate = { box: { x: 140, y: 210, w: 60, h: 20 }, terminal: b };
  const path = routeAround(a, b, wireWidth('type'), [plate], [], room)!;
  assert.deepEqual([path.at(0), path.at(-1)], [a.at, b.at]);
  const { floor } = room;
  assert.ok(!segments(path.slice(0, -1)).some(s => enters(s, floor)), 'only the final lead may enter the floor');
  const approach = path.at(-2)!;
  assert.equal(approach.x, b.at.x);
  assert.ok(approach.y > floor.y + floor.h, 'approaches from the bottom gutter');
  assert.ok(path.every(p => p.y >= a.at.y), 'does not rise above its source');
});

test('a wire keeps clear of a wall it may cross', () => {
  const wall = { x: 0, y: 105, w: 200, h: 0 };
  const path = routeAround(from(20, 0), to(180, 120), wireWidth('data'), [{ box: wall }], [])!;
  for (const [i, p] of path.slice(1).entries()) {
    const q = path[i];
    if (p.y === q.y) assert.ok(Math.abs(p.y - wall.y) >= 2 + wireWidth('data') * 1.5 - 1e-6, `runs clear of the wall at y=${p.y}`);
  }
});

test('a wire crosses a rim but never runs along it', () => {
  // The straightest way runs down the rim; the walls beside it make leaving costly.
  const rim = { x: 50, y: 20, w: 0, h: 60 };
  const walls = [{ box: { x: 20, y: 20, w: 28, h: 60 } }, { box: { x: 52, y: 20, w: 28, h: 60 } }];
  const path = routeAround(from(50, 0), to(50, 100), wireWidth('data'), [...walls, { box: rim, rim: true }], [])!;
  assert.ok(path);
  for (const [i, p] of path.slice(1).entries()) {
    const q = path[i];
    if (p.x === q.x && Math.max(p.y, q.y) > rim.y && Math.min(p.y, q.y) < rim.y + rim.h) assert.ok(Math.abs(p.x - rim.x) >= 3);
  }
});

test('a wire between facing ends a short gap apart jogs inside the gap', () => {
  const a = from(76, 73), b = to(60, 89);
  const tags = [
    { box: { x: 48, y: 55, w: 61, h: 18 }, terminal: a }, { box: { x: 70, y: 67, w: 12, h: 12 }, terminal: a },
    { box: { x: 32, y: 89, w: 61, h: 18 }, terminal: b }, { box: { x: 54, y: 83, w: 12, h: 12 }, terminal: b },
  ];
  const path = routeAround(a, b, wireWidth('proof'), tags, [])!;
  assert.ok(path.every(p => p.y >= a.at.y && p.y <= b.at.y), JSON.stringify(path));
});

test('a function\'s double line leaves a gap beside another wire', () => {
  const value = { at: { x: 0, y: 40 }, side: 'right' as const };
  const track = remember([value.at, { x: 200, y: 40 }], 2.6, value);
  const level = (spread: number) => routeAround({ at: { x: 0, y: 44 }, side: 'right', spread }, { at: { x: 200, y: 44 }, side: 'left' }, 2.6, [], track)!;
  assert.ok(level(0).some(p => p.y === 44));
  assert.ok(level(3).slice(2, -2).every(p => Math.abs(p.y - 40) > 5));
});

test('straightening ends where two moves undo each other', () => {
  const a = from(261.75, 141), b = to(567.88, 168), other = from(177, 45);
  const path = [a.at, { x: 261.75, y: 147.4 }, { x: 280.88, y: 147.4 }, { x: 280.88, y: 142.9 },
    { x: 286.06, y: 142.9 }, { x: 286.06, y: 138.6 }, { x: 567.88, y: 138.6 }, b.at];
  const tag = { box: { x: 234.84, y: 127.5, w: 49.32, h: 13.5 }, terminal: a };
  const tracks = remember([{ x: 309.35, y: 144 }, { x: 286.28, y: 144 }, { x: 286.28, y: 168 }], 1.8, other);
  const out = straighten(path, a, b, 1.8, [tag], undefined, tracks);
  assert.deepEqual([out[0], out.at(-1)], [a.at, b.at]);
});
