// The page: loads a campaign, makes the game, and wires the interface.
import { parseChapter, parseManifest } from '../campaign-data.ts';
import { deckVisible } from './decks.ts';
import { tierOf } from './camera.ts';
import { copyLean, renderLean } from './lean-panel.ts';
import { fitCamera, setupBoard, setupKeys, zoomPreset } from './interact/drag.ts';
import { handles } from './interact/resize.ts';
import { renderPalette } from './interact/palette.ts';
import { renderCheck, renderJob, renderMenu } from './interact/panel.ts';
import { renderScene } from './render/tiers.ts';
import { curve } from './render/wires.ts';
import { PALETTES } from './render/theme.ts';
import type { Scheme } from './render/theme.ts';
import { Game, loadShifts } from './state.ts';
import { PRESET } from './camera.ts';
import type { Ctx, View } from './view.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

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
  $('campaign-title').textContent = index.title;

  const saved = localStorage.getItem('proof-factory-next:scheme');
  const prefersDark = matchMedia('(prefers-color-scheme: dark)').matches;
  const view: View = {
    camera: { x: 0, y: 0, scale: 1 }, scheme: saved === 'dark' || saved === 'light' ? saved : prefersDark ? 'dark' : 'light',
    focus: 0, selected: null, wiring: null, placing: null, blueprintTool: false, preview: null, resizing: null, moving: null,
  };
  const svg = $<HTMLElement>('board') as unknown as SVGSVGElement;

  let paletteJob = '';
  let hallCamera: View['camera'] | undefined;
  const ctx: Ctx = {
    game, view, svg,
    draw() {
      const P = PALETTES[view.scheme];
      let preview = '';
      if (view.preview) {
        const { from, to } = view.preview;
        const path = view.wiring?.kind === 'socket' ? curve(to, from) : curve(from, to);
        preview = `<path d="${path.d}" fill="none" stroke="${P.select}" stroke-width="5" stroke-dasharray="8 6" pointer-events="none"/>`;
      }
      if (view.moving) for (const id of view.moving.chain) {
        const mv = game.scene.byId.get(id)!;
        const { delta, snap } = view.moving;
        preview += `<rect x="${mv.x + delta.x}" y="${mv.y + delta.y}" width="${mv.w}" height="${mv.h}" fill="${P.select}" fill-opacity=".16" stroke="${P.select}" stroke-width="3" ${snap ? '' : 'stroke-dasharray="8 6"'} pointer-events="none"/>`;
      }
      if (view.resizing) {
        const v = game.scene.byId.get(view.resizing.id);
        if (v) preview += `<rect x="${v.x}" y="${v.y}" width="${view.resizing.w}" height="${view.resizing.h}" fill="${P.select}" fill-opacity=".1" stroke="${P.select}" stroke-width="3" stroke-dasharray="8 6" pointer-events="none"/>`;
      }
      const sel = view.selected?.kind === 'node' ? game.scene.byId.get(view.selected.id) : undefined;
      if (sel && deckVisible(sel.deck, view.focus) && !view.moving) preview += handles(sel, view.camera.scale, P);
      const body = renderScene(game.scene, view.camera, { P, focus: view.focus, selected: view.selected, wiring: view.wiring, blueprintTool: view.blueprintTool });
      svg.innerHTML = body.replace(/<\/g>$/, `${preview}</g>`);
      svg.dataset.tier = tierOf(view.camera.scale);
      svg.dataset.scale = view.camera.scale.toFixed(3);
    },
    refresh() {
      if (paletteJob !== game.jobKey()) { paletteJob = game.jobKey(); renderPalette(ctx, $('palette')); view.focus = 0; hallCamera = undefined; fitCamera(ctx); view.selected = null; view.wiring = null; }
      $('level-title').textContent = `Job ${game.i + 1}: ${game.job.title}`;
      renderJob(game, $('job'));
      renderCheck(game, $('check'));
      renderLean(game, $('lean'));
      $('undo').toggleAttribute('disabled', !game.history.canUndo);
      $('redo').toggleAttribute('disabled', !game.history.canRedo);
      const decks = $('decks');
      const side = game.deckMode === 'side';
      const button = (attr: string, label: string, active: boolean, enabled = true) => `<button ${attr} aria-pressed="${active}" class="${active ? 'active' : ''}"${enabled ? '' : ' disabled'}>${label}</button>`;
      const modes = button('data-mode="side"', 'Hall', side) + button('data-mode="terraces"', 'Terraces', !side);
      const controls = side ? button('data-field', 'Type field', view.focus === null, game.scene.fields.length > 0) :
        ['All', ...Array.from({ length: game.scene.decks.max + 1 }, (_, n) => `Deck ${n}`)].map((l, n) => button(`data-deck="${n - 1}"`, l, view.focus === (n === 0 ? null : n - 1))).join('');
      const html = `<span class="deck-group">${modes}</span><span class="deck-group">${controls}</span>`;
      if (decks.innerHTML !== html) decks.innerHTML = html;
      $('blueprint').classList.toggle('active', view.blueprintTool);
      $('blueprint').toggleAttribute('hidden', !game.job.allows.blueprint);
      document.documentElement.dataset.theme = view.scheme;
      document.documentElement.dataset.solved = String(game.solved);
      ctx.draw();
    },
  };

  const theme = () => { view.scheme = view.scheme === 'dark' ? 'light' : 'dark'; localStorage.setItem('proof-factory-next:scheme', view.scheme); ctx.refresh(); };
  const toggleBlueprint = () => { if (game.job.allows.blueprint) { view.blueprintTool = !view.blueprintTool; ctx.refresh(); } };
  setupBoard(ctx);
  setupKeys(ctx, { theme, toggleBlueprint });

  const zoom = (s: number) => zoomPreset(ctx, s);
  $('undo').onclick = () => { if (game.undo()) ctx.refresh(); };
  $('redo').onclick = () => { if (game.redo()) ctx.refresh(); };
  $('theme').onclick = theme;
  $('blueprint').onclick = toggleBlueprint;
  $('restart').onclick = () => { view.wiring = null; view.preview = null; game.restart(); ctx.refresh(); };
  $('zoom-overview').onclick = () => zoom(PRESET.far);
  $('zoom-types').onclick = () => zoom(PRESET.closed);
  $('zoom-values').onclick = () => zoom(PRESET.open);
  $('zoom-interior').onclick = () => zoom(PRESET.inside);
  $('fit').onclick = () => { fitCamera(ctx, true); ctx.draw(); };
  $('decks').onclick = (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('button');
    if (!b) return;
    const { mode, deck, field } = b.dataset;
    if (mode === 'side' || mode === 'terraces') {
      if (mode === game.deckMode) return;
      game.setDeckMode(mode);
      view.focus = 0;
      hallCamera = undefined;
      view.wiring = view.preview = null;
      fitCamera(ctx);
    } else if (field !== undefined) {
      if (view.focus === null) {
        view.focus = 0;
        if (hallCamera) view.camera = hallCamera;
        view.wiring = view.preview = null;
        view.selected = null;
      } else {
        hallCamera = { ...view.camera };
        view.focus = null;
        fitCamera(ctx, true);
      }
    } else if (deck !== undefined) view.focus = deck === '-1' ? null : Number(deck);
    ctx.refresh();
    const key = mode ? `[data-mode="${mode}"]` : deck !== undefined ? `[data-deck="${deck}"]` : '[data-field]';
    $('decks').querySelector<HTMLButtonElement>(key)?.focus();
  };
  $('copy-lean-host').onclick = async (e) => { if ((e.target as Element).id === 'copy-lean') await copyLean(game); };
  $('check').onclick = (e) => {
    if ((e.target as Element).id === 'next-job') {
      const [c, i] = game.i + 1 < game.shift.length ? [game.c, game.i + 1] : [game.c + 1, 0];
      game.open(c, i); ctx.refresh();
    }
    const li = (e.target as Element).closest<HTMLElement>('[data-error]');
    if (li) {
      const at = game.result.machines.at(-1)!.problems[Number(li.dataset.error)]?.at;
      if (at?.kind === 'wire') view.selected = { kind: 'wire', id: at.wire };
      else if (at && 'node' in at) view.selected = { kind: 'node', id: at.node };
      ctx.draw();
    }
  };
  const menu = $<HTMLDialogElement>('menu');
  $('menu-btn').onclick = () => { renderMenu(game, $('menu-list')); menu.showModal(); };
  $('menu-close').onclick = () => menu.close();
  $('menu-list').onclick = (e) => {
    const b = (e.target as Element).closest<HTMLElement>('[data-job]');
    if (!b) return;
    const [c, i] = b.dataset.job!.split(':').map(Number);
    menu.close();
    game.open(c, i);
    ctx.refresh();
  };
  addEventListener('resize', () => ctx.draw());

  ctx.refresh();
  (window as unknown as { __next: unknown }).__next = {
    game, view, ctx,
    open(c: number, i: number) { game.open(c, i, true); ctx.refresh(); },
    loadReference() { game.load(game.shift.machine(game.i, { solution: true })); ctx.refresh(); return game.solved; },
    solved: () => game.solved,
  };
  document.body.classList.remove('booting');
}

main().catch((e) => { document.body.classList.remove('booting'); document.body.insertAdjacentHTML('beforeend', `<pre class="fatal">${String(e?.stack ?? e).replace(/</g, '&lt;')}</pre>`); throw e; });
export type { Scheme };
