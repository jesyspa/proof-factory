const ENDPOINT = '/__playtest';
const ID_KEY = 'proving-with-pipes-playtest-id';
const FLOOR_ERROR_DELAY = 1200;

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
  const browserId = anonymousId();
  let attempt, pending, timer;

  async function send(record) {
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
    edit({ errors, nodeErrors, wireErrors }) {
      if (!attempt) return;
      const context = snapshot();
      const floorJSON = JSON.stringify(context.floor);
      if (floorJSON === attempt.floorJSON) return;
      attempt.floorJSON = floorJSON;
      attempt.edits++;
      const diagnostics = [...new Set([...errors, ...Object.values(nodeErrors), ...Object.values(wireErrors)])]
        .sort().slice(0, 40).map((text) => text.slice(0, 500));
      const signature = JSON.stringify(diagnostics);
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
    solved() {
      if (!attempt) return;
      flush();
      log({ type: 'solved', ...structuredClone(snapshot()),
        elapsedMs: Math.round(performance.now() - attempt.started), edits: attempt.edits });
      attempt = undefined;
    },
  };
}
