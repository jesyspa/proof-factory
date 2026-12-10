// Connect the page to the game and board. Nothing of the campaign loads
// until the player chooses it.
import { CampaignFiles } from './campaign-files.ts';
import { setupLeanPanel } from './lean-panel.ts';
import { moveAim, setupBoard } from './interact/drag.ts';
import { setupBoardFocus } from './interact/board-focus.ts';
import { setupBehavior } from './interact/behavior.ts';
import { setupExamples } from './interact/examples.ts';
import { wireTargets } from './interact/wire.ts';
import { setupCampaign } from './interact/campaign.ts';
import { setupDialog } from './interact/dialog.ts';
import { setupScenes } from './scenes/player.ts';
import { setupFirstUse } from './interact/first-use.ts';
import { setupHint } from './interact/hint.ts';
import { setupKeyboard } from './interact/keyboard.ts';
import { setupLayerRange } from './interact/layer-range.ts';
import { setupPalette } from './interact/palette.ts';
import { renderJob, renderProgress } from './interact/panel.ts';
import { setupPlaytest } from './interact/playtest.ts';
import { setupProblems } from './interact/problems.ts';
import { setupRefusal } from './interact/refusal.ts';
import { setupSelection } from './interact/selection.ts';
import { setupHoverActions } from './interact/hover-actions.ts';
import { setupToolbar } from './interact/toolbar.ts';
import { currentDraft, placementOutcome, placementAreas, sizesOnPlacement } from './interact/placement.ts';
import { tierWeights } from './camera.ts';
import type { BoardPose } from './canvas/framing.ts';
import { detailKey, aimed, ghost, gripTransform, previewPath, renderCarried, renderPlacementAreas, renderScene, sizing, pinned, pinHint } from './canvas/render.ts';
import { K } from './canvas/geometry.ts';
import { PALETTES } from './canvas/theme.ts';
import type { Scheme } from './canvas/theme.ts';
import { Game } from './state.ts';
import type { ShiftSource } from './state.ts';
import type { Ctx, ThemeChoice, View } from './view.ts';

const $ = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;

// The campaign editor's board page puts its own job on this page's board.
interface Authoring { files: ShiftSource; start(app: { ctx: Ctx; reset(): void }): void }

function main() {
  const authoring = (window as unknown as { authoring?: Authoring }).authoring;
  // `?sandbox` opens an empty board with every block.
  const params = new URLSearchParams(location.search);
  const sandbox = !authoring && params.has('sandbox');
  const campaignId = sandbox ? 'sandbox' : 'main';
  const files = (authoring?.files ?? (sandbox ? new CampaignFiles('sandbox', '/campaign/sandbox/')
    : new CampaignFiles(campaignId, '/campaign/', 'campaign.json'))) as CampaignFiles;
  // Keep openings and edits responsive: route what fits in a frame, then finish the wires between frames.
  const game = new Game(files, authoring ? null : localStorage, campaignId, 12);
  game.freePlay = !authoring && !!document.querySelector('meta[name="proving-with-pipes-free-play"]');
  let refining = 0;
  const refine = () => {
    refining = 0;
    if (game.refineRoutes(12)) ctx.draw();
    else if (game.routesPending) refining = window.setTimeout(refine);
  };
  const view: View = {
    camera: { x: 0, y: 0, scale: 1 }, scheme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
    selected: null, wiring: null, feeding: null, placing: null, carry: { raise: 0, at: null }, preview: null, moving: null, resizing: null, dividing: null,
  };
  const svg = $<SVGSVGElement>('board');
  // The camera moves one root group. The scene is redrawn only when what it
  // shows changes; previews of drags, wires and placements have their own layer.
  svg.innerHTML = '<g data-camera=""><g data-scene=""></g><g data-placement-areas="" pointer-events="none" aria-hidden="true"></g><g data-preview="" pointer-events="none"></g></g>';
  const cameraLayer = svg.firstElementChild as SVGGElement;
  const [sceneLayer, placementLayer, previewLayer] = cameraLayer.children as unknown as [SVGGElement, SVGGElement, SVGGElement];
  let drawn: unknown[] = [], areasShown: unknown[] = [];
  let gripScale = NaN, previewShown = '';
  // What the side panels show besides the camera: a frame that changes only
  // the camera updates only the controls that follow it.
  let panelsShown: unknown[] = [];
  const panelState = () => [game.scene, game.machine, JSON.stringify(view.selected), view.wiring, view.placing, view.feeding,
    !!view.moving, view.preview?.dragging, view.carry.at?.x, view.carry.at?.y, view.scheme];
  let panelsStale = true;
  const leanPanel = setupLeanPanel(game, $('lean-box'), $('lean'), $('selection-lean'), $('lean-note'), () => {
    const selected = view.selected;
    return selected?.kind === 'node' && !selected.outlet ? selected.id : null;
  }, $('lean-btn'));

  // A moved part and everything standing in it.
  const carriedIds = (root: string) => {
    const full = game.scene.full ?? game.scene, ids = new Set([root]);
    for (const v of full.nodes) if (v.holder !== undefined && ids.has(v.holder)) ids.add(v.id);
    return ids;
  };
  // While a part is moved, its old place is faint and its old wires are gone.
  let carried = '';
  const markCarried = () => {
    const id = view.moving?.chain[0];
    if (!id && !carried) return;
    carried = id ?? '';
    for (const el of sceneLayer.querySelectorAll('.carried, .rewired')) el.classList.remove('carried', 'rewired');
    if (!id) return;
    const ids = carriedIds(id);
    for (const el of sceneLayer.querySelectorAll('[data-node], [data-socket], [data-outlet]')) {
      const owner = el.getAttribute('data-node') ?? (el.getAttribute('data-socket') ?? el.getAttribute('data-outlet'))!.split('|')[0];
      if (ids.has(owner)) el.classList.add('carried');
    }
    for (const w of game.machine.wires) {
      if (!ids.has(w.from.node) && !ids.has(w.to.node)) continue;
      for (const el of sceneLayer.querySelectorAll(`[data-wire="${CSS.escape(w.id)}"], [data-value="${CSS.escape(w.id)}"]`)) el.classList.add('rewired');
    }
  };

  // The resize mark of the innermost resizable part under the pointer.
  let pointed: string | undefined;
  const markGrip = () => {
    for (const el of sceneLayer.querySelectorAll('.resize-grip.hovered')) el.classList.remove('hovered');
    for (let id = pointed; id !== undefined; id = game.scene.byId.get(id)?.holder) {
      const grip = sceneLayer.querySelector(`.resize-grip[data-resize="${CSS.escape(id)}"]`);
      if (grip) return grip.classList.add('hovered');
    }
  };
  const OWNED = ['data-node', 'data-resize', 'data-addport', 'data-stepnumber', 'data-stepbuild', 'data-divider', 'data-socket', 'data-outlet'];
  const pointAt = (target: EventTarget | null) => {
    const el = (target as Element | null)?.closest(OWNED.map((a) => `[${a}]`).join());
    const id = el && OWNED.map((a) => el.getAttribute(a)).find((v) => v !== null)?.split('|')[0];
    if ((id ?? undefined) === pointed) return;
    pointed = id ?? undefined;
    markGrip();
  };
  svg.addEventListener('pointerover', (e) => pointAt(e.target));
  svg.addEventListener('pointerleave', () => pointAt(null));

  let detailSet = '';
  const ctx: Ctx = {
    game, view, svg,
    draw(countZoom) {
      if (!game.opened) return;
      const P = PALETTES[view.scheme];
      let preview = '';
      if (view.preview) {
        const { from, to, path, dragging } = view.preview;
        // After a click, a pointer still on the picked tag draws no dashes over it.
        const near = !path && !dragging && Math.hypot(to.x - from.x, to.y - from.y) * view.camera.scale < 90;
        if (!near) preview = previewPath(path ?? [from, to], P);
      }
      if (view.moving) for (const id of view.moving.chain) {
        const mv = game.scene.byId.get(id)!;
        const { delta, pointer } = view.moving;
        const { held, aim } = moveAim(ctx, id, delta, pointer);
        // The part itself follows the pointer, settling the last little way
        // where that straightens a wire; it is outlined only when refused.
        const to = aim.box ?? held;
        preview += renderCarried(game.scene, carriedIds(id), { x: to.x - mv.x, y: to.y - mv.y }, view.camera.scale, P);
        preview += aimed(held, aim, P, view.camera.scale, false);
      }
      const draft = currentDraft(game, view);
      const pointer = draft?.press ?? view.carry.at;
      if (view.placing && pointer) {
        const { zone, at, options, aim, held } = placementOutcome(game, view, pointer);
        // A part that is drawn shows only its corner until it has a size.
        const drawn = sizesOnPlacement(view.placing);
        // A part drawn to a size has its outline where it lands, not at the pointer.
        if (!drawn || options.size || !zone) preview += aimed(options.size ? aim.box ?? held : held, aim, P, view.camera.scale);
        if (options.size) preview += sizing({ ...at, ...options.size }, aim, P, view.camera.scale);
        if (drawn && zone) preview += pinned(pointer, P, view.camera.scale);
        if (draft?.hint) preview += pinHint(draft.to ?? draft.press, P, view.camera.scale);
      }
      const areasState = [view.placing, view.feeding, view.moving?.chain[0], game.presentation, game.range];
      if (areasState.some((v, i) => v !== areasShown[i])) {
        areasShown = areasState;
        const dragging = view.placing || view.moving;
        if (dragging || placementLayer.firstChild) placementLayer.innerHTML = dragging
          ? renderPlacementAreas(game.scene.bounds, placementAreas(game, view)) : '';
      }
      if (view.resizing && game.scene.byId.has(view.resizing.id)) preview += ghost(view.resizing, P);
      if (view.dividing) {
        const v = game.scene.byId.get(view.dividing.id);
        if (v) {
          const x = v.x + v.w + K.ARM_GUTTER / 2 + view.dividing.dx;
          preview += previewPath([{ x, y: v.y }, { x, y: v.y + v.h }], P);
        }
      }
      const busy = !!(view.placing || view.wiring || view.moving);
      const { x, y, scale } = view.camera;
      const core = game.result.core;
      const values = examples.values(), outcome = examples.outcome();
      // A player who has finished no job has yet to learn what an orange dot asks.
      const labelOpen = view.placing ? undefined : !game.outline.some((shift, c) => shift.levels.some((_, i) => game.isSolved(c, i)));
      const nameNote = !view.placing && game.nameNoteShows();
      const unknownNote = game.unknownNoteFits();
      const shown = [game.scene, game.machine, core, view.scheme, JSON.stringify(view.selected), view.wiring, busy, firstUse.inputPending, detailKey(game.scene, scale, core), values, outcome, labelOpen, nameNote, unknownNote];
      if (shown.some((v, i) => v !== drawn[i])) {
        drawn = shown;
        board.scene(renderScene(game.scene, scale, {
          P, core, values, outcome, labelOpen, nameNote, unknownNote, selected: view.selected, highlightInput: firstUse.inputPending,
          canAddPort: (id) => !busy && game.canAddPort(id), canStepNumber: (id) => busy ? undefined : game.numberSteps(id), buildSteps: (id) => busy ? undefined : game.buildSteps(id), addPortRefusal: (id) => game.addPortRefusal(id), canResize: (id) => !busy && game.canResize(id), canDivide: !busy,
        }));
        if (sceneLayer.querySelector('.unknown-label')) game.markUnknownNote();
        markTargets();
        markGrip();
        gripScale = scale;
        panelsStale = true; // First-use and hint marks live on scene elements.
      } else if (scale !== gripScale) {
        gripScale = scale;
        const t = gripTransform(scale);
        for (const el of sceneLayer.querySelectorAll('[data-grip]')) el.setAttribute('transform', t);
      }
      markCarried();
      const detail = (1 - tierWeights(scale).far).toFixed(2);
      if (detail !== detailSet) svg.style.setProperty('--zoom-detail', detailSet = detail);
      cameraLayer.setAttribute('transform', `translate(${+(-x * scale).toFixed(1)} ${+(-y * scale).toFixed(1)}) scale(${scale})`);
      if (preview !== previewShown) previewLayer.innerHTML = previewShown = preview;
      board.moved();
      examples.place(view.camera);
      problems.moved();
      svg.dataset.scale = view.camera.scale.toFixed(3);
      const panels = panelState();
      if (panelsStale || panels.some((v, i) => v !== panelsShown[i])) {
        panelsShown = panels; panelsStale = false;
        toolbar.draw(); palette.draw(); keyboard.draw(); layerRange.draw(); selection.draw(); hover.draw(); hint.draw(); firstUse.draw();
      } else {
        toolbar.zoomed(); hint.moved();
      }
      leanPanel.draw();
      playtest.viewChanged?.(countZoom);
      if (game.routesPending && !refining) refining = window.setTimeout(refine);
    },
    refresh() {
      if (!game.opened) return;
      document.documentElement.dataset.theme = view.scheme;
      document.documentElement.dataset.solved = String(game.solved);
      renderProgress(game, $('job-progress'), !sandbox && !authoring);
      refusal.refresh(); toolbar.refresh(); problems.refresh(); hint.refresh(); firstUse.refresh();
      leanPanel.invalidate();
      panelsStale = true;
      ctx.draw();
      playtest.refresh(); campaign.refresh();
      // Last, so that it measures the panels as they now are.
      toolbar.follow();
    },
  };

  // The saved choice, or none to follow the system as it changes; scheme.js applied it before first paint.
  const schemeKey = 'proving-with-pipes-next:scheme';
  const systemDark = matchMedia('(prefers-color-scheme: dark)');
  const themeChoice = (): ThemeChoice => { const saved = localStorage.getItem(schemeKey); return saved === 'light' || saved === 'dark' ? saved : 'system'; };
  const applyTheme = () => {
    const choice = themeChoice();
    view.scheme = choice === 'system' ? (systemDark.matches ? 'dark' : 'light') : choice;
    document.documentElement.dataset.theme = view.scheme;
    ctx.refresh();
  };
  const setTheme = (choice: ThemeChoice) => {
    if (choice === 'system') localStorage.removeItem(schemeKey); else localStorage.setItem(schemeKey, choice);
    applyTheme();
  };
  systemDark.addEventListener('change', () => { if (themeChoice() === 'system') applyTheme(); });
  const theme = () => setTheme(view.scheme === 'dark' ? 'light' : 'dark');
  const behavior = setupBehavior(game, $('job-target'));
  const refusal = setupRefusal(game, svg, $('refusal'));
  const problems = setupProblems(ctx, $('problems-box'), $('faults'), true);
  const playtest = setupPlaytest(ctx, campaignId, problems.current, $('corner'));
  const toolbar = setupToolbar(ctx, document, playtest.count);
  const firstUse = setupFirstUse(ctx);
  const palette = setupPalette(ctx, $('palette'), $('hotbar'));
  const selection = setupSelection(ctx, $('selection-box'), playtest.count);
  const layerRange = setupLayerRange(ctx, $('layer-range'));
  const hover = setupHoverActions(ctx, $('hover-actions'), selection);
  const keyboard = setupKeyboard(ctx, { ...toolbar, theme, selectionKey: (k) => hover.key(k) || selection.key(k) });
  const saveWarning = $('save-warning');
  game.onSaveFailed(() => { saveWarning.hidden = false; });
  $('save-warning-dismiss').addEventListener('click', () => { saveWarning.hidden = true; });
  const dialog = setupDialog($('dialog'));
  const hint = setupHint(ctx, $('job-hint'), () => files.manifest?.hint !== false, playtest.hintPressed);
  const scenes = setupScenes($('scene'), () => PALETTES[view.scheme]);
  const campaign = setupCampaign(ctx, files, dialog, scenes, {
    prepareBoard, welcomeBoard,
    theme: { choice: themeChoice, set: setTheme }, leave: playtest.leave, visit: sandbox ? () => {} : playtest.visit,
    sandbox,
    openSandbox: () => location.assign(`${location.pathname}?sandbox`),
    openMainMenu: () => location.assign(location.pathname),
    afterOutro: playtest.afterOutro, showPrivacy: playtest.showPrivacy,
  }, $('menu-btn'), $('help-btn'), $('next-level'), $('intro-btn'));

  // Closing a note is all a press on it does.
  svg.addEventListener('pointerdown', (e) => {
    if (!(e.target as Element).closest('[data-dismiss-note]')) return;
    e.stopPropagation();
    game.closeNameNote();
    ctx.draw();
  }, true);
  palette.connect(setupBoard(ctx, selection.renameInput));
  const examples = setupExamples(ctx, $('examples'));
  const board = setupBoardFocus(ctx, sceneLayer, $('formula-tooltip'));
  const markTargets = wireTargets(ctx);
  new ResizeObserver(() => { if (game.opened) { toolbar.resize(); toolbar.point(); } }).observe(svg);

  // Title and target stand in the center when a level opens, until the player acts or a few seconds pass.
  const intro = $('level-intro');
  let introTimer = 0;
  const hideIntro = () => { intro.classList.remove('shown'); clearTimeout(introTimer); };
  for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, hideIntro, true);
  function showIntro() {
    const goal = $('job-target').querySelector('p');
    if (!goal || authoring || game.job.title === 'Sandbox') return hideIntro();
    intro.querySelector('h2')!.textContent = game.job.title;
    intro.querySelector('p')!.textContent = goal.textContent;
    intro.classList.add('shown');
    clearTimeout(introTimer);
    introTimer = window.setTimeout(hideIntro, 6000);
  }
  function prepareBoard() {
    hideIntro(); leanPanel.close(); hover.reset();
    toolbar.reset(); palette.reset(); palette.draw(); $('job-title').textContent = game.job.title; renderJob(game, $('job')); behavior.open();
    layerRange.draw();
    // Measure the destination panels before its scene takes the screen.
    ctx.refresh();
    return toolbar.landing();
  }
  function welcomeBoard(from?: BoardPose) {
    toolbar.frame(from); ctx.draw(); showIntro();
  }
  // The corner row wraps where a job's examples are long; the level panel starts under it.
  const corner = $('corner');
  new ResizeObserver(() => document.documentElement.style.setProperty('--corner-h', `${corner.offsetHeight}px`)).observe(corner);
  if (authoring) authoring.start({ ctx, reset: () => { prepareBoard(); welcomeBoard(); } });
  else campaign.start();
  (window as unknown as { __next: unknown }).__next = {
    game, view, ctx,
    files,
    // Opens a fresh board; an unseen opening scene is marked seen, not played.
    async open(c: number, i: number) { await files.open(); await campaign.open(c, i, true, true); },
    loadReference() { game.load(game.shift.machine(game.i, { solution: true })); campaign.skipOutro(); ctx.refresh(); return game.solved; },
    solved: () => game.solved,
  };
  document.body.classList.remove('booting');
}

try { main(); } catch (e) { document.body.classList.remove('booting'); document.body.insertAdjacentHTML('beforeend', `<pre class="fatal">${String((e as Error)?.stack ?? e).replace(/</g, '&lt;')}</pre>`); throw e; }
export type { Scheme };
