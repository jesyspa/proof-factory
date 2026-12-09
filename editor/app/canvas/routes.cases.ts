import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Pt } from '../board.ts';
import { remember, routeAround, wireWidth } from './routing.ts';
import { Routes } from './routes.ts';
import type { RouteRequest } from './routes.ts';
import type { Plug } from './scene.ts';

const plug = (x: number, y: number, side: 'top' | 'bottom') => ({ at: { x, y }, side }) as Plug;
const room = { x: 0, y: 0, w: 1000, h: 1000 };
const obstacle = { box: { x: 150, y: 200, w: 120, h: 80 } };
const request = (id = 'w', obstacles = [obstacle]): RouteRequest => ({
  id, connection: id, a: plug(100, 100, 'bottom'), b: plug(300, 400, 'top'), width: wireWidth('type'),
  obstacles, room, fallback: () => { throw new Error('test route should fit'); },
});

test('removing a nearby obstacle does not replace a clear path with a cheaper one', () => {
  const routes = new Routes();
  routes.update([request('w', [{ box: { x: 90, y: 200, w: 60, h: 80 } }])]);
  const first = routes.path('w');
  const clear = request('w', []);
  assert.notDeepEqual(routeAround(clear.a, clear.b, clear.width, [], [], room), first);
  routes.update([clear]);
  assert.equal(routes.path('w'), first);
});

test('a room expansion keeps the path, but an obstacle across its lead blocks it', () => {
  const routes = new Routes();
  routes.update([request()]);
  const first = routes.path('w');
  routes.update([{ ...request(), room: { ...room, w: 1300 } }]);
  assert.equal(routes.path('w'), first);
  routes.update([request('w', [obstacle, { box: { x: 90, y: 150, w: 260, h: 30 } }])]);
  assert.notDeepEqual(routes.path('w'), first);
});

test('a new wire waits for its final route and routes around already settled tracks', () => {
  const routes = new Routes();
  const old = request();
  routes.update([old]);
  const first = routes.path('w')!;
  const added = { ...request('new'), a: plug(101, 100, 'bottom'), b: plug(301, 400, 'top') };
  routes.update([added, old], 0);
  assert.equal(routes.path('w'), first);
  assert.equal(routes.path('new'), undefined);
  assert.equal(routes.pending, true);
  routes.refine(Infinity);
  assert.equal(routes.pending, false);
  assert.equal(routes.path('w'), first);
  assert.deepEqual(routes.path('new'), routeAround(added.a, added.b, added.width, added.obstacles, remember(first, old.width, old.a), room));
});

const openRoomWire = (id: string, a: Plug, b: Plug) => ({
  ...request(id, []), a, b, room: { x: 0, y: 0, w: 150, h: 150 },
});

function checkBatchDetour(first: RouteRequest, second: RouteRequest, unchanged: string) {
  const crossing = (p: Pt[], q: Pt[]) => {
    const other = remember(q, second.width, second.a);
    return remember(p, first.width, first.a).some(a => other.some(b =>
      a.axis !== b.axis && a.lo < b.lane && b.lane < a.hi && b.lo < a.lane && a.lane < b.hi));
  };
  const edit = new Routes();
  edit.update([first]);
  const settled = edit.path(first.id)!;
  edit.update([first, second]);
  assert.equal(edit.path(first.id), settled);
  assert.ok(crossing(settled, edit.path(second.id)!));

  const batch = new Routes();
  batch.update([first, second]);
  assert.deepEqual(batch.path(unchanged), edit.path(unchanged));
  assert.ok(!crossing(batch.path(first.id)!, batch.path(second.id)!));
}

test('a batch can detour an earlier wire that could not see a later wire', () => {
  checkBatchDetour(
    openRoomWire('first', plug(70, 10, 'bottom'), plug(100, 100, 'top')),
    openRoomWire('second', plug(130, 30, 'bottom'), plug(50, 80, 'top')),
    'second',
  );
});

test('a batch can detour a later wire that took a shortcut across an earlier wire', () => {
  checkBatchDetour(
    openRoomWire('first', plug(70, 10, 'bottom'), plug(70, 140, 'top')),
    openRoomWire('second', plug(130, 30, 'bottom'), plug(10, 80, 'top')),
    'first',
  );
});

test("a function's wire and a value wire into one block do not cross beside its ports", () => {
  const spot = (x: number, y: number, side: 'top' | 'bottom' | 'left', spread = 0) => ({ at: { x, y }, side, spread }) as Plug;
  const box = { box: { x: 713, y: 580, w: 164, h: 56 } };
  const common = { obstacles: [box, { box: { x: 765, y: 553, w: 80, h: 27 } }], room: { x: 400, y: 0, w: 600, h: 800 }, fallback: () => { throw new Error('test route should fit'); } };
  const value: RouteRequest = { id: 'v', connection: 'v', a: spot(467, 60, 'bottom'), b: spot(795, 540, 'top'), width: wireWidth('data'), ...common };
  const fn: RouteRequest = { id: 'f', connection: 'f', a: spot(827, 430, 'bottom', 3), b: spot(698, 607, 'left', 3), width: wireWidth('data') + 3, ...common };
  const routes = new Routes();
  routes.update([value, fn]);
  routes.refine(Infinity);
  const crosses = remember(routes.path('v')!, value.width, value.a).some(a => remember(routes.path('f')!, fn.width, fn.a).some(b =>
    a.axis !== b.axis && a.lo < b.lane && b.lane < a.hi && b.lo < a.lane && a.lane < b.hi));
  assert.ok(!crosses);
});
