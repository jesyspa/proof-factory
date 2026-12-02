import { setupPlaytest as setupRecorder } from '../../../editor/playtest.mjs';
import { diagnosticCode } from '../../../editor/playtest-schema.mjs';
import type { Ctx } from '../view.ts';
import type { HintAction } from './hint.ts';
import type { ProblemList } from '../problem-list.ts';

export type PlaytestCount = 'fitFloorPresses' | 'allLevelsToggles' | 'undos' | 'deletes';

const privacy = {
  key: 'proving-with-pipes-next-privacy-notice-v1',
  summary: 'This playtest saves what you build and how jobs go. Records use a random browser ID and are deleted after 90 days.',
  details: `<p>The developer reads playtest records to improve the game. Each record stores the server timestamp, event type, a random ID stored in your browser, the editor and campaign IDs, and the shift and job IDs if you have opened a job.</p>
  <ul>
    <li>For solves: your machine (blocks, wires, names, pinned positions and docked connections), the To Lean program, time taken, and edit count.</li>
    <li>For machine problems: your machine, diagnostic messages, and the To Lean program when one is available.</li>
    <li>Once per unsolved job visit, when you solve or leave it: whether you solved it, time spent, edit count, Problems categories and how often they appeared, and which remain if you leave unsolved. The summary counts Fit Machine presses, zoom changes, deck switches, All decks toggles, undos, deletes, and Hint presses and what each did (highlighted, applied, or showed only the output or a socket). It also includes final zoom and window size in CSS pixels. It does not include a machine or diagnostic text.</li>
    <li>For JavaScript errors: the error message.</li>
  </ul>`,
};

export function setupPlaytest({ game, view }: Ctx, campaignId: string, problems: () => ProblemList | null) {
  let visiting = false;
  const snapshot = () => visiting ? {
    level: { chapterId: game.shift.chapter.id, levelId: game.job.id },
    floor: { machine: game.machine, presentation: game.presentation },
  } : { level: null, floor: null };
  const recorder = setupRecorder(campaignId, snapshot, () => {
    const list = problems();
    const listed = list?.entries.map((entry) => ({
      code: entry.kind === 'error' ? diagnosticCode(entry.text) : entry.required ? 'required-wire' : 'wire-socket',
      key: entry.text,
    })) ?? [];
    if (list?.unlisted) listed.push({ code: 'unlisted-sockets', key: '' });
    if (list?.status === 'unfinished' || list?.status === 'unproved') {
      listed.push({ code: list.status === 'unfinished' ? 'floor-unfinished' : 'statement-not-proved', key: '' });
    }
    return { problems: listed, focus: view.focus, zoom: view.camera.scale };
  }, { editor: 'next', privacy, feedback: false, onAcknowledge: start });

  function start() {
    if (visiting && !game.solved && recorder?.acknowledged) recorder.start();
  }

  const notice = document.getElementById('privacy-notice');
  if (notice) {
    const campaignDialog = document.getElementById('dialog') as HTMLDialogElement;
    // The notice must stay reachable when the native campaign dialog makes the page inert.
    const place = () => (campaignDialog.open ? campaignDialog : document.body).prepend(notice);
    const observer = new MutationObserver(() => {
      if (notice.isConnected) place(); else observer.disconnect();
    });
    observer.observe(campaignDialog, { attributes: true, attributeFilter: ['open'] });
    place();
  }

  return {
    showPrivacy: recorder?.showPrivacy,
    leave() { recorder?.leave(); visiting = false; },
    visit() { visiting = true; start(); },
    refresh() {
      if (!visiting || !recorder?.acknowledged) return;
      const { problems, verdict } = game.result.machines.at(-1)!;
      recorder.edit({ errors: problems.map(({ message }) => message), nodeErrors: {}, wireErrors: {} },
        { solved: game.solved, lean: verdict.lean ? game.result.lean : game.result.rejectedLean });
    },
    viewChanged: recorder?.viewChanged,
    count: (key: PlaytestCount) => recorder?.count(key),
    hintPressed: (action: HintAction) => recorder?.hintPressed(action),
    afterOutro(_completedShift: string | null, action: () => void) { action(); },
  };
}
