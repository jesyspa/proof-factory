import type { Scene } from '../../../campaign/schema.mjs';
import type { CampaignFiles } from '../campaign-files.ts';
import type { Shift } from '../../level.ts';
import type { BoardPose, SceneLanding } from '../canvas/framing.ts';
import type { setupScenes } from '../scenes/player.ts';
import type { Job } from '../state.ts';
import type { Ctx, ThemeChoice } from '../view.ts';
import { esc } from '../canvas/render.ts';
import { PALETTES } from '../canvas/theme.ts';
import { setupMap } from './campaign-map.ts';
import type { MapView } from './campaign-map.ts';
import { aboutText, prose } from './dialog.ts';
import type { setupDialog } from './dialog.ts';
import { allControls, controlsTable, helpControls } from './help.ts';
import { welcomeHTML } from './welcome.ts';

// Every visit opens on the main menu, before anything of the campaign loads;
// a returning player continues the saved job from it. The sandbox page opens its board at once. Entering the
// campaign fetches its manifest, which is all the menu reads; a job's shift
// loads when the job opens, one shift at a time.
export function setupCampaign(ctx: Ctx, files: CampaignFiles, dialog: ReturnType<typeof setupDialog>, playScene: ReturnType<typeof setupScenes>, hooks: {
  prepareBoard(): SceneLanding;
  welcomeBoard(from?: BoardPose): void;
  theme: { choice(): ThemeChoice; set(choice: ThemeChoice): void };
  leave(): void;
  visit(): void;
  sandbox: boolean;
  openSandbox(): void;
  openMainMenu(): void;
  showPrivacy?: () => void;
  afterOutro(shift: string | null, action: () => void): void;
}, menuButton: HTMLButtonElement, helpButton: HTMLButtonElement, nextButton: HTMLButtonElement, introButton: HTMLButtonElement, drawMap = setupMap) {
  const { game, view } = ctx;
  let started = false;
  let won = false;
  let alreadyWon = false;
  let request = 0; // the latest load the player asked for; earlier ones are dropped
  const first: Job = [0, 0];
  const jobs = () => game.outline.flatMap((shift, c) => shift.levels.map((_, i): Job => [c, i]));
  // The job after the open one, unless it starts a shift that is still locked.
  const next = (): Job | undefined => {
    const all = jobs();
    const job = all[all.findIndex(([c, i]) => c === game.c && i === game.i) + 1];
    return job && (job[0] === game.c || game.isOpen(job[0])) ? job : undefined;
  };
  const star = (c: number, i: number) => files.manifest?.stars && game.outline[c].levels[i].star ? ' ★' : '';
  const label = (c: number, i: number) => `Level ${i + 1}: ${game.outline[c].levels[i].title}${star(c, i)}`;
  // The campaign map, drawn the first time it is wanted.
  let mapUi: ReturnType<typeof setupMap> | undefined;
  const map = () => mapUi ??= drawMap(game, () => !!files.manifest?.stars, { openJob: (c, i) => { open(c, i); }, replay: (c, id) => { replay(c, id); }, menu });
  const shiftLabel = (c: number) => game.outline[c].title;

  function loading(what: string) {
    dialog.show('Loading', prose(`Loading ${what}…`), [], { escape: false, screen: !started });
  }
  function failed(cause: unknown) {
    const back = started ? menu : welcome;
    dialog.show('Could not load the campaign', `<p>${esc(cause instanceof Error ? cause.message : String(cause))}</p>`, [['Back', back]], { escape: back, screen: !started });
  }

  // A scene shows the version it showed before; a first showing is the short
  // version if the player has played another scene that introduces the same thing.
  async function play(shift: Shift, c: number, scene: Scene, last: string, landing?: SceneLanding) {
    const seen = game.sceneVariant(shift.chapter.id, scene.id);
    const variant = seen ?? (scene.short && game.sawIntro(scene.introduces!) ? 'short' : 'full');
    const from = await playScene(shift, c + 1, variant === 'short' ? { ...scene, beats: scene.short! } : scene, last, landing);
    game.markScene(shift.chapter.id, scene.id, variant, scene.introduces);
    return from;
  }
  // The scene anchored at `before`, if the player has not seen it.
  const unseen = (shift: Shift, before: string) =>
    shift.chapter.scenes?.find((s) => s.before === before && !game.sawScene(shift.chapter.id, s.id));

  // `skipScenes` marks an unseen opening scene as seen instead of playing it.
  async function open(c: number, i: number, fresh = false, skipScenes = false, from?: BoardPose, replayScene?: Scene) {
    const mine = ++request;
    if (!game.outline[c]?.levels[i]) { c = 0; i = 0; }
    if (!files.shift(c)) loading(game.outline[c].title);
    try { await files.load(c); } catch (cause) { if (mine === request) failed(cause); return; }
    if (mine !== request) return;
    dialog.close();
    mapUi?.close();
    hooks.leave();
    const shift = files.shift(c)!;
    const scene = replayScene ?? unseen(shift, shift.level(i).id);
    if (scene && skipScenes) game.markScene(shift.chapter.id, scene.id);
    game.open(c, i, fresh);
    started = true;
    won = game.solved;
    alreadyWon = game.isSolved(game.c, game.i);
    const landing = hooks.prepareBoard();
    if (scene && !skipScenes) {
      from = await play(shift, c, scene, 'Start level', landing);
      if (mine !== request) return;
      refresh();
    }
    hooks.welcomeBoard(from);
    hooks.visit();
    prepareNext();
  }

  // Builds the next job of this shift while the player reads the board.
  function prepareNext() {
    const { shift, i } = game;
    const idle = window.requestIdleCallback ?? ((f: () => void) => setTimeout(f, 200));
    if (i + 1 < shift.length) idle(() => { if (game.shift === shift) shift.prepare(i + 1); });
  }

  // The player chose the campaign: resume the saved job, or open the first.
  async function enter() {
    const mine = ++request;
    loading('the campaign');
    try {
      await files.open();
      if (mine === request) await open(...(game.saved ?? first));
    } catch (cause) { if (mine === request) failed(cause); }
  }

  const themes: [ThemeChoice, string][] = [['light', 'Light'], ['dark', 'Dark'], ['system', 'System']];
  // The theme buttons of the main menu and the Menu; `where` is the dialog's own text above them.
  function themeButtons() {
    const boxes = document.querySelectorAll<HTMLButtonElement>('#dialog-text [data-theme-choice]');
    for (const box of boxes) box.onclick = () => {
      hooks.theme.set(box.dataset.themeChoice as ThemeChoice);
      for (const b of boxes) b.setAttribute('aria-pressed', String(b === box));
    };
  }
  const themeChoice = () => `<div class="theme-choice" role="group" aria-label="Theme">${themes.map(([value, name]) =>
    `<button type="button" data-theme-choice="${value}" aria-pressed="${hooks.theme.choice() === value}">${name}</button>`).join('')}</div>`;

  // Before the first job, a word on what the player is doing.
  function intro() {
    dialog.show('Build pipelines that compute', welcomeHTML(PALETTES[view.scheme]),
      [['Start', enter], ['Back', welcome]], { primary: true, escape: welcome, screen: true, split: true, note: 'This game is in early development. I\'d love to hear your feedback!' });
  }

  function about() {
    dialog.show('About Proving with Pipes', aboutText, [
      ...(hooks.showPrivacy ? [['Privacy', hooks.showPrivacy] as [string, () => void]] : []),
      ['Back', welcome],
    ], { escape: welcome });
  }

  function welcome() {
    dialog.show('Proving with Pipes', themeChoice(), [
      [started || game.returning ? 'Continue' : 'Campaign (suggested)', () => started ? dialog.close() : game.returning ? enter() : intro()],
      ['Sandbox', hooks.openSandbox],
      ['About', about],
    ], { primary: true, stacked: true, below: true, escape: started ? undefined : false, screen: !started });
    themeButtons();
  }

  // The map of the campaign over the board, on the open job's shift unless told otherwise.
  function levels(view: MapView = {}) {
    dialog.close();
    map().show(view);
  }

  // Replays over the map, then opens the job the scene introduces. A
  // closing scene has none, and returns to the map.
  async function replay(c: number, id: string) {
    const mine = ++request;
    let shift: Shift;
    try { shift = await files.load(c); } catch (cause) { if (mine === request) failed(cause); return; }
    const scene = shift.chapter.scenes?.find((s) => s.id === id);
    if (mine !== request || !scene) return;
    const job = shift.chapter.levels.findIndex((l) => l.id === scene.before);
    if (job < 0) {
      // A closing scene leaves the current job open and its shift held.
      if (game.opened && game.c !== c) files.load(game.c).catch(() => {});
      await play(shift, c, scene, 'Done');
    } else await open(c, job, false, false, undefined, scene);
  }

  // The latest slides before the open job that the player has seen.
  const lastIntro = () => {
    const { chapter } = game.shift;
    const before = (s: Scene) => chapter.levels.findIndex((l) => l.id === s.before);
    return chapter.scenes?.filter((s) => before(s) >= 0 && before(s) <= game.i && game.sawScene(chapter.id, s.id))
      .sort((a, b) => before(a) - before(b)).at(-1);
  };

  const following = () => won ? next() : undefined;

  // The closing scene follows the last job, once the player moves on from it.
  const closing = () => game.i === game.shift.length - 1 ? unseen(game.shift, 'end') : undefined;
  // A completed shift whose end waits for its closing scene.
  let owed: string | null = null;
  // Plays a closing scene still to come, ends a completed shift, then goes on:
  // after a completed shift, to the map, which shows what it opened; with
  // `stay`, nowhere.
  async function finish(next: (from?: BoardPose) => void, stay = false) {
    const scene = closing(), title = owed, c = game.c;
    const then = title && !stay ? () => levels({ landing: c }) : next;
    owed = null;
    dialog.close();
    if (!scene) { hooks.afterOutro(title, then); return; }
    const from = await play(game.shift, game.c, scene, 'Done');
    if (!title) { then(from); return; }
    const done = () => { dialog.close(); hooks.afterOutro(title, then); };
    dialog.show('Topic complete', prose(title), [['Continue', done]], { primary: true, escape: done });
  }
  const advance = (job: Job) => finish(from => { open(...job, false, false, from); });

  function menu() {
    const job = following();
    const where = `<p class="menu-where"><span>${esc(shiftLabel(game.c))}</span><strong>${esc(label(game.c, game.i))}${game.solved ? ' ✓' : ''}</strong></p>`;
    dialog.show('Menu', (started && !hooks.sandbox ? where : '') + themeChoice(), [
      ...(job ? [['Next level', () => advance(job)] as [string, () => void]] : []),
      [hooks.sandbox ? 'Clear board…' : 'Restart level…', () => dialog.show(hooks.sandbox ? 'Clear the board?' : 'Restart this level?', prose(hooks.sandbox ? 'Every block and pipe on this board will be removed.' : 'The pipes and blocks on this board will be reset.'),
        [['Cancel', menu], ['Restart', () => open(game.c, game.i, true)]], { escape: menu })],
      ...(hooks.sandbox ? [] : [['Campaign overview', () => levels()] as [string, () => void]]),
      ['Main menu', hooks.sandbox ? hooks.openMainMenu : welcome],
      ['Close'],
    ], { stacked: true });
    themeButtons();
  }

  function refresh() {
    // The sandbox's one job is never finished.
    const justSolved = started && !won && game.solved && !hooks.sandbox;
    won ||= justSolved;
    nextButton.hidden = !started || !following();
    introButton.hidden = !started || hooks.sandbox || !lastIntro();
    if (!justSolved) return;
    const { chapter } = game.shift;
    const unsolved = chapter.levels.filter((_, i) => !game.isSolved(game.c, i)).length;
    const complete = !alreadyWon && !unsolved;
    // With a closing scene to come, the shift is not over yet.
    const scene = closing();
    const ending = unsolved ? `Last level of ${chapter.title}: ${unsolved} ${unsolved === 1 ? 'level is' : 'levels are'} still unsolved.` : `Topic complete: ${chapter.title}.`;
    const said = unsolved ? game.i === game.shift.length - 1 : !scene && (complete || game.i === game.shift.length - 1);
    const outro = ((game.job.outro ?? '') + (said ? `\n\n${ending}` : '')).trim();
    owed = complete ? chapter.title : null;
    const job = following();
    // After the campaign's last job there is no board to go on to: the map.
    const onward = () => finish(from => { if (job) open(...job, false, false, from); else levels(); });
    // With no job to move on to, leaving the outro is the end of the shift.
    const stay = scene ? job ? dialog.close : onward : () => finish(() => {}, true);
    dialog.show(`Solved: ${game.job.title}`, prose(outro), [
      ...(job ? [['Next level', onward] as [string, () => void]] : []),
      [scene && !job ? 'Finish' : 'Stay here', stay],
    ], { primary: !!(job || scene), escape: stay, aside: true });
  }

  menuButton.onclick = menu;
  nextButton.onclick = () => { const job = following(); if (job) advance(job); };
  introButton.onclick = () => { const scene = lastIntro(); if (scene) play(game.shift, game.c, scene, 'Done'); };
  helpButton.onclick = () => {
    const groups = hooks.sandbox || !game.opened ? allControls() : helpControls(game.outline, game.c, game.i, files.manifest?.hint !== false);
    const canReveal = groups.some(({ rows }) => rows.some(({ status }) => status === 'unmet'));
    function reveal() {
      const all = document.querySelector('#dialog-text .controls')!.toggleAttribute('data-show-all');
      document.querySelector('#help-show-all')!.setAttribute('aria-pressed', String(all));
    }
    dialog.show('Controls', controlsTable(groups), canReveal ? [['Show all', reveal, 'help-show-all'], ['Close']] : [['Close']]);
    document.querySelector('#help-show-all')?.setAttribute('aria-pressed', 'false');
  };
  return {
    open, refresh,
    start: () => hooks.sandbox ? enter() : welcome(),
    // Reference loads inspect the finished board without the outro covering it.
    skipOutro() { won = game.solved; },
  };
}
