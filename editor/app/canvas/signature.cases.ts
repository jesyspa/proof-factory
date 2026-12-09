import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapter } from '../../../campaign/read.mjs';
import { Shift } from '../../level.ts';
import { assignLayers } from '../layers.ts';
import { show } from '../../../core/show.ts';
import { Prop, pi, variable } from '../../../core/terms.ts';
import type { Term } from '../../../core/terms.ts';
import { nightlyTest } from '../../../test-support/nightly.ts';
import { campaignFixture, deferredGame, layered } from '../game-fixture.ts';
import { K } from './geometry.ts';
import { hasSignature, readParts } from './parts.ts';
import { renderScene } from './render.ts';
import { TOP } from './signature-layout.ts';
import type { ChartWire } from './signature-layout.ts';
import { signatureInset, signatureTypes } from './signature.ts';
import { PALETTES } from './theme.ts';

test('only exposed binders count as dependencies; variable names alone do not', () => {
  const a = variable('α'), ambient = variable('α');
  const arrow = (domain: Term, body: Term) => pi(variable('_'), domain, body);
  assert.equal(hasSignature(arrow(Prop, ambient), 1, true), false);
  assert.equal(hasSignature(arrow(Prop, pi(a, Prop, a)), 1, true), false);
  assert.equal(hasSignature(arrow(Prop, pi(a, Prop, a)), 2, true), true);
  assert.deepEqual(signatureTypes(pi(a, Prop, arrow(a, a)), 2, show), {
    direct: [[0, 1], [0, 2]], expressions: [{ text: 'Prop', ports: [0], uses: [] }],
  });
});

test('an inset never crosses a hidden layer, and inferred claims keep their names', () => {
  const game = deferredGame(layered(campaignFixture()));
  const c = game.outline.findIndex(topic => topic.id === 'Propositional');
  const i = game.outline[c].levels.findIndex(job => job.id === 'both');
  game.open(c, i, true);
  game.load(game.shift.machine(i, { solution: true }));
  const intro = game.scene.full!.nodes.find(v => v.node.kind === 'const' && v.node.name === 'And.intro')!;
  const args = intro.plugs.filter(q => q.socket?.kind === 'arg');
  assert.deepEqual(args.map(q => q.showName), [true, false, true, false]);
  const draw = () => renderScene(game.scene, 12, { core: game.shift.core, P: PALETTES.dark, selected: null });
  game.setRange({ lower: 0, upper: 0 });
  assert.ok(!draw().includes('class="signature-inset"'));
  assert.match(draw(), />both<\/text>/);
  game.setRange({ lower: 0, upper: game.layers.max });
  assert.match(draw(), /class="signature-inset"/);
});

test('inset sources and turns stay below the tags’ feet', () => {
  const game = deferredGame(layered(campaignFixture()));
  const c = game.outline.findIndex(topic => topic.id === 'Propositional');
  game.open(c, game.outline[c].levels.findIndex(job => job.id === 'both'), true);
  const intro = game.scene.full!.nodes.find(v => v.node.kind === 'const' && v.node.name === 'And.intro')!;
  const inset = signatureInset(intro, 12, game.shift.core)!;
  assert.deepEqual(inset.values.map(q => q.at.y), [TOP, TOP]);
  for (const { path } of inset.wires) for (const p of path.slice(1, -1)) assert.ok(p.y > TOP);
});

nightlyTest('zoom reveals dependencies without replacing tag labels or moving the value sockets', () => {
  const game = deferredGame(campaignFixture());
  const open = (id: string, solution = false) => {
    const c = game.outline.findIndex(s => s.levels.some(l => l.id === id));
    const i = game.outline[c].levels.findIndex(l => l.id === id);
    game.open(c, i, true);
    if (solution) game.load(game.shift.machine(i, { solution: true }));
    game.setRange({ lower: 0, upper: game.layers.max });
    return game.scene;
  };
  let folded = 0;
  for (const id of ['two_sockets', 'forall_chain', 'pred_succ']) {
    const scene = open(id, id !== 'pred_succ');
    const opts = { core: game.shift.core, P: PALETTES.dark, selected: null };
    const markup = [1, 12].map(scale => renderScene(scene, scale, opts));
    const targets = id === 'pred_succ' ? scene.nodes.filter(v => v.node.kind === 'const' && ['pred', 'Eq'].includes(v.node.name))
      : [scene.nodes.findLast(v => v.kind === 'build' && v.holder === scene.nodes[0].id)!];
    for (const v of targets) {
      const inset = signatureInset(v, 12, opts.core);
      if (id === 'two_sockets') { assert.equal(inset, undefined); }
      else {
        assert.ok(inset, `${id}: ${v.title} needs an inset`);
        assert.equal(signatureInset(v, 1, opts.core), undefined);
        if (v.node.kind === 'const' && v.node.name === 'pred') assert.deepEqual(inset.blocks.map(b => b.text), ['Nat']);
        for (const q of v.plugs.filter(q => q.typeSlot)) {
          if (!inset.keys.has(q.key)) {
            assert.notEqual(q.sort, undefined, `${v.title}: ${q.key} has no type wire or badge`);
            folded++;
            continue;
          }
          const x: number = (q.pill!.x + K.TYPEBOX * (q.unit ?? 1) / 2 - v.x) / inset.unit;
          const y: number = q.socket ? 0 : v.h / inset.unit;
          const w: ChartWire | undefined = inset.wires.find(w => w.kind === 'type' && w.path.at(-1)?.x === x && w.path.at(-1)?.y === y);
          assert.ok(w, `${v.title}: ${q.key} has no type wire`);
          assert.equal(w.path.at(-2)?.x, x, 'wire enters straight');
          for (const b of inset.blocks) {
            if (w.path[0].x !== b.output.at.x || w.path[0].y !== b.output.at.y) continue;
            assert.ok(w.path[1].y > b.output.at.y, 'type leaves from the bottom');
          }
        }
      }
      for (const q of v.plugs.filter(q => q.pill)) {
        assert.notEqual(q.text, undefined);
        const attr = `data-${q.socket ? 'socket' : 'outlet'}="${v.id}|${q.key}"`;
        const tags = markup.map(s => s.split(attr)[1]?.split('</g>')[0]);
        assert.ok(tags.every(tag => tag?.includes('<path data-plug-hit')), `${v.title}: ${q.key} has no tag`);
        assert.equal(tags[0]?.match(/<text[^>]+>[^<]*/u)?.[0], tags[1]?.match(/<text[^>]+>[^<]*/u)?.[0]);
      }
    }
  }
  assert.ok(folded > 0);
});

test('a flat board keeps the input its claim mentions, and the Match on it', () => {
  const shift = new Shift(readChapter('draft/shift6.json'));
  const machine = shift.machine(shift.index.get('both_same')!);
  const { core, machines } = shift.check(shift.index.get('both_same')!, machine);
  const { analysis } = machines.at(-1)!;
  const { byId, wires } = readParts(machine, analysis, core, [], assignLayers(machine, analysis), true);
  const root = machine.nodes.find((n) => n.kind === 'machine')!, match = machine.nodes.find((n) => n.kind === 'match')!;
  assert.equal(byId.get(root.id)!.outlets.length, 1);
  assert.ok(byId.get(match.id)!.sockets.some((q) => q.key === 'scrutinee'));
  assert.ok(machine.wires.some((w) => w.to.node === match.id && wires.has(w.id)));
});

