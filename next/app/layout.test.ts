import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { Chapter } from '../../campaign/elaborate.mjs';
import { elaborateMachine } from '../elaborate.ts';
import { Shift } from '../level.ts';
import { portDeckKey } from './decks.ts';
import { buildScene } from './layout.ts';

const load = (f: string) => JSON.parse(readFileSync(new URL(`../../campaign/${f}`, import.meta.url), 'utf8')) as Chapter;
const chapters = (dir: string) => (load(`${dir}campaign.json` as string) as unknown as { chapters: string[] }).chapters.map((f) => new Shift(load(`${dir}${f}`)));
const main = chapters('');

const scene = (shift: Shift, i: number) => {
  const m = shift.machine(i, { solution: true });
  const r = shift.check(i, m);
  return buildScene(m, r.machines.at(-1)!.elaboration, r.core);
};

test('decks: congruence puts its inputs on levels 0, 1 and 2', () => {
  const shift = main.find((s) => s.chapter.levels.some((l) => l.id === 'congruence'))!;
  const i = shift.chapter.levels.findIndex((l) => l.id === 'congruence');
  const s = scene(shift, i);
  const root = s.nodes[0].node;
  const levels = root.kind === 'machine' ? root.ports.map((p) => s.decks.port.get(portDeckKey(root.id, { kind: 'port', port: p.id })) ?? 0) : [];
  assert.deepEqual([...new Set(levels)].sort(), [0, 1, 2], levels.join());
  assert.equal(s.decks.max, 2);
});

test('every reference solution lays out inside its zones, without overlapping siblings', () => {
  for (const shift of [...main, ...chapters('cub-fp-2026/')]) for (let i = 0; i < shift.length; i++) {
    const s = scene(shift, i);
    const label = `${shift.chapter.id}/${shift.level(i).id}`;
    for (const v of s.nodes) {
      assert.ok(Number.isFinite(v.x + v.y + v.w + v.h), label);
      const parent = v.node.kind === 'machine' ? undefined : s.byId.get(v.node.kind === 'arm' ? v.node.match : v.node.zone);
      if (parent) {
        assert.ok(v.x >= parent.x && v.y >= parent.y && v.x + v.w <= parent.x + parent.w && v.y + v.h <= parent.y + parent.h, `${label} ${v.id} inside ${parent.id}`);
      }
    }
    const sibs = new Map<string, typeof s.nodes>();
    for (const v of s.nodes) {
      const key = v.node.kind === 'machine' ? '' : v.node.kind === 'arm' ? v.node.match : v.node.zone;
      sibs.set(key, [...(sibs.get(key) ?? []), v]);
    }
    for (const group of sibs.values()) for (const a of group) for (const b of group) {
      if (a.id >= b.id) continue;
      assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${label} ${a.id}/${b.id} overlap`);
    }
    assert.ok(s.wires.length > 0 || shift.level(i).solution.length < 4, label);
  }
});

test('the footprint does not depend on the decks', () => {
  const shift = main[0];
  const m = shift.machine(0, { solution: true });
  const e = elaborateMachine(shift.core, m);
  const a = buildScene(m, e, shift.core);
  const b = buildScene(m, { ...e, mentions: [] }, shift.core);
  assert.deepEqual(a.nodes.map((v) => [v.id, v.x, v.y, v.w, v.h]), b.nodes.map((v) => [v.id, v.x, v.y, v.w, v.h]));
});
