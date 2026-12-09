import assert from 'node:assert/strict';
import { shownNames } from '../../../campaign/names.mjs';
import type { Game } from '../state.ts';
import { K, endW, inside, tagBox, tagOutline, tagW } from './geometry.ts';
import type { TagSide } from './geometry.ts';
import { esc, renderScene } from './render.ts';
import type { Part, Plug, Scene } from './scene.ts';
import { PALETTES } from './theme.ts';

const close = (a: number, b: number) => Math.abs(a - b) < 1e-6;

// The side a port's wire crosses, and the edge its tag lies on, in world
// coordinates: a horizontal edge's y or a vertical edge's x.
function placement(v: Part, q: Plug): { side: TagSide; at: number } {
  if (q.outlet?.kind === 'out') return { side: 'bottom', at: v.sheet ? v.sheet.y + v.sheet.h : v.y + v.h };
  // A block's inputs above its own layer stand on a step.
  if (v.shape !== 'zone' || q.socket?.kind === 'gap') return { side: 'top', at: v.y - (v.shape !== 'zone' && q.layer > v.layer ? K.STEP * v.unit : 0) };
  if (q.socket?.kind === 'result') return { side: 'top', at: v.banded ? v.floor!.y + v.floor!.h : v.y + v.h };
  const r = Math.max(0, q.layer - v.layer);
  const above = r > 0 ? v.islands[r - 1] : undefined;
  const at = above ? above.y + above.h : r >= 2 ? v.islands[r - 2].y : r === 0 && v.banded ? v.floor!.y : v.y;
  return { side: 'bottom', at };
}

function checkTags(jobs: string[] | undefined, game: Game) {
  game.outline.forEach((shift, c) => shift.levels.forEach((level, i) => {
    if (jobs && !jobs.includes(level.id)) return;
    game.open(c, i, true);
    if (jobs && level.id === 'map_map') checkCompactTags(game.scene);
    const check = (phase: string) => {
      game.setRange({ lower: 0, upper: game.layers.max });
      checkScene(game.scene, `${level.id} (${phase})`);
      // The job's inputs show their names where it says so, and where a type refers to them.
      const shown = shownNames(game.job.statement, game.job.showNames);
      for (const q of game.scene.full!.nodes[0].plugs.filter(q => q.outlet?.kind === 'port')) {
        assert.equal(!!q.showName, shown.has(q.label), `${level.id} (${phase}): ${q.label} shows its name wrongly`);
      }
      if (!jobs && game.shift.chapter.layers !== false) checkNames(game.scene, `${level.id} (${phase})`);
    };
    if (!jobs) check('fresh');
    const machine = game.shift.machine(i, { solution: true });
    if (jobs && level.id === 'pred_succ') machine.nodes.push({ kind: 'const', id: 'succ-blueprint', zone: machine.nodes[0].id,
      name: 'Nat.succ', blueprint: { abstract: [{ socket: { kind: 'arg', index: 0 }, name: 'n' }] } });
    game.load(machine);
    check('solution');
  }));
}

// Where layer 1 shows, a name on the floor's layer means nothing else above it.
function checkNames(scene: Scene, job: string) {
  const named = scene.nodes.flatMap(v => v.plugs.filter(q => q.pill && q.showName && q.label));
  const floor = new Set(named.filter(q => q.layer === 0).map(q => q.label));
  for (const q of named) assert.ok(q.layer === 0 || !floor.has(q.label), `${job}: ${q.label} names items on layers 0 and ${q.layer}`);
}

function checkScene(scene: Scene, job: string) {
  for (const v of scene.nodes) {
    const where = `${job}: ${v.kind} ${v.title}`;
    const tags = v.plugs.filter(q => q.pill && !q.badge);
    for (const q of v.plugs.filter(q => q.badge)) {
      assert.ok(inside(v, q.pill!) && q.pill!.y + q.pill!.h <= v.y + K.TITLE * v.unit && inside(q.pill!, q.at), `${where}: the result badge is off the band`);
    }
    for (const q of v.plugs) {
      if (q.pill) continue;
      // A Build's function is a bare plug off a side wall; any other port
      // without its own tag is a type socket, in another tag's type box.
      if (q.socket?.kind === 'fn') {
        assert.ok(close(q.at.x, q.side === 'right' ? v.x + v.w + K.FN_STUB * v.unit : v.x - K.FN_STUB * v.unit), `${where}: the function plug is not off a side wall`);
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
      const type = q.type ?? '?';
      // The tag across a zone's wall says what its outer plugs carry.
      const bare = (q.outlet?.kind === 'out' && v.kind === 'lambda' && !v.blueprint) || q.socket?.kind === 'gap';
      assert.equal(q.text, bare ? '' : q.showName && q.label ? `${q.label} : ${type}` : type, `${where}: ${q.key} does not show its type`);
    }
  }
}

export const checkCampaignTags = (game: Game) => checkTags(undefined, game);
// These also check what the campaign sweep does not: map_map's shortened types
// and, in pred_succ, a blueprint block.
export const checkJobTags = (job: 'map_map' | 'pred_succ', game: Game) => checkTags([job], game);

function checkCompactTags(scene: Scene) {
  const svg = renderScene(scene, 1, { P: PALETTES.dark, selected: null });
  const block = scene.nodes.find(v => v.layer === 0 && v.title === 'both sides')!;
  const arm = scene.nodes.find(v => v.kind === 'arm' && v.title === 'add front')!;
  const root = scene.nodes[0];
  const markup = (v: Part, q: Plug) => svg.split(`data-${q.socket ? 'socket' : 'outlet'}="${esc(v.id)}|${q.key}"`)[1].split('</g>')[0];
  const long = block.plugs.find(p => p.key === 'arg:5')!;
  assert.ok(long.pill!.w < tagW(long.text!) * 0.6, 'a crowded input tag still takes most of its original width');
  assert.ok(markup(block, long).match(/<title>(.*?)<\/title>/)?.[1].includes(esc(long.type!)), 'the input lost its full type');
  assert.match(markup(block, long).match(/<text[^>]*>(.*?)<\/text>/)?.[1] ?? '', /change.*… = .?change.*…/);
  // Where the block or arm has the room, the whole type is written.
  for (const [v, key] of [[block, 'arg:4'], [block, 'out'], [arm, 'result'], [root, 'result']] as const) {
    const q = v.plugs.find(p => p.key === key)!;
    assert.ok(close(q.pill!.w / (q.unit ?? 1), tagW(q.text!, false, q.boxed)), `${v.title} ${key} is cut short`);
    assert.ok(markup(v, q).includes(`>${esc(q.text!)}</text>`));
  }
}
