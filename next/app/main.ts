// Load the campaign and connect the page to the game and board.
import { parseChapter, parseManifest } from '../../campaign/schema.mjs';
import { tierOf } from './camera.ts';
import { deckVisible } from './decks.ts';
import { handles } from './interact/resize.ts';
import { copyLean, renderLean } from './lean-panel.ts';
import { setupBoard } from './interact/drag.ts';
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
import { renderScene } from './render/tiers.ts';
import { curve } from './render/wires.ts';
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
  const saved = localStorage.getItem('proof-factory-next:scheme');
  const prefersDark = matchMedia('(prefers-color-scheme: dark)').matches;
  const view: View = {
    camera: { x: 0, y: 0, scale: 1 }, scheme: saved === 'dark' || saved === 'light' ? saved : prefersDark ? 'dark' : 'light',
    focus: 0, selected: null, wiring: null, placing: null, preview: null, moving: null, resizing: null,
  };
  const svg = $<SVGSVGElement>('board');

  const ctx: Ctx = {
    game, view, svg,
    draw(countZoom) {
      const P = PALETTES[view.scheme];
      let preview = '';
      if (view.preview) {
        const { from, to } = view.preview;
        const path = view.wiring?.startsWith('socket:') ? curve(to, from) : curve(from, to);
        preview = `<path d="${path.d}" fill="none" stroke="${P.select}" stroke-width="5" stroke-dasharray="8 6" pointer-events="none"/>`;
      }
      if (view.moving) for (const id of view.moving.chain) {
        const mv = game.scene.byId.get(id)!;
        const { delta, snap, blocked } = view.moving;
        const color = blocked ? P.err : P.select;
        preview += `<rect x="${mv.x + delta.x}" y="${mv.y + delta.y}" width="${mv.w}" height="${mv.h}" fill="${color}" fill-opacity=".16" stroke="${color}" stroke-width="3" ${snap ? '' : 'stroke-dasharray="8 6"'} pointer-events="none"/>`;
      }
      if (view.resizing) {
        const v = game.scene.byId.get(view.resizing.id);
        if (v) preview += `<rect x="${v.x}" y="${v.y}" width="${view.resizing.w}" height="${view.resizing.h}" fill="${P.select}" fill-opacity=".1" stroke="${P.select}" stroke-width="3" stroke-dasharray="8 6" pointer-events="none"/>`;
      }
      const sel = view.selected?.kind === 'node' ? game.scene.byId.get(view.selected.id) : undefined;
      if (sel && deckVisible(sel.deck, view.focus) && !view.moving && !view.wiring) preview += handles(sel, view.camera.scale, P);
      const body = renderScene(game.scene, view.camera, { P, focus: view.focus, selected: view.selected, wiring: view.wiring });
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

  const theme = () => { view.scheme = view.scheme === 'dark' ? 'light' : 'dark'; localStorage.setItem('proof-factory-next:scheme', view.scheme); ctx.refresh(); };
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

  const drawBoard = setupBoardFocus(ctx, $('formula-tooltip'));
  const markTargets = wireTargets(ctx);
  setupBoard(ctx, selection.renameInput);
  $('copy-lean-host').onclick = async (e) => { if ((e.target as Element).id === 'copy-lean') await copyLean(game); };
  addEventListener('resize', () => ctx.draw());

  function resetBoardPanel() {
    // The palette changes the board width, so frame only after it is mounted.
    palette.reset(); renderJob(game, $('job')); behavior?.open(); toolbar.reset();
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
