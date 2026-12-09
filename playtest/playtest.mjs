import { followModals, installChapterFeedback, installFeedback } from './playtest-feedback.mjs';
import { attemptCounters } from './playtest-schema.mjs';

const ENDPOINT = '/__playtest';
const ID_KEY = 'proving-with-pipes-playtest-id';
const FLOOR_ERROR_DELAY = 1200;
const NOTICE_KEY = 'proving-with-pipes-privacy-notice-v3';

function anonymousId() {
  try {
    const saved = localStorage.getItem(ID_KEY);
    if (/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(saved)) return saved;
  } catch { /* Storage may be disabled. */ }
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  try { localStorage.setItem(ID_KEY, id); } catch { /* Use the in-page ID. */ }
  return id;
}

/** @param {{ editor?: 'next', privacy?: { key: string, summary: string, details: string }, onAcknowledge?: () => void, feedback?: { host: HTMLElement } }} [options] */
export function setupPlaytest(campaign, snapshot, viewSnapshot, options = {}) {
  if (!document.querySelector('meta[name="proving-with-pipes-playtest"][content="enabled"]')) return;
  const { editor, privacy, onAcknowledge, feedback } = options;
  const noticeKey = privacy?.key ?? NOTICE_KEY;
  let acknowledged = false;
  try { acknowledged = localStorage.getItem(noticeKey) === 'seen'; } catch { /* Show the notice again next time. */ }
  const browserId = anonymousId();
  let attempt, pending, timer;

  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = new URL('./playtest-privacy.css', import.meta.url);
  document.head.append(stylesheet);
  const dialog = document.createElement('dialog');
  dialog.id = 'privacy-dialog';
  dialog.setAttribute('aria-labelledby', 'privacy-title');
  dialog.innerHTML = `<h2 id="privacy-title">Privacy</h2>
    ${privacy?.details ?? `<p>The developer reads playtest records to improve the game. Records store the server timestamp, event type, a random ID stored in your browser, the campaign ID, and the topic and level IDs when in a level. Solves, machine problems, and general feedback can include the machine as built, including any names you typed.</p>
    <ul>
      <li>For level solves: the To Lean program, time taken, and number of edits.</li>
      <li>For machine problems: diagnostic messages and, when a complete program can be exported, its To Lean text. The developer compares these programs and solves against Lean.</li>
      <li>Once per level visit, when you solve it or leave it unsolved: time spent, edit count, and the Problems categories still listed if unsolved. The summary includes counts of zone resizes, Tidy and Fit Machine presses, zoom changes, floor switches (the ground floor is 0), All Levels toggles, undos and deletes, Hint presses and what each did (showed a step, previewed it, applied it, or showed only the output), and how often each category appeared in Problems. It also includes final zoom and browser window size in CSS pixels. It contains no message text or machine.</li>
      <li>For JavaScript errors: the error message.</li>
      <li>For general feedback: your text, any contact details you enter, and any screenshot you send. The screenshot includes the numbered boxes and is saved separately. The record stores its generated filename, each box’s position and size, and any box comments. Contact details are only used to reply.</li>
      <li>For optional topic feedback: your rating and any text you send, without a machine or screenshot.</li>
    </ul>`}
    <p>Playtest records and their screenshots older than 90 days are deleted automatically.</p>
    <p>The app does not store IP addresses, browser or device identifiers other than the random ID, cookies or accounts. The playtest server uses IP addresses only in memory for rate limiting and keeps no access logs.</p>
    <p>Contact the developer at <a href="https://jesyspa.dev">jesyspa.dev</a>.</p>
    <form method="dialog"><button>Close</button></form>`;
  document.body.append(dialog);
  if (!acknowledged) {
    const notice = document.createElement('aside');
    notice.id = 'privacy-notice';
    notice.setAttribute('aria-label', 'Playtest privacy notice');
    notice.innerHTML = `<p>${privacy?.summary ?? 'This playtest saves what you build, how levels go, and any feedback you send. Records use a random browser ID and are deleted after 90 days.'}</p>
      <div><button type="button" id="privacy-details">Privacy details</button> <button type="button" id="privacy-dismiss">Got it</button></div>`;
    // The notice stays in reach over a modal; its own details dialog covers it.
    const follow = followModals(dialog, (modal) => {
      // The feedback form says what it sends, and keeps its whole height.
      const parent = modal && modal.id !== 'feedback-dialog' ? modal : document.body;
      if (notice.parentElement !== parent) parent.prepend(notice);
    });
    // A click inside a cutscene would otherwise advance it.
    notice.addEventListener('click', (event) => event.stopPropagation());
    const resize = new ResizeObserver(() => {
      document.documentElement.style.setProperty('--privacy-notice-height', `${notice.offsetHeight}px`);
    });
    resize.observe(notice);
    notice.querySelector('#privacy-details').addEventListener('click', () => dialog.showModal());
    notice.querySelector('#privacy-dismiss').addEventListener('click', () => {
      acknowledged = true;
      try { localStorage.setItem(noticeKey, 'seen'); } catch { /* Show the notice again next time. */ }
      resize.disconnect();
      document.documentElement.style.removeProperty('--privacy-notice-height');
      follow.stop();
      const modal = notice.closest('dialog');
      notice.remove();
      modal?.focus();
      onAcknowledge?.();
    });
  }

  async function send(record) {
    // Feedback is sent by the player's own hand, under the form's privacy line.
    if (!acknowledged && record.type !== 'feedback') throw new Error('Privacy notice not acknowledged');
    const body = JSON.stringify({ ...record, browserId, campaign, ...(editor ? { editor } : {}) });
    const response = await fetch(ENDPOINT, {
      method: 'POST', credentials: 'omit', redirect: 'error',
      headers: { 'Content-Type': 'application/json' }, body,
      keepalive: record.type !== 'feedback' && new Blob([body]).size < 48_000,
    });
    if (!response.ok) throw new Error(`Playtest server returned ${response.status}`);
  }

  const log = (record) => { void send(record).catch(() => {}); };
  const runtimeError = (text) => {
    log({ type: 'runtime-error', level: snapshot().level, floor: null,
      message: text.slice(0, 1000) });
  };
  window.addEventListener('error', (event) => {
    if (event.message) runtimeError(event.message);
  });
  window.addEventListener('unhandledrejection', (event) => {
    runtimeError(event.reason instanceof Error ? event.reason.message : 'Unhandled promise rejection');
  });

  installFeedback({ snapshot, send, ...feedback });
  const prompt = installChapterFeedback(send);

  function flush() {
    clearTimeout(timer);
    if (pending) log(pending);
    pending = undefined;
  }
  function observeProblems() {
    const active = new Map();
    const counts = {};
    for (const { code, key } of viewSnapshot().problems) {
      const identity = `${code}:${key}`;
      const instances = (active.get(identity) ?? 0) + 1;
      active.set(identity, instances);
      counts[code] = (counts[code] ?? 0) + 1;
      if (instances > (attempt.activeProblems.get(identity) ?? 0)) {
        attempt.problemAppearances[code] = (attempt.problemAppearances[code] ?? 0) + 1;
      }
    }
    attempt.activeProblems = active;
    return counts;
  }

  function start() {
    const { level, floor } = snapshot();
    const { focus, zoom } = viewSnapshot();
    attempt = { level, started: performance.now(), edits: 0, floorJSON: JSON.stringify(floor), reported: '',
      focus, zoom, counters: Object.fromEntries(attemptCounters.map((key) => [key, 0])),
      activeProblems: new Map(), problemAppearances: {}, hintActions: {} };
    observeProblems();
  }

  function finish(outcome) {
    flush();
    if (!attempt) return;
    const remainingProblems = outcome === 'left' ? observeProblems() : {};
    const { started, level, edits, counters, problemAppearances, hintActions } = attempt;
    attempt = undefined;
    log({ type: 'level-attempt', level, outcome, elapsedMs: Math.round(performance.now() - started), edits,
      counters, hintActions, problemAppearances, remainingProblems, finalZoom: viewSnapshot().zoom,
      window: { width: innerWidth, height: innerHeight } });
  }

  let resume = false;
  window.addEventListener('pagehide', (event) => {
    resume = event.persisted && Boolean(attempt);
    finish('left');
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted && resume) start();
    resume = false;
  });

  // Count presses even when there is nothing for the commands to change.
  document.addEventListener('click', (event) => {
    const button = event.target.closest?.('#tidy, #undo');
    if (!editor && attempt && button) attempt.counters[button.id === 'tidy' ? 'tidyPresses' : 'undos']++;
  }, true);

  return {
    get acknowledged() { return acknowledged; },
    showPrivacy: () => dialog.showModal(),
    start,
    leave: () => finish('left'),
    chapterFeedback(title, after) {
      if (acknowledged) prompt(title, snapshot().level, after);
      else after?.();
    },
    count(key) {
      if (attempt) attempt.counters[key]++;
    },
    hintPressed(action) {
      if (!attempt) return;
      attempt.counters.hintPresses++;
      attempt.hintActions[action] = (attempt.hintActions[action] ?? 0) + 1;
    },
    viewChanged(countZoom = true) {
      if (!attempt) return;
      const { focus, zoom } = viewSnapshot();
      if (focus !== attempt.focus) attempt.counters.canvasLevelSwitches++;
      if (countZoom && zoom !== attempt.zoom) attempt.counters.zoomChanges++;
      Object.assign(attempt, { focus, zoom });
    },
    edit({ errors, nodeErrors, wireErrors }, { solved, lean }) {
      if (!attempt) return;
      const context = snapshot();
      const floorJSON = JSON.stringify(context.floor);
      if (floorJSON === attempt.floorJSON) return;
      attempt.floorJSON = floorJSON;
      attempt.edits++;
      if (solved) {
        flush();
        log({ type: 'solved', ...context, lean,
          elapsedMs: Math.round(performance.now() - attempt.started), edits: attempt.edits });
        finish('solved');
        return;
      }
      observeProblems();
      const diagnostics = [...new Set([...errors, ...Object.values(nodeErrors), ...Object.values(wireErrors)])]
        .sort().slice(0, 40).map((text) => text.slice(0, 500));
      const signature = JSON.stringify(diagnostics);
      if (lean) {
        if (lean !== attempt.rejected?.lean || signature !== attempt.rejected.signature) {
          flush();
          log({ type: 'floor-error', ...context, lean,
            errors: diagnostics.length ? diagnostics : ['Floor checks but does not solve the level'] });
          attempt.rejected = { lean, signature };
        }
        attempt.reported = '';
        return;
      }
      attempt.rejected = undefined;
      if (diagnostics.length) {
        if (signature !== attempt.reported || pending) {
          pending = { type: 'floor-error', ...context, floor: JSON.parse(floorJSON), errors: diagnostics };
          attempt.reported = signature;
        }
      } else {
        attempt.reported = '';
      }
      if (pending) {
        clearTimeout(timer);
        timer = setTimeout(flush, FLOOR_ERROR_DELAY);
      }
    },
  };
}
