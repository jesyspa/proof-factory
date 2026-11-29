const ENDPOINT = '/__playtest';
const ID_KEY = 'proving-with-pipes-playtest-id';
const FLOOR_ERROR_DELAY = 1200;
const NOTICE_KEY = 'proving-with-pipes-privacy-notice-v2';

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

export function setupPlaytest(snapshot) {
  if (!document.querySelector('meta[name="proving-with-pipes-playtest"][content="enabled"]')) return;
  let acknowledged = false;
  try { acknowledged = localStorage.getItem(NOTICE_KEY) === 'seen'; } catch { /* Show the notice again next time. */ }
  const browserId = anonymousId();
  let attempt, pending, timer;

  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = new URL('./playtest-privacy.css', import.meta.url);
  document.head.append(stylesheet);
  const link = document.createElement('a');
  link.href = '#privacy';
  link.textContent = 'Privacy';
  document.querySelector('a[href="https://jesyspa.dev"]').after(link);
  const dialog = document.createElement('dialog');
  dialog.id = 'privacy-dialog';
  dialog.setAttribute('aria-labelledby', 'privacy-title');
  dialog.innerHTML = `<h2 id="privacy-title">Privacy</h2>
    <p>The developer reads playtest records to improve the game. Each record stores the server timestamp, event type, a random ID stored in your browser, the chapter and level IDs when in a level, and the floor as built when available, including any names you typed. JavaScript error records never include the floor.</p>
    <ul>
      <li>For level solves: the To Lean program, time taken, and number of edits.</li>
      <li>For floor problems: diagnostic messages and, when a complete program can be exported, its To Lean text. The developer compares these programs and solves against Lean.</li>
      <li>For JavaScript errors: the error message.</li>
      <li>For feedback: your text, any contact details you enter, and any screenshot you send. The screenshot is saved separately; the record stores its generated filename. Contact details are only used to reply.</li>
    </ul>
    <p>The app does not store IP addresses, browser or device information, cookies or accounts. The playtest server uses IP addresses only in memory for rate limiting and keeps no access logs.</p>
    <p>Contact the developer at <a href="https://jesyspa.dev">jesyspa.dev</a>.</p>
    <form method="dialog"><button>Close</button></form>`;
  document.body.append(dialog);
  link.addEventListener('click', (event) => { event.preventDefault(); dialog.showModal(); });
  if (!acknowledged) {
    const notice = document.createElement('aside');
    notice.id = 'privacy-notice';
    notice.setAttribute('aria-label', 'Playtest privacy notice');
    notice.innerHTML = `<p>This playtest records your solves, complete To Lean programs, floor diagnostics, and JavaScript errors using a random browser ID. It also records any feedback you send.</p>
      <div><button type="button" id="privacy-details">Privacy details</button> <button type="button" id="privacy-dismiss">Got it</button></div>`;
    document.body.prepend(notice);
    const resize = new ResizeObserver(() => {
      document.documentElement.style.setProperty('--privacy-notice-height', `${notice.offsetHeight}px`);
    });
    resize.observe(notice);
    notice.querySelector('#privacy-details').addEventListener('click', () => dialog.showModal());
    notice.querySelector('#privacy-dismiss').addEventListener('click', () => {
      acknowledged = true;
      try { localStorage.setItem(NOTICE_KEY, 'seen'); } catch { /* Show the notice again next time. */ }
      resize.disconnect();
      document.documentElement.style.removeProperty('--privacy-notice-height');
      notice.remove();
    });
  }

  async function send(record) {
    if (!acknowledged) throw new Error('Privacy notice not acknowledged');
    const body = JSON.stringify({ ...record, browserId });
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

  void import('./playtest-feedback.mjs').then(({ installFeedback }) => {
    installFeedback({ snapshot, send });
  }).catch(() => runtimeError('Feedback module failed to initialize'));

  function flush() {
    clearTimeout(timer);
    if (pending) log(pending);
    pending = undefined;
  }
  window.addEventListener('pagehide', flush);

  return {
    start() {
      const { floor } = snapshot();
      attempt = { started: performance.now(), edits: 0, floorJSON: JSON.stringify(floor), reported: '' };
    },
    leave() {
      flush();
      attempt = undefined;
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
        attempt = undefined;
        return;
      }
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
