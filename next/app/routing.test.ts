import assert from 'node:assert/strict';
import test from 'node:test';
import type { Node, Socket } from '../graph.ts';
import type { NodeView, Pt, Rect, Row, Scene, WireView } from './layout.ts';
import { backPort, frontPort } from './ports.ts';
import { routeWires } from './routing.ts';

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

function route(nodes: NodeView[], from: NodeView, to: NodeView, row: Row): Pt[] {
  const w: WireView = { wire: { id: 'w', from: { node: from.id, port: { kind: 'out' } }, to: { node: to.id, port: row.socket! } }, from: from.out!.at, to: row.at, path: [], deck: from.deck, carries: 'data', docked: false, locked: false };
  const s: Scene = { nodes, byId: new Map(nodes.map((v) => [v.id, v])), wires: [w], w: 1000, h: 1000, decks: { node: new Map(), port: new Map(), max: 1 }, errors: [] };
  routeWires(s, new Map(nodes.map((v) => [v.id, v.node])));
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
