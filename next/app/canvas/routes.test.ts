import assert from 'node:assert/strict';
import { test } from 'node:test';
import { routeAround, wireWidth } from './routing.ts';
import { Routes } from './routes.ts';
import type { RouteRequest } from './routes.ts';
import type { Plug } from './scene.ts';

const plug = (x: number, y: number, side: 'top' | 'bottom'): Plug =>
  ({ key: `${x},${y}`, label: '', wired: true, capped: false, wireable: true, missing: false, at: { x, y }, side }) as Plug;
const room = { x: 0, y: 0, w: 1000, h: 1000 };
const request = (extra: RouteRequest['obstacles'] = []): RouteRequest => ({
  a: plug(100, 100, 'bottom'), b: plug(300, 400, 'top'), width: wireWidth('type'),
  obstacles: [{ box: { x: 150, y: 200, w: 120, h: 80 } }, ...extra], tracks: [], room,
});

test('a route is kept when nothing near it changes', () => {
  const routes = new Routes();
  routes.begin();
  const first = routes.path('w', request());
  routes.begin();
  assert.equal(routes.path('w', request([{ box: { x: 800, y: 800, w: 50, h: 50 } }])), first);
  routes.begin();
  const blocked = routes.path('w', request([{ box: { x: 90, y: 150, w: 260, h: 30 } }]));
  assert.notEqual(blocked, first);
});

test('a route cut short by its time limit is finished later with the same path', () => {
  const r = request();
  const full = routeAround(r.a, r.b, r.width, r.obstacles, r.tracks, r.room);
  const routes = new Routes();
  routes.begin(0);
  const quick = routes.path('w', request());
  assert.ok(routes.pending && quick, 'a stand-in path while the search is under way');
  while (routes.pending) { routes.begin(5); routes.path('w', request()); }
  routes.begin(0);
  assert.deepEqual(routes.path('w', request()), full);
});
