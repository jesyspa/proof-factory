import { setupPlaytest as setupRecorder } from '../../../playtest/playtest.mjs';
import { diagnosticCode } from '../../../playtest/playtest-schema.mjs';
import type { Ctx } from '../view.ts';
import type { HintAction } from './hint.ts';
import type { ProblemList } from '../problem-list.ts';
import type { Presentation } from '../board.ts';

export type PlaytestCount = 'fitFloorPresses' | 'allLevelsToggles' | 'undos' | 'deletes';

const privacy = {
  key: 'proving-with-pipes-next-privacy-notice-v3',
  summary: 'This playtest saves your machines, how levels go, and any feedback you send. Records use a random browser ID and are deleted after 90 days.',
  details: `<p>The developer reads playtest records to improve the game. Each record stores the server timestamp, event type, a random ID stored in your browser, the editor and campaign IDs, and the topic and level IDs if you have opened a level.</p>
  <ul>
    <li>For solves: your machine (its machines, wires, names, and where each machine sits and on which layer), its Lean export, time taken, and edit count.</li>
    <li>For problems with your machine: your machine, diagnostic messages, and its Lean export when one is available.</li>
    <li>Once per unsolved level visit, when you solve or leave it: whether you solved it, time spent, edit count, Problems categories and how often they appeared, and which remain if you leave unsolved. The summary counts Fit Machine presses, zoom changes, undos, deletes, and Hint presses and what each did (highlighted, applied, or showed only the output or an input). It also includes final zoom and window size in CSS pixels. The zone resize, Tidy, level switch, open-machine, and all-levels counters are always zero in this editor. The summary does not include a machine or diagnostic text.</li>
    <li>For JavaScript errors: the error message.</li>
    <li>For general feedback: your text, any contact details you enter, and the machine at the time you opened the feedback form, if in a level. If you send an image of the tab, it includes the numbered boxes and is saved separately. The record stores its generated filename, each box’s position and size, and any box comments. Contact details are only used to reply.</li>
    <li>For optional topic feedback: your rating and any text you send, without a machine or image.</li>
  </ul>`,
};

// Records keep the field name they had before layers were renamed from decks.
const recorded = ({ layers, ...rest }: Presentation) => ({ ...rest, decks: layers });

export function setupPlaytest({ game, view }: Ctx, campaignId: string, problems: () => ProblemList | null, feedbackHost: HTMLElement) {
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
    feedback: { host: feedbackHost } });

  function start() {
    if (visiting && !game.solved && recorder?.acknowledged) recorder.start();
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
