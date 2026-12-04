import type { CampaignManifest } from '../../../campaign/schema.mjs';
import type { Ctx } from '../view.ts';
import { esc } from '../render/text.ts';
import { machineExample, prose, wiringExample } from './dialog.ts';
import type { setupDialog } from './dialog.ts';

type Job = [chapter: number, index: number];

export function setupCampaign(ctx: Ctx, manifest: CampaignManifest, dialog: ReturnType<typeof setupDialog>, hooks: {
  directStart: boolean;
  resetBoard(opening?: boolean): void;
  changeTheme(): void;
  leave(): void;
  visit(): void;
  showPrivacy?: () => void;
  afterOutro(shift: string | null, action: () => void): void;
}, menuButton: HTMLButtonElement, helpButton: HTMLButtonElement, nextButton: HTMLButtonElement) {
  const { game, view } = ctx;
  let started = game.hasSavedJob;
  let won = game.solved;
  let alreadyWon = game.isSolved(game.c, game.i);
  const first: Job = [0, 0];
  const jobs = game.shifts.flatMap((shift, c) => shift.chapter.levels.map((_, i): Job => [c, i]));
  const next = () => jobs[jobs.findIndex(([c, i]) => c === game.c && i === game.i) + 1];
  const star = (c: number, i: number) => manifest.stars && game.shifts[c].level(i).star ? ' ★' : '';
  const label = (c: number, i: number) => `Job ${i + 1}: ${game.shifts[c].level(i).title}${star(c, i)}`;

  function open(c: number, i: number, fresh = false) {
    dialog.close();
    hooks.leave();
    game.open(c, i, fresh);
    started = true;
    won = game.solved;
    alreadyWon = game.isSolved(game.c, game.i);
    hooks.resetBoard(true);
    ctx.refresh();
    hooks.visit();
    menuButton.focus({ preventScroll: true });
  }

  function welcome() {
    dialog.show('Welcome to Proving with Pipes', prose('Build machines that prove statements and compute results. Learn one topic at a time in the Campaign.'),
      [['Campaign (recommended)', intro]], { primary: true, escape: false });
  }

  const firstGoal = () => prose(game.shifts[0].level(0).intro)
    + prose('Drag from the input’s type plate to the matching Goal type plate.');

  function intro() {
    dialog.show(label(...first), prose(manifest.intro || game.shifts[0].chapter.intro) + machineExample + firstGoal(),
      [['Play level', () => open(...first)], ['Back', welcome]], { primary: true, escape: welcome });
  }

  function levels() {
    const firstUnsolved = jobs.find(([c, i]) => !game.isSolved(c, i));
    const list = game.shifts.map(({ chapter }, c) => `<details class="shift"${c === game.c ? ' open' : ''}><summary>${esc(chapter.title)} <span>${chapter.levels.filter((_, i) => game.isSolved(c, i)).length}/${chapter.levels.length}</span></summary><ol>${chapter.levels.map((job, i) => {
      const solved = game.isSolved(c, i);
      const current = game.c === c && game.i === i;
      const isNext = firstUnsolved?.[0] === c && firstUnsolved[1] === i;
      return `<li><button data-job="${c}:${i}" class="${solved ? 'done' : ''} ${isNext ? 'next' : ''}" ${current ? 'aria-current="true"' : ''} title="${esc(label(c, i))}${solved ? ' (solved)' : ''}">${solved ? '✓ ' : ''}${esc(job.title)}${star(c, i)}</button></li>`;
    }).join('')}</ol></details>`).join('');
    dialog.show(`Levels · ${manifest.title}`, list, [['Back', menu]], { escape: menu, focus: '[aria-current]' });
    document.querySelectorAll<HTMLButtonElement>('#dialog-text [data-job]').forEach((b) => {
      const [c, i] = b.dataset.job!.split(':').map(Number);
      b.onclick = () => open(c, i);
    });
  }

  const following = () => won ? next() : undefined;

  function menu() {
    const job = following();
    dialog.show('Menu', '', [
      ['Resume level'],
      ...(job ? [['Next level', () => open(...job)] as [string, () => void]] : []),
      ['Levels', levels],
      ['Arrange blocks', () => { dialog.close(); game.arrange(); hooks.resetBoard(); ctx.refresh(); }],
      ['Restart level…', () => dialog.show('Restart this level?', prose('The wires and blocks on this board will be reset.'),
        [['Cancel', menu], ['Restart', () => open(game.c, game.i, true)]], { escape: menu })],
      [view.scheme === 'dark' ? 'Light' : 'Dark', () => { hooks.changeTheme(); menu(); }, 'theme'],
      ['About', () => dialog.show('About Proving with Pipes', '<a href="https://jesyspa.dev">jesyspa.dev</a>', [
        ...(hooks.showPrivacy ? [['Privacy', hooks.showPrivacy] as [string, () => void]] : []),
        ['Back', menu],
      ], { escape: menu })],
      ['Close'],
    ], { stacked: true });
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
    const outro = game.job.outro + (complete || game.i === game.shift.length - 1 ? `\n\n${ending}` : '');
    const after = (action: () => void) => () => hooks.afterOutro(complete ? chapter.title : null, action);
    const stay = after(dialog.close);
    const job = following();
    dialog.show(`Solved: ${game.job.title}`, prose(outro), [
      ...(job ? [['Next level', after(() => open(...job))] as [string, () => void]] : []),
      ['Stay here', stay],
    ], { primary: !!job, escape: stay });
  }

  menuButton.onclick = menu;
  nextButton.onclick = () => { const job = following(); if (job) open(...job); };
  helpButton.onclick = () => dialog.show('Help · Wiring', prose('Drag from an outlet to a socket, using either their plates or their openings. You can also click them in turn.') + wiringExample, [['Close']]);
  return {
    open, refresh,
    title: () => `${game.shift.chapter.title} · ${label(game.c, game.i)}${game.solved ? ' ✓' : ''}`,
    start() {
      if (started) hooks.visit();
      else if (hooks.directStart) dialog.show(label(...first), firstGoal() + wiringExample + prose(manifest.intro),
        [['Start job', () => open(...first)]], { primary: true, escape: false });
      else welcome();
    },
    // Reference loads inspect the finished machine without the outro covering it.
    skipOutro() { won = game.solved; },
  };
}
