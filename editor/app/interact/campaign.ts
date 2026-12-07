import type { Scene } from '../../../campaign/schema.mjs';
import type { CampaignFiles } from '../campaign-files.ts';
import type { Shift } from '../../level.ts';
import type { setupScenes } from '../scenes/player.ts';
import type { Job } from '../state.ts';
import type { Ctx, ThemeChoice } from '../view.ts';
import { esc } from '../canvas/render.ts';
import { machineExample, prose, wiringExample } from './dialog.ts';
import type { setupDialog } from './dialog.ts';

// A new player sees the welcome screen before anything of the campaign loads;
// a returning player goes straight back to the saved job. Entering the
// campaign fetches its manifest, which is all the menu reads; a job's shift
// loads when the job opens, one shift at a time.
export function setupCampaign(ctx: Ctx, files: CampaignFiles, dialog: ReturnType<typeof setupDialog>, playScene: ReturnType<typeof setupScenes>, hooks: {
  directStart: boolean;
  resetBoard(opening?: boolean): void;
  theme: { choice(): ThemeChoice; set(choice: ThemeChoice): void };
  leave(): void;
  visit(): void;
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
  const next = (): Job | undefined => { const all = jobs(); return all[all.findIndex(([c, i]) => c === game.c && i === game.i) + 1]; };
  const star = (c: number, i: number) => files.manifest?.stars && game.outline[c].levels[i].star ? ' ★' : '';
  const label = (c: number, i: number) => `Job ${i + 1}: ${game.outline[c].levels[i].title}${star(c, i)}`;
  const shiftLabel = (c: number) => `Shift ${c + 1}: ${game.outline[c].title}`;

  function loading(what: string) {
    dialog.show('Loading', prose(`Loading ${what}…`), [], { escape: false });
  }
  function failed(cause: unknown) {
    const back = started ? menu : welcome;
    dialog.show('Could not load the campaign', `<p>${esc(cause instanceof Error ? cause.message : String(cause))}</p>`, [['Back', back]], { escape: back });
  }

  async function play(shift: Shift, c: number, scene: Scene, last: string) {
    await playScene(shift, c + 1, scene, last);
    game.markScene(shift.chapter.id, scene.id);
  }
  // The scene anchored at `before`, if the player has not seen it.
  const unseen = (shift: Shift, before: string) =>
    shift.chapter.scenes?.find((s) => s.before === before && !game.sawScene(shift.chapter.id, s.id));

  async function open(c: number, i: number, fresh = false) {
    const mine = ++request;
    if (!game.outline[c]?.levels[i]) { c = 0; i = 0; }
    if (!files.shift(c)) loading(game.outline[c].title);
    try { await files.load(c); } catch (cause) { if (mine === request) failed(cause); return; }
    if (mine !== request) return;
    dialog.close();
    hooks.leave();
    const shift = files.shift(c)!;
    const scene = unseen(shift, shift.level(i).id);
    if (scene) await play(shift, c, scene, 'Start job');
    if (mine !== request) return;
    game.open(c, i, fresh);
    started = true;
    won = game.solved;
    alreadyWon = game.isSolved(game.c, game.i);
    hooks.resetBoard(true);
    ctx.refresh();
    hooks.visit();
    prepareNext();
  }

  // Builds the next job of this shift while the player reads the board.
  function prepareNext() {
    const { shift, i } = game;
    const idle = window.requestIdleCallback ?? ((f: () => void) => setTimeout(f, 200));
    if (i + 1 < shift.length) idle(() => { if (game.shift === shift) shift.prepare(i + 1); });
  }

  // The player chose the campaign: resume the saved job, or introduce the first.
  async function enter() {
    const mine = ++request;
    loading('the campaign');
    try {
      await files.open();
      const saved = game.saved;
      if (saved) { if (mine === request) await open(...saved); return; }
      await files.load(0);
    } catch (cause) { if (mine === request) failed(cause); return; }
    if (mine !== request) return;
    if (hooks.directStart) startJob(); else intro();
  }

  function welcome() {
    dialog.show('Welcome to Proving with Pipes', prose('Build machines that prove statements and compute results. Learn one topic at a time in the Campaign.'),
      [['Play', enter]], { primary: true, escape: false });
  }

  const firstShift = () => files.shift(0)!;
  const firstGoal = () => prose(firstShift().level(0).intro ?? '');

  // An opening scene states the goal in place of the first job's intro.
  const opens = () => firstShift().chapter.scenes?.some((s) => s.before === firstShift().level(0).id);

  function startJob() {
    dialog.show(label(...first), (opens() ? '' : firstGoal()) + wiringExample + prose(files.manifest!.intro),
      [['Start job', () => open(...first)], ['Back', welcome]], { primary: true, escape: welcome });
  }

  function intro() {
    dialog.show(label(...first), prose(files.manifest!.intro || firstShift().chapter.intro) + machineExample + (opens() ? '' : firstGoal()),
      [['Start job', () => open(...first)], ['Back', welcome]], { primary: true, escape: welcome });
  }

  function levels() {
    const firstUnsolved = jobs().find(([c, i]) => !game.isSolved(c, i));
    const rows = (c: number, before: string) => (game.outline[c].scenes ?? []).filter((s) => s.before === before).map((s) =>
      `<li><button data-scene="${c}:${esc(s.id)}" class="scene-row">▸ ${esc(s.title ?? 'Opening')}</button></li>`).join('');
    const list = game.outline.map((chapter, c) => `<details class="shift"${c === game.c ? ' open' : ''}><summary>${esc(shiftLabel(c))} <span>${chapter.levels.filter((_, i) => game.isSolved(c, i)).length}/${chapter.levels.length}</span></summary><ol>${chapter.levels.map((job, i) => {
      const solved = game.isSolved(c, i);
      const current = game.c === c && game.i === i;
      const isNext = firstUnsolved?.[0] === c && firstUnsolved[1] === i;
      return `${rows(c, job.id)}<li><button data-job="${c}:${i}" class="${solved ? 'done' : ''} ${isNext ? 'next' : ''}" ${current ? 'aria-current="true"' : ''} title="${esc(label(c, i))}${solved ? ' (solved)' : ''}">${i + 1}. ${esc(job.title)}${star(c, i)}${solved ? ' ✓' : ''}</button></li>`;
    }).join('')}${rows(c, 'end')}</ol></details>`).join('');
    dialog.show(`Jobs · ${files.manifest!.title}`, list, [['Back', menu]], { escape: menu, focus: '[aria-current]' });
    document.querySelectorAll<HTMLButtonElement>('#dialog-text [data-job]').forEach((b) => {
      const [c, i] = b.dataset.job!.split(':').map(Number);
      b.onclick = () => open(c, i);
    });
    document.querySelectorAll<HTMLButtonElement>('#dialog-text [data-scene]').forEach((b) => {
      const [c, id] = b.dataset.scene!.split(':');
      b.onclick = () => replay(Number(c), id);
    });
  }

  // Replays over the Jobs list, which stays open underneath.
  async function replay(c: number, id: string) {
    const mine = ++request;
    let shift: Shift;
    try { shift = await files.load(c); } catch (cause) { if (mine === request) failed(cause); return; }
    // The open job's shift stays the one held.
    if (game.opened && game.c !== c) files.load(game.c).catch(() => {});
    const scene = shift.chapter.scenes?.find((s) => s.id === id);
    if (mine === request && scene) await play(shift, c, scene, 'Done');
  }

  const following = () => won ? next() : undefined;

  // The closing scene follows the last job, once the player moves on from it.
  const closing = () => game.i === game.shift.length - 1 ? unseen(game.shift, 'end') : undefined;
  async function close(scene: Scene) {
    dialog.close();
    await play(game.shift, game.c, scene, 'Done');
  }
  async function advance(job: Job) {
    const scene = closing();
    if (scene) await close(scene);
    await open(...job);
  }

  const themes: [ThemeChoice, string][] = [['light', 'Light'], ['dark', 'Dark'], ['system', 'System']];
  function menu() {
    const job = following();
    const where = `<p class="menu-where"><span>${esc(shiftLabel(game.c))}</span><strong>${esc(label(game.c, game.i))}${game.solved ? ' ✓' : ''}</strong></p>`;
    const theme = `<div class="theme-choice" role="group" aria-label="Theme">${themes.map(([value, name]) =>
      `<button type="button" data-theme-choice="${value}" aria-pressed="${hooks.theme.choice() === value}">${name}</button>`).join('')}</div>`;
    dialog.show('Menu', (started ? where : '') + theme, [
      ...(job ? [['Next job', () => advance(job)] as [string, () => void]] : []),
      ['Jobs', levels],
      ['Restart job…', () => dialog.show('Restart this job?', prose('The wires and blocks on this board will be reset.'),
        [['Cancel', menu], ['Restart', () => open(game.c, game.i, true)]], { escape: menu })],
      ['About', () => dialog.show('About Proving with Pipes', '<a href="https://jesyspa.dev">jesyspa.dev</a>', [
        ...(hooks.showPrivacy ? [['Privacy', hooks.showPrivacy] as [string, () => void]] : []),
        ['Back', menu],
      ], { escape: menu })],
      ['Close'],
    ], { stacked: true });
    const boxes = document.querySelectorAll<HTMLButtonElement>('#dialog-text [data-theme-choice]');
    for (const box of boxes) box.onclick = () => {
      hooks.theme.set(box.dataset.themeChoice as ThemeChoice);
      for (const b of boxes) b.setAttribute('aria-pressed', String(b === box));
    };
  }

  function refresh() {
    const justSolved = started && !won && game.solved;
    won ||= justSolved;
    nextButton.hidden = !started || !following();
    if (!justSolved) return;
    const { chapter } = game.shift;
    const unsolved = chapter.levels.filter((_, i) => !game.isSolved(game.c, i)).length;
    const complete = !alreadyWon && !unsolved;
    const ending = unsolved ? `Last job of ${chapter.title}: ${unsolved} ${unsolved === 1 ? 'job is' : 'jobs are'} still unsolved.` : `Shift complete: ${chapter.title}.`;
    const outro = ((game.job.outro ?? '') + (complete || game.i === game.shift.length - 1 ? `\n\n${ending}` : '')).trim();
    const after = (action: () => void) => () => { dialog.close(); hooks.afterOutro(complete ? chapter.title : null, action); };
    const job = following();
    // With no job to move on to, leaving the outro is the end of the shift.
    const last = job ? undefined : closing();
    const stay = after(last ? () => close(last) : () => {});
    dialog.show(`Solved: ${game.job.title}`, prose(outro), [
      ...(job ? [['Next job', after(() => advance(job))] as [string, () => void]] : []),
      ['Stay here', stay],
    ], { primary: !!job, escape: stay });
  }

  menuButton.onclick = menu;
  nextButton.onclick = () => { const job = following(); if (job) advance(job); };
  helpButton.onclick = () => dialog.show('Help · Wiring', prose('Drag from an outlet to a socket, or click the two ports in turn.') + wiringExample, [['Close']]);
  return {
    open, refresh,
    start: () => game.returning ? enter() : welcome(),
    // Reference loads inspect the finished machine without the outro covering it.
    skipOutro() { won = game.solved; },
  };
}
