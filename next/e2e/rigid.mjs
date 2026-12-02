// Placement is the player's: blocks stand where they were dropped, move and
// resize on the 16-unit grid, and nothing moves because of an edit.
import assert from 'node:assert/strict';
import { openNext } from './browser.mjs';
import { at, drag, emptyHall, openJob, place, ready, rootId, view } from './helpers.mjs';

const { page, errors, close } = await openNext();
await ready(page);
const boxes = () => page.evaluate(() => window.__next.game.scene.nodes.map((v) => [v.id, v.x, v.y, v.w, v.h]));
const screen = (x, y) => page.evaluate(([x, y]) => {
  const { view, ctx } = window.__next, r = ctx.svg.getBoundingClientRect();
  return { x: r.left + (x - view.camera.x) * view.camera.scale, y: r.top + (y - view.camera.y) * view.camera.scale };
}, [x, y]);

await openJob(page, 'double');
await emptyHall(page);
await view(page, 0.5);
const root = await rootId(page);
const wall = await at(page, root, 'node');
await page.mouse.click(wall.x, wall.y);
const grip = await page.locator(`[data-resize="${root}|se"]`).boundingBox();
assert.ok(grip, 'the outer wall can be selected to make room for a build');
const cornerAt = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
const [, rx, ry] = (await boxes())[0];
await drag(page, cornerAt, await screen(rx + 1000, ry + 1000));
// A drop on the projecting face of a wall input must leave its mouth free.
const face = await page.evaluate(id => window.__next.game.scene.byId.get(id).rows.find(r => r.outlet && r.deck === 0).port.face, root);
await place(page, 'match', [face.x + face.w / 2, face.y + 1]);
const placedMatch = await page.evaluate(() => window.__next.game.scene.nodes.find(v => v.kind === 'match')?.id);
assert.ok(placedMatch, 'a neighboring grid position was available');
const [, bx, by, bw, bh] = (await boxes()).find(([id]) => id === placedMatch);
assert.ok(bx >= face.x + face.w || bx + bw <= face.x || by >= face.y + face.h || by + bh <= face.y, 'the input remains exposed');
await page.keyboard.press('Control+z');
await place(page, 'match', [420, 120]);
const match = await page.evaluate(() => window.__next.game.machine.nodes.find((n) => n.kind === 'match').id);
const dropped = (await boxes()).find(([id]) => id === match);
assert.equal((dropped[1] - rx) % 16, 0, 'a drop lands on the grid');

// Wiring the scrutinee gives the Match its arms without moving or resizing anything else.
const before = await boxes();
const nPort = await page.evaluate(() => window.__next.game.machine.nodes.find((n) => n.kind === 'machine').ports[0].id);
await drag(page, await at(page, root, 'outlet', `port:${nPort}`), await at(page, match, 'socket', 'scrutinee'));
const after = await boxes();
for (const b of before) assert.deepEqual(after.find(([id]) => id === b[0]).slice(1, 3), b.slice(1, 3), `${b[0]} stayed`);
assert.equal(after.filter(([id]) => id !== match && !before.some(([x]) => x === id)).length, 2, 'two arms');
const m = after.find(([id]) => id === match);
for (const a of after.slice(before.length)) assert.ok(a[1] >= m[1] && a[1] + a[3] <= m[1] + m[3], 'arms inside the Match');

// A resize handle sets the size on the grid and never below the minimum.
await page.evaluate((id) => { window.__next.view.selected = { kind: 'node', id }; window.__next.ctx.draw(); }, match);
const [, mx, my, mw, mh] = (await boxes()).find(([id]) => id === match);
const corner = await screen(mx + mw, my + mh);
await drag(page, corner, { x: corner.x + 70, y: corner.y + 45 });
const [, , , w2, h2] = (await boxes()).find(([id]) => id === match);
assert.ok(w2 > mw && h2 > mh && w2 % 16 === 0 && h2 % 16 === 0, `grew to ${w2}x${h2} from ${mw}x${mh}`);
const small = await screen(mx + w2, my + h2);
await drag(page, small, { x: small.x - 4000, y: small.y - 4000 });
const [, , , w3, h3] = (await boxes()).find(([id]) => id === match);
const min = await page.evaluate((id) => window.__next.game.scene.byId.get(id).min, match);
assert.deepEqual([w3, h3], [min.w, min.h], 'the minimum size');

// Moving a block snaps it to the grid; undo and a reload keep geometry.
await page.keyboard.press('Control+z');
const kept = await boxes();
await page.reload(); await ready(page); await view(page, 0.5);
assert.deepEqual(await boxes(), kept, 'geometry persists');

// A job opens at the closed tier; a drop on a block lands on the nearest free spot and moves nothing.
await openJob(page, 'two');
await openJob(page, 'double');
assert.equal(await page.evaluate(() => window.__next.ctx.svg.dataset.tier), 'closed', 'jobs open closed');
await emptyHall(page);
await view(page, 1);
await place(page, 'match', [380, 160]);
const firstId = await page.evaluate(() => window.__next.game.machine.nodes.find(n => n.kind === 'match')?.id);
assert.ok(firstId, 'the first Match landed in the hall');
const standing = await boxes();
const first = standing.find(([id]) => id === firstId);
await place(page, 'match', [first[1] + 40, first[2] + 20]);
const landed = await boxes();
for (const b of standing) assert.deepEqual(landed.find(([id]) => id === b[0]), b, `${b[0]} stayed`);
const fresh = landed.find(([id]) => !standing.some(([old]) => old === id));
assert.ok(fresh, 'the second Match landed');
assert.equal((fresh[1] - landed[0][1]) % 16, 0, 'on the grid');
for (const b of standing.slice(1)) assert.ok(fresh[1] + fresh[3] <= b[1] || b[1] + b[3] <= fresh[1] || fresh[2] + fresh[4] <= b[2] || b[2] + b[4] <= fresh[2], `clear of ${b[0]}`);
// The Build casing fits just inside the left wall, but its intake shelf does not.
await openJob(page, 'chain');
await view(page, .5);
const leftWall = await page.evaluate(() => window.__next.game.scene.nodes[0].interior.x);
await place(page, 'build', [leftWall + 4, 240]);
const intake = await page.evaluate(() => {
  const { scene } = window.__next.game;
  const v = scene.nodes.filter(v => v.kind === 'build').at(-1);
  return { id: v.id, x: v.x, shelf: v.rows.find(r => r.key === 'fn').port.top.x };
});
assert.ok(intake.shelf >= leftWall && intake.shelf < intake.x, 'the entire side intake landed on the floor');
const savedPositions = await boxes();
const gripAt = await at(page, intake.id, 'node');
await drag(page, gripAt, { x: gripAt.x + (leftWall + 4 - intake.x) * .5, y: gripAt.y });
assert.deepEqual(await boxes(), savedPositions, 'a move may not put the shelf through the wall');
assert.deepEqual(errors, []);
await close();
console.log('rigid: ok');
