import assert from 'node:assert/strict';
import type { Game } from '../state.ts';
import { K, endW, frameOf, inside, tagBox, tagOutline, tagW } from './geometry.ts';
import type { TagSide } from './geometry.ts';
import { esc, renderScene } from './render.ts';
import type { Part, Plug, Scene } from './scene.ts';
import { PALETTES } from './theme.ts';

const close = (a: number, b: number) => Math.abs(a - b) < 1e-6;

// The side a port's wire crosses, and the edge its tag lies on, in world
// coordinates: a horizontal edge's y or a vertical edge's x.
function placement(v: Part, q: Plug): { side: TagSide; at: number } {
  const f = frameOf(v) * v.unit;
  if (q.outlet?.kind === 'out') return v.blueprint ? { side: 'right', at: v.x + v.w + f } : { side: 'bottom', at: v.y + v.h + f };
  if (v.shape !== 'zone' || q.socket?.kind === 'gap') return { side: 'top', at: v.y - f };
  if (q.socket?.kind === 'result') return { side: 'top', at: v.banded ? v.floor!.y + v.floor!.h : v.y + v.h };
  const r = Math.max(0, q.layer - v.layer);
  const above = r > 0 ? v.islands[r - 1] : undefined;
  const at = above ? above.y + above.h : r >= 2 ? v.islands[r - 2].y : r === 0 && v.banded ? v.floor!.y : v.y;
  return { side: 'bottom', at };
}

function checkTags(jobs: string[] | undefined, game: Game): Set<string> {
  const seen = new Set<string>();
  game.outline.forEach((shift, c) => shift.levels.forEach((level, i) => {
    if (jobs && !jobs.includes(level.id)) return;
    game.open(c, i, true);
    if (jobs && level.id === 'map_map') checkCompactTags(game.scene);
    const check = (phase: string) => {
      game.setRange({ lower: 0, upper: game.layers.max });
      checkScene(game.scene, `${level.id} (${phase})`, seen);
    };
    if (!jobs) check('fresh');
    const machine = game.shift.machine(i, { solution: true });
    if (jobs && level.id === 'pred_succ') machine.nodes.push({ kind: 'const', id: 'succ-blueprint', zone: machine.nodes[0].id,
      name: 'Nat.succ', blueprint: { abstract: [{ socket: { kind: 'arg', index: 0 }, name: 'n' }] } });
    game.load(machine);
    check('solution');
  }));
  return seen;
}

function checkScene(scene: Scene, job: string, seen: Set<string>) {
  for (const v of scene.nodes) {
    const where = `${job}: ${v.kind} ${v.title}`;
    const tags = v.plugs.filter(q => q.pill && !q.badge);
    for (const q of v.plugs.filter(q => q.badge)) {
      assert.ok(inside(v, q.pill!) && q.pill!.y + q.pill!.h <= v.y + K.TITLE * v.unit && inside(q.pill!, q.at), `${where}: the result badge is off the band`);
    }
    for (const q of v.plugs) {
      if (q.pill) continue;
      // A Build's function is a bare plug off its left wall; any other port
      // without its own tag is a type socket, in another tag's type box.
      if (q.socket?.kind === 'fn') {
        assert.ok(q.side === 'left' && close(q.at.x, v.x - (frameOf(v) + K.FN_STUB) * v.unit), `${where}: the function plug is not off the left wall`);
        seen.add('build left');
      } else assert.ok(tags.some(t => t.boxed && inside(tagBox(t.pill!, t.unit), q.at)), `${where}: ${q.key} has no tag`);
    }
    for (const q of tags) {
      const pill = q.pill!, { side, at } = placement(v, q), u = q.unit ?? 1;
      assert.equal(q.side, side, `${where}: ${q.key} is on the wrong side`);
      // Flush on its edge, outside it for a block; the wire meets the free side.
      const flush = side === 'top' ? pill.y + pill.h : side === 'bottom' ? pill.y : pill.x;
      assert.ok(close(flush, at), `${where}: ${q.key} is not flush on its edge`);
      const free = side === 'top' ? close(q.at.y, pill.y) : side === 'bottom' ? close(q.at.y, pill.y + pill.h)
        : q.at.x > pill.x + pill.w - K.SLANT * u;
      assert.ok(free, `${where}: ${q.key}'s wire does not meet its free side`);
      // The type box or stem at one end, the slant at the other: standing
      // inputs are long at the bottom, hanging outputs at the top.
      const box = tagBox(pill, u, q.boxed);
      assert.ok(box.w === endW(!!q.boxed) * u && box.h === pill.h && close(box.x, pill.x), `${where}: ${q.key} has no end`);
      assert.equal(!!q.boxed, q.sort !== undefined || !!q.typeSlot || !!q.tag?.typeSocket, `${where}: ${q.key} has the wrong end`);
      const [tl, tr, br, bl] = tagOutline(pill, side, u, q.boxed);
      const top = tr.x - tl.x, bottom = br.x - bl.x;
      assert.ok(close(Math.abs(top - bottom), K.SLANT * u), `${where}: ${q.key} has no slanted end`);
      assert.equal(bottom > top, side === 'top', `${where}: ${q.key} is upside down`);
      if (side === 'right') {
        assert.ok(close(q.at.x, (tr.x + br.x) / 2));
        assert.ok(close(q.at.y, pill.y + pill.h / 2));
      }
      if (v.shape !== 'zone' && side === 'top') assert.ok(pill.x >= v.x - 1e-6 && pill.x + pill.w <= v.x + v.w + 1e-6, `${where}: ${q.key} overhangs its block`);
      seen.add(v.kind);
      if (v.blueprint) seen.add(`blueprint ${v.shape}`);
      seen.add(v.blueprint ? `blueprint ${side}` : `${v.kind} ${side}`);
      const type = q.type ?? '?';
      const duplicate = q.outlet?.kind === 'out' && v.shape === 'block' && v.kind !== 'build' && q.echoed;
      assert.equal(q.text, duplicate ? '' : q.showName && q.label ? `${q.label} : ${type}` : type, `${where}: ${q.key} does not show its type`);
    }
  }
}

export const checkCampaignTags = (game: Game) => checkTags(undefined, game);

function checkCompactTags(scene: Scene) {
  const svg = renderScene(scene, 1, { P: PALETTES.dark, selected: null });
  const block = scene.nodes.find(v => v.layer === 0 && v.title === 'both sides')!;
  const arm = scene.nodes.find(v => v.kind === 'arm' && v.title === 'add front')!;
  const root = scene.nodes[0];
  const markup = (v: Part, q: Plug) => svg.split(`data-${q.socket ? 'socket' : 'outlet'}="${esc(v.id)}|${q.key}"`)[1].split('</g>')[0];
  for (const [v, key, heads] of [[block, 'arg:5', /map β .*… = map α .*…/],
    [block, 'out', /g \(f k\).*… = g \(f k\).*…/], [arm, 'result', /map β .*… = map α .*…/]] as const) {
    const q = v.plugs.find(p => p.key === key)!;
    assert.ok(q.pill!.w < tagW(q.text!) * 0.6, `${v.title} ${key} still takes most of its original width`);
    const tag = markup(v, q);
    assert.ok(tag.match(/<title>(.*?)<\/title>/)?.[1].includes(esc(q.type!)), `${v.title} ${key} lost its full type`);
    assert.match(tag.match(/<text[^>]*>(.*?)<\/text>/)?.[1] ?? '', heads);
  }
  for (const [v, key] of [[block, 'arg:4'], [root, 'result']] as const) {
    const q = v.plugs.find(p => p.key === key)!;
    assert.ok(close(q.pill!.w / (q.unit ?? 1), tagW(q.text!, false, q.boxed)));
    assert.ok(markup(v, q).includes(`>${esc(q.text!)}</text>`));
  }
}


// Each job's shard checks its own tags and these kinds among them; together
// the shards cover every kind of part, side and shape.
export const SHARDS: Record<string, string[]> = {
  compose: ['blueprint zone', 'build left', 'blueprint right'],
  machine_socket: ['sort', 'arrow', 'build'],
  add_assoc: ['const', 'match', 'arm', 'ctor', 'lambda', 'self'],
  map_map: ['machine'],
  forall_chain: ['pi', 'pi bottom'],
  de_morgan: ['blueprint zone'],
  match_and: ['match'],
  pred_succ: ['blueprint block'],
};
export const COVERED = ['const', 'ctor', 'sort', 'arrow', 'build', 'self', 'match', 'arm', 'lambda', 'pi', 'machine', 'blueprint zone', 'blueprint block', 'build left', 'blueprint right', 'pi bottom'];

export function checkShard(job: string, game: Game) {
  const seen = checkTags([job], game);
  for (const kind of SHARDS[job]) assert.ok(seen.has(kind), `no tags checked on a ${kind} in ${job}`);
}
