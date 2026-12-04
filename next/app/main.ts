// Load the campaign and connect the page to the game and board.
import { parseChapter, parseManifest } from '../../campaign/schema.mjs';
import { tierOf } from './camera.ts';
import { copyLean, renderLean } from './lean-panel.ts';
import { setupBoard } from './interact/drag.ts';
import { handle } from './interact/resize.ts';
import { setupBoardFocus } from './interact/board-focus.ts';
import { setupBehavior } from './interact/behavior.ts';
import { wireTargets } from './interact/wire.ts';
import { setupCampaign } from './interact/campaign.ts';
import { setupDialog } from './interact/dialog.ts';
import { setupFirstUse } from './interact/first-use.ts';
import { setupHint } from './interact/hint.ts';
import { setupKeyboard } from './interact/keyboard.ts';
import { setupPalette } from './interact/palette.ts';
import { renderJob } from './interact/panel.ts';
import { setupPlaytest } from './interact/playtest.ts';
import { setupProblems } from './interact/problems.ts';
import { setupSelection } from './interact/selection.ts';
import { setupToolbar } from './interact/toolbar.ts';
import { floorAt, zoneAt } from './interact/zones.ts';
import { portDeck } from './decks.ts';
import { G } from './layout.ts';
import { carried } from './render/kit.ts';
import { renderScene } from './render/tiers.ts';
import { curve, polyline } from './render/wires.ts';
import { PALETTES } from './render/theme.ts';
import type { Scheme } from './render/theme.ts';
import { Game, loadShifts } from './state.ts';
import type { Ctx, View } from './view.ts';

const $ = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;

const params = new URLSearchParams(location.search);
const campaignId = ['main', 'cub-fp-2026'].includes(params.get('campaign') ?? '') ? params.get('campaign')! : 'main';
const dir = campaignId === 'main' ? '../../campaign/' : `../../campaign/${campaignId}/`;
async function get(file: string): Promise<unknown> {
  try {
    const response = await fetch(`${dir}${file}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch (cause) {
    throw new Error(`${campaignId}/${file}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
  }
}

async function main() {
  const index = parseManifest(await get('campaign.json'), `${campaignId}/campaign.json`);
  const chapters = await Promise.all(index.chapters.map(async (file) => parseChapter(await get(file), `${campaignId}/${file}`)));
  const game = new Game(loadShifts(chapters), localStorage, campaignId);
  const saved = localStorage.getItem('proving-with-pipes-next:scheme');
  const prefersDark = matchMedia('(prefers-color-scheme: dark)').matches;
  const view: View = {
    camera: { x: 0, y: 0, scale: 1 }, scheme: saved === 'dark' || saved === 'light' ? saved : prefersDark ? 'dark' : 'light',
    selected: null, wiring: null, feeding: null, placing: null, carry: { raise: 0, at: null }, preview: null, moving: null, resizing: null,
  };
  const svg = $<SVGSVGElement>('board');

  const ctx: Ctx = {
    game, view, svg,
    draw(countZoom) {
      const P = PALETTES[view.scheme];
      let preview = '';
      if (view.preview) {
        const { from, to, reverse, path } = view.preview;
        const { d } = path ? polyline(path) : reverse ? curve(to, from) : curve(from, to);
        preview = `<path d="${d}" fill="none" stroke="${P.select}" stroke-width="5" stroke-dasharray="8 6" pointer-events="none"/>`;
      }
      if (view.moving) for (const id of view.moving.chain) {
        const mv = game.scene.byId.get(id)!;
        const { delta, snap } = view.moving;
        preview += carried({ x: mv.x + delta.x, y: mv.y + delta.y, w: mv.w, h: mv.h }, mv.lift, view.carry.raise, P, snap);
      }
      const hand = view.carry.at;
      if (view.placing && hand) {
        const zone = zoneAt(game.scene, hand.x, hand.y);
        const lift = view.feeding ? portDeck(game.scene.decks, view.feeding.node, view.feeding.port) - (zone ? floorAt(game.scene, zone, hand) : 0) : view.carry.raise;
        preview += carried({ x: hand.x, y: hand.y, w: G.W, h: 92 + G.FRONT }, Math.max(0, lift), 0, P, false);
      }
      if (view.resizing) {
        const v = game.scene.byId.get(view.resizing.id);
        if (v) preview += `<rect x="${v.x}" y="${v.y}" width="${view.resizing.w}" height="${view.resizing.h}" fill="none" stroke="${P.select}" stroke-width="2" stroke-dasharray="6 4" vector-effect="non-scaling-stroke" pointer-events="none"/>`;
      }
      if (!view.placing && !view.wiring && !view.moving) for (const v of game.scene.nodes) {
        if (game.canResize(v.id)) preview += handle(v, view.camera.scale);
      }
      const body = renderScene(game.scene, view.camera, { P, selected: view.selected, highlightInput: firstUse.inputPending });
      drawBoard(body.replace(/<\/g>$/, `${preview}</g>`));
      markTargets();
      svg.dataset.tier = tierOf(view.camera.scale);
      svg.dataset.scale = view.camera.scale.toFixed(3);
      toolbar.draw(); palette.draw(); keyboard.draw(); selection.draw(); hint.draw(); firstUse.draw();
      playtest.viewChanged?.(countZoom);
    },
    refresh() {
      $('level-title').textContent = campaign.title();
      document.documentElement.dataset.theme = view.scheme;
      document.documentElement.dataset.solved = String(game.solved);
      toolbar.refresh(); problems.refresh(); behavior?.refresh(); hint.refresh(); firstUse.refresh();
      renderLean(game, $('lean'));
      ctx.draw();
      playtest.refresh(); campaign.refresh();
    },
  };

  const theme = () => { view.scheme = view.scheme === 'dark' ? 'light' : 'dark'; localStorage.setItem('proving-with-pipes-next:scheme', view.scheme); ctx.refresh(); };
  const behavior = campaignId === 'main' ? setupBehavior(game, $('job-target'), $('behavior-feedback')) : null;
  const problems = setupProblems(ctx, $('check'), !!behavior);
  const playtest = setupPlaytest(ctx, campaignId, problems.current, $('help-btn').parentElement!);
  const toolbar = setupToolbar(ctx, $('board-tools'), playtest.count);
  const firstUse = setupFirstUse(ctx, $('board-tools'));
  const palette = setupPalette(ctx, $('palette'), $('placing-line'));
  const selection = setupSelection(ctx, $('selection-actions'), playtest.count);
  const keyboard = setupKeyboard(ctx, { ...toolbar, theme, selectionKey: selection.key });
  const dialog = setupDialog($('dialog'));
  const hint = setupHint(ctx, $('job-hint'), index.hint !== false, playtest.hintPressed);
  const campaign = setupCampaign(ctx, index, dialog, {
    directStart: campaignId === 'main',
    resetBoard() { resetBoardPanel(); },
    changeTheme: theme, leave: playtest.leave, visit: playtest.visit,
    afterOutro: playtest.afterOutro, showPrivacy: playtest.showPrivacy,
  }, $('menu-btn'), $('help-btn'), $('next-level'));

  setupBoard(ctx, selection.renameInput);
  const drawBoard = setupBoardFocus(ctx, $('formula-tooltip'));
  const markTargets = wireTargets(ctx);
  $('copy-lean-host').onclick = async (e) => { if ((e.target as Element).id === 'copy-lean') await copyLean(game); };
  new ResizeObserver(toolbar.resize).observe(svg);

  function resetBoardPanel() {
    toolbar.reset(); palette.reset(); palette.draw(); renderJob(game, $('job')); behavior?.open();
    toolbar.frame();
  }
  resetBoardPanel();
  ctx.refresh();
  campaign.start();
  (window as unknown as { __next: unknown }).__next = {
    game, view, ctx,
    open(c: number, i: number) { campaign.open(c, i, true); },
    loadReference() { game.load(game.shift.machine(game.i, { solution: true })); campaign.skipOutro(); ctx.refresh(); return game.solved; },
    solved: () => game.solved,
  };
  document.body.classList.remove('booting');
}

main().catch((e) => { document.body.classList.remove('booting'); document.body.insertAdjacentHTML('beforeend', `<pre class="fatal">${String(e?.stack ?? e).replace(/</g, '&lt;')}</pre>`); throw e; });
export type { Scheme };
