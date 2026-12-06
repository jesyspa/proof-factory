import { setupPlaytest as setupRecorder } from '../../../editor/playtest.mjs';
import { diagnosticCode } from '../../../editor/playtest-schema.mjs';
import { captureBoard } from './playtest-capture.ts';
import type { Ctx } from '../view.ts';
import type { HintAction } from './hint.ts';
import type { ProblemList } from '../problem-list.ts';
import type { Presentation } from '../board.ts';

export type PlaytestCount = 'fitFloorPresses' | 'allLevelsToggles' | 'undos' | 'deletes';

const privacy = {
  key: 'proving-with-pipes-next-privacy-notice-v3',
  summary: 'This playtest saves what you build, how jobs go, and any feedback you send. Records use a random browser ID and are deleted after 90 days.',
  details: `<p>The developer reads playtest records to improve the game. Each record stores the server timestamp, event type, a random ID stored in your browser, the editor and campaign IDs, and the shift and job IDs if you have opened a job.</p>
  <ul>
    <li>For solves: your machine (blocks, wires, names, and where each block sits and on which layer), the To Lean program, time taken, and edit count.</li>
    <li>For machine problems: your machine, diagnostic messages, and the To Lean program when one is available.</li>
    <li>Once per unsolved job visit, when you solve or leave it: whether you solved it, time spent, edit count, Problems categories and how often they appeared, and which remain if you leave unsolved. The summary counts Fit Machine presses, zoom changes, undos, deletes, and Hint presses and what each did (highlighted, applied, or showed only the output or a socket). It also includes final zoom and window size in CSS pixels. The zone resize, Tidy, level switch, open-block, and all-levels counters are always zero in this editor. The summary does not include a machine or diagnostic text.</li>
    <li>For JavaScript errors: the error message.</li>
    <li>For general feedback: your text, any contact details you enter, and the machine at the time you opened the feedback form, if in a job. If you send an image of the tab or board, it includes the numbered boxes and is saved separately. The record stores its generated filename, each box’s position and size, and any box comments. Contact details are only used to reply.</li>
    <li>For optional shift feedback: your rating and any text you send, without a machine or image.</li>
  </ul>`,
};

// Records keep the field name they had before layers were renamed from decks.
const recorded = ({ layers, ...rest }: Presentation) => ({ ...rest, decks: layers });

export function setupPlaytest({ game, view, svg }: Ctx, campaignId: string, problems: () => ProblemList | null, feedbackHost: HTMLElement) {
  let visiting = false;
  const snapshot = () => visiting ? {
    level: { chapterId: game.shift.chapter.id, levelId: game.job.id },
    floor: { machine: game.machine, presentation: recorded(game.presentation) },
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
    return { problems: listed, focus: null, zoom: view.camera.scale };
  }, { editor: 'next', privacy, onAcknowledge: start,
    feedback: { captureBoard: () => captureBoard(svg), host: feedbackHost } });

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
    afterOutro(completedShift: string | null, action: () => void) {
      if (completedShift && recorder) recorder.chapterFeedback(completedShift, action);
      else action();
    },
  };
}
