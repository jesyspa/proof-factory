import type { Scene } from '../../../campaign/schema.mjs';
import type { CampaignFiles } from '../campaign-files.ts';
import type { Shift } from '../../level.ts';
import type { setupScenes } from '../scenes/player.ts';
import type { Job } from '../state.ts';
import type { Ctx, ThemeChoice } from '../view.ts';
import { esc } from '../canvas/render.ts';
import { aboutText, controlsTable, prose } from './dialog.ts';
import type { setupDialog } from './dialog.ts';

// A new player sees the main menu before anything of the campaign loads;
// a returning player goes straight back to the saved job, and reaches the
// main menu from the Menu. The sandbox page opens its board at once. Entering the
// campaign fetches its manifest, which is all the menu reads; a job's shift
// loads when the job opens, one shift at a time.
export function setupCampaign(ctx: Ctx, files: CampaignFiles, dialog: ReturnType<typeof setupDialog>, playScene: ReturnType<typeof setupScenes>, hooks: {
  resetBoard(opening?: boolean): void;
  theme: { choice(): ThemeChoice; set(choice: ThemeChoice): void };
  leave(): void;
  visit(): void;
  sandbox: boolean;
  menuFirst: boolean;
  openSandbox(): void;
  openMainMenu(): void;
  showPrivacy?: () => void;
  afterOutro(shift: string | null, action: () => void): void;
}, menuButton: HTMLButtonElement, helpButton: HTMLButtonElement, nextButton: HTMLButtonElement) {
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
  const label = (c: number, i: number) => `Job ${i + 1}: ${game.outline[c].levels[i].title}${star(c, i)}`;
  const shiftLabel = (c: number) => `Shift ${c + 1}: ${game.outline[c].title}`;

  function loading(what: string) {
    dialog.show('Loading', prose(`Loading ${what}…`), [], { escape: false, screen: !started });
  }
  function failed(cause: unknown) {
    const back = started ? menu : welcome;
    dialog.show('Could not load the campaign', `<p>${esc(cause instanceof Error ? cause.message : String(cause))}</p>`, [['Back', back]], { escape: back, screen: !started });
  }

  // A scene shows the version it showed before; a first showing is the short
  // version if the player has played another scene that introduces the same thing.
  async function play(shift: Shift, c: number, scene: Scene, last: string) {
    const seen = game.sceneVariant(shift.chapter.id, scene.id);
    const variant = seen ?? (scene.short && game.sawIntro(scene.introduces!) ? 'short' : 'full');
    await playScene(shift, c + 1, variant === 'short' ? { ...scene, beats: scene.short! } : scene, last);
    game.markScene(shift.chapter.id, scene.id, variant, scene.introduces);
  }
  // The scene anchored at `before`, if the player has not seen it.
  const unseen = (shift: Shift, before: string) =>
    shift.chapter.scenes?.find((s) => s.before === before && !game.sawScene(shift.chapter.id, s.id));

  // `skipScenes` marks an unseen opening scene as seen instead of playing it.
  async function open(c: number, i: number, fresh = false, skipScenes = false) {
    const mine = ++request;
    if (!game.outline[c]?.levels[i]) { c = 0; i = 0; }
    if (!files.shift(c)) loading(game.outline[c].title);
    try { await files.load(c); } catch (cause) { if (mine === request) failed(cause); return; }
    if (mine !== request) return;
    dialog.close();
    hooks.leave();
    const shift = files.shift(c)!;
    const scene = unseen(shift, shift.level(i).id);
    if (scene && skipScenes) game.markScene(shift.chapter.id, scene.id);
    else if (scene) await play(shift, c, scene, 'Start job');
    if (mine !== request) return;
    game.open(c, i, fresh);
    started = true;
    won = game.solved;
    alreadyWon = game.isSolved(game.c, game.i);
    hooks.resetBoard(true);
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
    dialog.show('Welcome to the factory', prose('You run a factory whose machines are wired together from blocks.\n\nThe work comes in shifts: a shift is a set of related jobs.'),
      [['Start', enter], ['Back', welcome]], { primary: true, escape: welcome, screen: true });
  }

  function welcome() {
    dialog.show('Proving with Pipes', themeChoice(), [
      ['Campaign (suggested)', () => started ? dialog.close() : game.returning ? enter() : intro()],
      ['Sandbox', hooks.openSandbox],
    ], { primary: true, stacked: true, escape: started ? undefined : false, screen: !started });
    themeButtons();
  }

  function levels() {
    const firstUnsolved = jobs().find(([c, i]) => game.isOpen(c) && !game.isSolved(c, i));
    const rows = (c: number, before: string) => (game.outline[c].scenes ?? []).filter((s) => s.before === before).map((s) =>
      `<li><button data-scene="${c}:${esc(s.id)}" class="scene-row"${game.isOpen(c) ? '' : ' disabled'}>▸ ${esc(s.title ?? 'Opening')}</button></li>`).join('');
    const unlocked = game.openShifts();
    const list = game.outline.map((chapter, c) => `<details class="shift${unlocked[c] ? '' : ' locked'}"${c === game.c ? ' open' : ''}><summary>${unlocked[c] ? '' : '🔒 '}${esc(shiftLabel(c))} <span>${chapter.levels.filter((_, i) => game.isSolved(c, i)).length}/${chapter.levels.length}</span></summary><ol>${chapter.levels.map((job, i) => {
      const solved = game.isSolved(c, i);
      const current = game.c === c && game.i === i;
      const isNext = firstUnsolved?.[0] === c && firstUnsolved[1] === i;
      return `${rows(c, job.id)}<li><button data-job="${c}:${i}" class="${solved ? 'done' : ''} ${isNext ? 'next' : ''}" ${unlocked[c] ? '' : 'disabled'} ${current ? 'aria-current="true"' : ''} title="${esc(label(c, i))}${solved ? ' (solved)' : ''}">${i + 1}. ${esc(job.title)}${star(c, i)}${solved ? ' ✓' : ''}</button></li>`;
    }).join('')}${rows(c, 'end')}</ol></details>`).join('');
    dialog.show(`Jobs · ${files.manifest!.title}`, list, [['Back', menu]], { escape: menu, focus: '[aria-current]', screen: true });
    document.querySelectorAll<HTMLButtonElement>('#dialog-text [data-job]').forEach((b) => {
      const [c, i] = b.dataset.job!.split(':').map(Number);
      b.onclick = () => open(c, i);
    });
    document.querySelectorAll<HTMLButtonElement>('#dialog-text [data-scene]').forEach((b) => {
      const [c, id] = b.dataset.scene!.split(':');
      b.onclick = () => replay(Number(c), id);
    });
  }

  // Replays over the Jobs list, then opens the job the scene introduces. A
  // closing scene has none, and returns to the list.
  async function replay(c: number, id: string) {
    const mine = ++request;
    let shift: Shift;
    try { shift = await files.load(c); } catch (cause) { if (mine === request) failed(cause); return; }
    // The open job's shift stays the one held.
    if (game.opened && game.c !== c) files.load(game.c).catch(() => {});
    const scene = shift.chapter.scenes?.find((s) => s.id === id);
    if (mine !== request || !scene) return;
    const job = shift.chapter.levels.findIndex((l) => l.id === scene.before);
    await play(shift, c, scene, job < 0 ? 'Done' : 'Start job');
    if (mine === request && job >= 0) await open(c, job);
  }

  const following = () => won ? next() : undefined;

  // The closing scene follows the last job, once the player moves on from it.
  const closing = () => game.i === game.shift.length - 1 ? unseen(game.shift, 'end') : undefined;
  // A completed shift whose end waits for its closing scene.
  let owed: string | null = null;
  // Plays a closing scene still to come, ends a completed shift, then goes on.
  async function finish(then: () => void) {
    const scene = closing(), title = owed;
    owed = null;
    dialog.close();
    if (!scene) { hooks.afterOutro(title, then); return; }
    await play(game.shift, game.c, scene, 'Done');
    if (!title) { then(); return; }
    const done = () => { dialog.close(); hooks.afterOutro(title, then); };
    dialog.show('Shift complete', prose(title), [['Continue', done]], { primary: true, escape: done });
  }
  const advance = (job: Job) => finish(() => { open(...job); });

  function menu() {
    const job = following();
    const where = `<p class="menu-where"><span>${esc(shiftLabel(game.c))}</span><strong>${esc(label(game.c, game.i))}${game.solved ? ' ✓' : ''}</strong></p>`;
    dialog.show('Menu', (started && !hooks.sandbox ? where : '') + themeChoice(), [
      ...(job ? [['Next job', () => advance(job)] as [string, () => void]] : []),
      ...(hooks.sandbox ? [] : [['Jobs', levels] as [string, () => void]]),
      [hooks.sandbox ? 'Clear board…' : 'Restart job…', () => dialog.show(hooks.sandbox ? 'Clear the board?' : 'Restart this job?', prose(hooks.sandbox ? 'Every block and wire on this board will be removed.' : 'The wires and blocks on this board will be reset.'),
        [['Cancel', menu], ['Restart', () => open(game.c, game.i, true)]], { escape: menu })],
      ['About', () => dialog.show('About Proving with Pipes', aboutText, [
        ...(hooks.showPrivacy ? [['Privacy', hooks.showPrivacy] as [string, () => void]] : []),
        ['Back', menu],
      ], { escape: menu })],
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
    if (!justSolved) return;
    const { chapter } = game.shift;
    const unsolved = chapter.levels.filter((_, i) => !game.isSolved(game.c, i)).length;
    const complete = !alreadyWon && !unsolved;
    // With a closing scene to come, the shift is not over yet.
    const scene = closing();
    const ending = unsolved ? `Last job of ${chapter.title}: ${unsolved} ${unsolved === 1 ? 'job is' : 'jobs are'} still unsolved.` : `Shift complete: ${chapter.title}.`;
    const said = unsolved ? game.i === game.shift.length - 1 : !scene && (complete || game.i === game.shift.length - 1);
    const outro = ((game.job.outro ?? '') + (said ? `\n\n${ending}` : '')).trim();
    owed = complete ? chapter.title : null;
    const job = following();
    // After the campaign's last job there is no board to go on to: the Jobs list.
    const onward = () => finish(() => { if (job) open(...job); else levels(); });
    // With no job to move on to, leaving the outro is the end of the shift.
    const stay = scene ? job ? dialog.close : onward : () => finish(() => {});
    dialog.show(`Solved: ${game.job.title}`, prose(outro), [
      ...(job ? [['Next job', onward] as [string, () => void]] : []),
      [scene && !job ? 'Finish' : 'Stay here', stay],
    ], { primary: !!(job || scene), escape: stay, aside: true });
  }

  menuButton.onclick = menu;
  nextButton.onclick = () => { const job = following(); if (job) advance(job); };
  helpButton.onclick = () => dialog.show('Controls', controlsTable(game.opened && (game.layers?.max ?? 0) > 0), [['Close']]);
  return {
    open, refresh,
    start: () => hooks.sandbox || (game.returning && !hooks.menuFirst) ? enter() : welcome(),
    // Reference loads inspect the finished machine without the outro covering it.
    skipOutro() { won = game.solved; },
  };
}
