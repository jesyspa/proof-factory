import assert from 'node:assert/strict';
import test from 'node:test';
import type { Node, Socket } from '../graph.ts';
import type { NodeView, Pt, Rect, Row, Scene, WireView } from './layout.ts';
import { backPort, frontPort } from './ports.ts';
import { routeWires } from './routing.ts';
import { ENCLOSURE } from './render/walls.ts';

function view(node: Node, rect: Rect, deck = 0): NodeView {
  return { ...rect, id: node.id, node, deck, depth: 0, title: '', kind: node.kind, isZone: node.kind === 'machine', rows: [], right: [], terraces: [], blueprint: false, locked: false, unused: false, min: rect };
}

const hall = () => {
  const v = view({ id: 'hall', kind: 'machine', ports: [] }, { x: 0, y: 0, w: 1000, h: 1000 });
  v.interior = { x: 12, y: 44, w: 976, h: 920 };
  return v;
};

const block = (id: string, x: number, y: number, deck = 0) => view({ id, kind: 'const', name: id, zone: 'hall' }, { x, y, w: 120, h: 80 }, deck);

function inlet(v: NodeView, socket: Socket, at: Pt, side = false): Row {
  const key = socket.kind === 'arg' ? `arg:${socket.index}` : socket.kind;
  const r: Row = { key, socket, at, label: '', enter: side ? 'right' : 'down', ...(side ? {} : { port: backPort(at.x, at.y, 'Nat') }), deck: v.deck, wired: true, capped: false, missing: false };
  (v.isZone ? v.right : v.rows).push(r);
  return r;
}

function outlet(v: NodeView, at: Pt, side = false): void {
  v.out = { at, exit: side ? 'right' : 'down', outlet: { kind: 'out' }, deck: v.deck, ...(side ? {} : { port: frontPort(at.x, at.y, 'Nat') }) };
}

function wire(from: NodeView, to: NodeView, row: Row): WireView {
  return { wire: { id: `${from.id}-${to.id}`, from: { node: from.id, port: { kind: 'out' } }, to: { node: to.id, port: row.socket! } }, from: from.out!.at, to: row.at, path: [], deck: from.deck, carries: 'data', docked: false, locked: false };
}

function routeAll(nodes: NodeView[], wires: WireView[]): void {
  const s: Scene = { nodes, byId: new Map(nodes.map((v) => [v.id, v])), wires, w: 1000, h: 1000, decks: { node: new Map(), port: new Map(), max: 1 }, mode: 'terraces', fields: [], errors: [] };
  routeWires(s, new Map(nodes.map((v) => [v.id, v.node])));
}

function route(nodes: NodeView[], from: NodeView, to: NodeView, row: Row): Pt[] {
  const w = wire(from, to, row);
  routeAll(nodes, [w]);
  return w.path;
}

const avoids = (path: Pt[], r: Rect, gap: number) => path.slice(1).every((q, i) => {
  const p = path[i];
  return Math.max(p.x, q.x) <= r.x - gap || Math.min(p.x, q.x) >= r.x + r.w + gap ||
    Math.max(p.y, q.y) <= r.y - gap || Math.min(p.y, q.y) >= r.y + r.h + gap;
});

test('a wire clears an unrelated hood on another deck and turns outside its own hood', () => {
  const root = hall(), a = block('source', 120, 110), b = block('target', 640, 500);
  const upper = block('upper', 400, 500, 1);
  const hood = inlet(upper, { kind: 'arg', index: 0 }, { x: 470, y: 500 }).port!.top;
  outlet(a, { x: 190, y: 201 });
  const socket = inlet(b, { kind: 'arg', index: 0 }, { x: 710, y: 500 });
  const path = route([root, a, b, upper], a, b, socket);
  assert.ok(avoids(path, hood, 8), JSON.stringify(path));
  assert.equal(path[1].x, a.out!.at.x);
  assert.ok(path[1].y >= a.out!.at.y + 26);
  assert.equal(path.at(-2)!.x, socket.at.x);
  assert.ok(path.at(-2)!.y <= socket.port!.top.y - 26);
});

test('offset ports in a short gap connect without doubling back', () => {
  const root = hall(), a = block('source', 120, 110), b = block('target', 175, 270);
  outlet(a, { x: 190, y: 201 });
  const socket = inlet(b, { kind: 'arg', index: 0 }, { x: 245, y: 270 });
  const path = route([root, a, b], a, b, socket);
  assert.ok(path.slice(1).every((p, i) => p.y >= path[i].y), JSON.stringify(path));
});

test('side leads point right even when the target is to the left', () => {
  const root = hall(), a = block('source', 500, 200), b = block('target', 230, 380);
  outlet(a, { x: 620, y: 240 }, true);
  const socket = inlet(b, { kind: 'fn' }, { x: 230, y: 402 }, true);
  const path = route([root, a, b], a, b, socket);
  assert.equal(path[1].y, a.out!.at.y);
  assert.ok(path[1].x >= a.out!.at.x + 26);
  assert.equal(path.at(-2)!.y, socket.at.y);
  assert.ok(path.at(-2)!.x <= socket.at.x - 26);
});

test('a side inlet near the hall wall shortens the lead without routing out of bounds', () => {
  const root = hall(), a = block('source', 380, 140), b = block('target', 20, 550);
  outlet(a, { x: 450, y: 231 });
  const socket = inlet(b, { kind: 'fn' }, { x: 20, y: 572 }, true);
  const path = route([root, a, b], a, b, socket);
  assert.ok(path.every((p) => p.x >= root.x), JSON.stringify(path));
  assert.equal(path.at(-2)!.y, socket.at.y);
  assert.ok(path.at(-2)!.x <= socket.at.x - 16);
});

test('a result wire takes its long cross-hall run near the bottom wall', () => {
  const root = hall(), a = block('source', 12, 340);
  outlet(a, { x: 65, y: 431 });
  const socket = inlet(root, { kind: 'result' }, { x: 700, y: 964 });
  const path = route([root, a], a, root, socket);
  const longRun = path.slice(1).find((q, i) => q.y === path[i].y && Math.abs(q.x - path[i].x) > 500);
  assert.ok(longRun && longRun.y >= 864, JSON.stringify(path));
});

function sidesOnly(path: Pt[], zone: NodeView, extra = 0): void {
  const floor = zone.interior!, x = zone.x - extra, w = zone.w + 2 * extra;
  assert.ok(avoids(path, { x, y: zone.y - extra, w, h: floor.y - zone.y + extra }, 0), JSON.stringify(path));
  const crossings = path.slice(1).filter((q, i) => {
    const p = path[i];
    return [x, x + w].some((wall) => (p.x < wall && q.x >= wall) || (p.x > wall && q.x <= wall)) &&
      q.y === p.y && p.y > floor.y && p.y < floor.y + floor.h;
  });
  assert.equal(crossings.length, 1, JSON.stringify(path));
}

test('imports into one blueprint cross its side wall once and keep separate gutters', () => {
  const root = hall(), a = block('a', 250, 12), b = block('b', 420, 12);
  const zone = view({ id: 'lambda', kind: 'lambda', zone: root.id, ports: [] }, { x: 240, y: 180, w: 260, h: 600 });
  zone.isZone = zone.blueprint = true;
  zone.interior = { x: 252, y: 224, w: 236, h: 520 };
  const c = block('c', 260, 340), d = block('d', 260, 550);
  c.node = { id: c.id, kind: 'build', zone: zone.id };
  d.node = { id: d.id, kind: 'build', zone: zone.id };
  outlet(a, { x: 310, y: 103 });
  outlet(b, { x: 480, y: 103 });
  const near = wire(a, c, inlet(c, { kind: 'fn' }, { x: 260, y: 362 }, true));
  const far = wire(b, d, inlet(d, { kind: 'fn' }, { x: 260, y: 572 }, true));
  routeAll([root, a, b, zone, c, d], [far, near]);
  sidesOnly(near.path, zone, ENCLOSURE);
  sidesOnly(far.path, zone, ENCLOSURE);
  for (const [i, p] of near.path.slice(0, -1).entries()) {
    const q = near.path[i + 1];
    const bounds = { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.abs(p.x - q.x), h: Math.abs(p.y - q.y) };
    assert.ok(avoids(far.path, bounds, 1), JSON.stringify([near.path, far.path]));
  }
  const gutters = [near, far].map(({ path }) => path.slice(1).find((q, i) => q.x === path[i].x && path[i].y < zone.y && q.y > 340 && q.x < zone.x));
  assert.ok(gutters[0] && gutters[1] && Math.abs(gutters[0].x - gutters[1].x) >= 13, JSON.stringify([near.path, far.path]));
});

test('a wire imported into an arm avoids both the Match dispatch band and the arm header', () => {
  const root = hall(), a = block('a', 250, 12);
  const match = view({ id: 'match', kind: 'match', zone: root.id }, { x: 180, y: 190, w: 410, h: 440 });
  match.interior = { x: 180, y: 268, w: 410, h: 318 };
  const arm = view({ id: 'arm', kind: 'arm', match: match.id, ctor: 'case', ports: [] }, { x: 250, y: 320, w: 250, h: 220 });
  arm.isZone = true;
  arm.interior = { x: 262, y: 364, w: 226, h: 140 };
  outlet(a, { x: 310, y: 103 });
  const hood = inlet(match, { kind: 'scrutinee' }, { x: 306, y: 190 }).port!.top;
  const result = inlet(arm, { kind: 'result' }, { x: 375, y: 504 });
  const path = route([root, a, match, arm], a, arm, result);
  sidesOnly(path, match);
  sidesOnly(path, arm);
  const outsideRun = path.slice(1).find((q, i) => q.x === path[i].x && path[i].y < match.y && q.y > match.interior!.y);
  assert.ok(outsideRun && (outsideRun.x <= match.x - 26 || outsideRun.x >= match.x + match.w + 26), JSON.stringify(path));
  assert.ok(avoids(path, hood, 8), JSON.stringify(path));
});
