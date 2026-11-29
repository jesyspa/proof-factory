// Connections are checked on the drawn geometry: in every theme, each wire
// ends on the drawn shape of the port it feeds and starts on what it leaves
// (an outlet, a gate or a junction), each route ends on something drawn, and
// a Match's flow is one connected track from its scrutinee's socket through
// the dispatch band, the arms and the collect band to its outlet. A
// blueprint's outlet never reads as the output of what is inside it: it
// leaves the wall well to the side of the inner output, and no route joins
// the two.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { analyzeWorkspace } from './analyze.mjs';
import { isZone, syncArms, upgrade } from './model.mjs';
import { buildScene } from './scene.mjs';
import { specimens } from './specimens.mjs';
import { themes } from './themes/index.mjs';

const TOL = 2;

// Every floor to check, with the views to check it in.
function cases() {
  const out = specimens.map((s) => ({ name: s.id, ws: s.workspace, views: [{ ...s.view }] }));
  const ws = upgrade(JSON.parse(readFileSync(new URL('examples/induction.json', import.meta.url), 'utf8')));
  const views = [{}, { scale: 1.25 }, { focus: 1 }, { expanded: true }, { expanded: true, scale: 1.25, focus: 1 }];
  ws.floors.forEach((_, i) => out.push({ name: `example ${ws.floors[i].name}`, ws, index: i, views }));
  return out;
}

function analysed(ws, index = 0) {
  const A = analyzeWorkspace(ws);
  syncArms(ws.floors[index], A.floors[index].matches);
  return analyzeWorkspace(ws).floors[index];
}

const attrs = (tag) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
// The bounding box of the rect or circle carrying attribute name="value" in svg.
function shapeOf(svg, name, value) {
  const re = new RegExp(`<(rect|circle)\\b[^>]*\\b${name}="${value.replace(/[|.]/g, '\\$&')}"[^>]*>`);
  const m = svg.match(re);
  if (!m) return null;
  const a = attrs(m[0]);
  if (m[1] === 'circle') return { x: +a.cx - +a.r, y: +a.cy - +a.r, w: 2 * +a.r, h: 2 * +a.r };
  return { x: +a.x, y: +a.y, w: +a.width, h: +a.height };
}
const on = (p, b, tol = TOL) => b && p.x >= b.x - tol && p.x <= b.x + b.w + tol && p.y >= b.y - tol && p.y <= b.y + b.h + tol;
// The two ends of the first path the drawer draws: the visible wire.
function ends(svg) {
  const d = svg.match(/<path\b[^>]*\bd="([^"]*)"/)[1];
  const n = d.match(/-?\d+(?:\.\d+)?(?:e-?\d+)?/g).map(Number);
  return [{ x: n[0], y: n[1] }, { x: n.at(-2), y: n.at(-1) }];
}
// Whether segment a–b passes through box r.
function crosses(a, b, r) {
  for (let i = 0; i <= 20; i++) if (on({ x: a.x + (b.x - a.x) * i / 20, y: a.y + (b.y - a.y) * i / 20 }, r, 1.5)) return true;
  return false;
}

function check(theme, floor, A, view, label) {
  const scene = buildScene(floor, A, { focus: 0, expanded: false, scale: 1, open: new Set(), ...view }, null, theme.metrics);
  const draw = (it) => theme.drawers[it.type](it);
  const shown = scene.items.filter((it) => it.vis !== 'hidden');
  const shapes = new Map();
  const gates = [];
  for (const it of shown) {
    if (it.type === 'socket' || it.type === 'outlet') {
      const b = shapeOf(draw(it), it.type === 'socket' ? 'data-in' : 'data-out', it.key);
      assert.ok(b, `${label}: ${it.key} has no drawn shape`);
      shapes.set(`${it.type}:${it.key}`, b);
    } else if (it.type === 'gate') {
      const b = shapeOf(draw(it), 'data-gate', it.role);
      assert.ok(b, `${label}: a ${it.role} gate has no drawn shape`);
      gates.push({ ...it, box: b });
    } else if (it.type === 'zone' && !it.echo) {
      shapes.set(`zone:${it.id}:${it.level}`, it.rect);
      if (it.outer) shapes.set(`outer:${it.id}:${it.level}`, it.outer);
    } else if (it.type === 'block') {
      shapes.set(`block:${it.id}`, it.rect);
    } else if (it.type === 'dock') {
      shapes.set(`dock:${it.key}`, it.rect);
    }
  }
  const junctions = shown.filter((it) => it.type === 'junction');
  const atJunction = (p) => junctions.some((j) => Math.hypot(j.x - p.x, j.y - p.y) <= 6);
  const atGate = (p) => gates.some((g) => on(p, g.box));

  for (const it of shown.filter((x) => x.type === 'wire')) {
    const [a, b] = ends(draw(it));
    if (it.id) {
      const w = floor.wires.find((x) => x.id === it.id);
      const to = shapes.get(`socket:${w.to.node}|${w.to.port}`);
      assert.ok(on(b, to), `${label}: wire ${it.id} ends at ${JSON.stringify(b)}, off its socket ${w.to.node}|${w.to.port} ${JSON.stringify(to)}`);
      const from = shapes.get(`outlet:${w.from.node}|${w.from.port}`);
      assert.ok(on(a, from) || atGate(a) || atJunction(a), `${label}: wire ${it.id} starts at ${JSON.stringify(a)}, on neither its outlet nor a gate nor a junction`);
    } else {
      assert.ok(atGate(b) || atJunction(b), `${label}: a shared wire ends at ${JSON.stringify(b)}, on neither a gate nor a junction`);
    }
  }

  // Routes: each end on something drawn. They join what they touch, and
  // risers join a port off its host's level to the host.
  const routes = shown.filter((it) => it.type === 'route' || it.type === 'riser')
    .map((it) => (it.type === 'riser' ? { ...it, points: [it.from, it.to] } : it));
  const all = [...shapes.entries(), ...gates.map((g, i) => [`gate:${i}`, g.box])];
  const parent = new Map();
  const find = (k) => { while (parent.has(k) && parent.get(k) !== k) k = parent.get(k); return k; };
  const join = (a, b) => parent.set(find(a), find(b));
  routes.forEach((r, i) => {
    for (const p of [r.points[0], r.points.at(-1)]) {
      const hits = all.filter(([, box]) => on(p, box)).map(([k]) => k);
      const touchesRoute = routes.some((q, j) => j !== i && q.points.slice(1).some((v, k) => crosses(q.points[k], v, { x: p.x, y: p.y, w: 0, h: 0 })));
      assert.ok(r.type === 'riser' || hits.length || touchesRoute, `${label}: a route ends at ${JSON.stringify(p)} on nothing`);
    }
    for (const [k, box] of all) if (r.points.slice(1).some((v, j) => crosses(r.points[j], v, box))) join(`route:${i}`, k);
  });
  // A Match's track is connected; with the bands as one shape each, routes
  // that meet at a band's trunk point join through it.
  routes.forEach((r, i) => routes.forEach((q, j) => {
    if (i < j && [r.points[0], r.points.at(-1)].some((p) => [q.points[0], q.points.at(-1)].some((s) => Math.hypot(p.x - s.x, p.y - s.y) < 0.5))) join(`route:${i}`, `route:${j}`);
  }));
  for (const m of floor.nodes.filter((n) => n.kind === 'match')) {
    const level = A.levels[m.id] ?? m.level ?? 0;
    const zone = shown.find((it) => it.type === 'zone' && it.id === m.id && it.level === level && !it.echo);
    if (!zone || zone.vis !== 'vivid') continue;
    const keys = [`socket:${m.id}|scrutinee`, `outlet:${m.id}|out`, ...gates.map((g, i) => [g, i]).filter(([g]) => on(g, zone.rect, 0) && (g.role === 'dispatch' || g.role === 'collect')).map(([, i]) => `gate:${i}`)];
    for (const a of floor.nodes.filter((n) => n.kind === 'arm' && n.match === m.id)) {
      keys.push(`zone:${a.id}:${level}`);
      if (shapes.has(`socket:${a.id}|result`)) keys.push(`socket:${a.id}|result`);
    }
    assert.equal(keys.filter((k) => k.startsWith('gate:')).length, 2, `${label}: Match ${m.id} lacks its dispatch or collect gate`);
    const roots = new Set(keys.filter((k) => shapes.has(k.replace(/^gate:.*/, '')) || k.startsWith('gate:')).map(find));
    assert.equal(roots.size, 1, `${label}: Match ${m.id}'s track falls apart: ${keys.map((k) => `${k}→${find(k)}`).join(', ')}`);
  }

  // A blueprint's inner output is a λ zone's result socket or a block's seal.
  const cx = (b) => b.x + b.w / 2;
  for (const n of floor.nodes.filter((x) => x.blueprint && (x.kind === 'lambda' || !isZone(x)))) {
    const out = shapes.get(`outlet:${n.id}|out`);
    if (!out) continue;
    const seal = gates.findIndex((g) => g.role === 'seal' && g.id === n.id);
    const innerKey = n.kind === 'lambda' ? `socket:${n.id}|result` : `gate:${seal}`;
    const inner = n.kind === 'lambda' ? shapes.get(innerKey) : gates[seal]?.box;
    assert.ok(inner, `${label}: blueprint ${n.id} shows its outlet but not where its inner output ends`);
    assert.ok(Math.abs(cx(out) - cx(inner)) >= 20, `${label}: blueprint ${n.id}'s outlet lines up with its inner output (${cx(out)} vs ${cx(inner)})`);
    assert.notEqual(find(innerKey), find(`outlet:${n.id}|out`), `${label}: a route joins blueprint ${n.id}'s inner output to its outlet`);
  }
}

for (const theme of themes) {
  test(`${theme.name}: every wire and route ends on what it connects, and each Match is one track`, () => {
    for (const c of cases()) {
      const A = analysed(c.ws, c.index);
      const floor = c.ws.floors[c.index ?? 0];
      for (const view of c.views) check(theme, floor, A, view, `${theme.id} ${c.name} ${JSON.stringify(view)}`);
    }
  });
}
