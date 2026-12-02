import { chapterRatings } from './playtest-schema.mjs';

const captureOptions = {
  audio: false,
  video: { displaySurface: 'browser' },
  preferCurrentTab: true,
  selfBrowserSurface: 'include',
  monitorTypeSurfaces: 'exclude',
  surfaceSwitching: 'exclude',
};

function checkTab(track, handle) {
  const surface = track.getSettings().displaySurface;
  const verifiesTab = handle && typeof track.getCaptureHandle === 'function';
  if ((surface && surface !== 'browser') ||
      (verifiesTab && track.getCaptureHandle()?.handle !== handle)) {
    throw new Error('Wrong capture source. Select this editor tab.');
  }
  if (!surface && !verifiesTab) throw new Error('This browser could not verify a tab capture.');
}

// Tab capture can be verified in browsers exposing the Capture Handle API.
// getDisplayMedia alone may only offer screens or windows.
function tabCaptureAvailable() {
  return Boolean(navigator.mediaDevices?.getDisplayMedia && navigator.mediaDevices.setCaptureHandleConfig);
}

async function captureTab() {
  const devices = navigator.mediaDevices;
  let handle;
  if (devices.setCaptureHandleConfig) {
    handle = crypto.randomUUID();
    devices.setCaptureHandleConfig({ handle, permittedOrigins: [location.origin] });
  }
  let stream;
  let video;
  let timeout;
  try {
    stream = await devices.getDisplayMedia(captureOptions);
    const [track] = stream.getVideoTracks();
    if (!track) throw new Error('No video track was shared.');
    checkTab(track, handle);
    video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await Promise.race([
      video.play(),
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error('No screenshot frame arrived.')), 4000);
      }),
    ]);
    checkTab(track, handle);
    if (track.readyState === 'ended' || !video.videoWidth || !video.videoHeight) {
      throw new Error('No screenshot frame arrived.');
    }
    const frame = document.createElement('canvas');
    frame.width = video.videoWidth;
    frame.height = video.videoHeight;
    frame.getContext('2d').drawImage(video, 0, 0);
    return frame;
  } finally {
    clearTimeout(timeout);
    stream?.getTracks().forEach((track) => track.stop());
    if (video) video.srcObject = null;
    if (handle) devices.setCaptureHandleConfig({ handle: '', permittedOrigins: [] });
  }
}

function boardImage() {
  const board = document.querySelector('#board > svg');
  const width = Number(board.getAttribute('width'));
  const height = Number(board.getAttribute('height'));
  if (!(width > 0 && height > 0)) throw new Error('No board dimensions');
  if (!document.querySelector('link[data-theme-css][media="all"]')?.sheet) throw new Error('No board theme');

  const clone = board.cloneNode(true);
  const scale = Math.min(1, 1280 / Math.max(width, height));
  clone.setAttribute('viewBox', `0 0 ${width} ${height}`);
  clone.setAttribute('width', Math.max(1, Math.round(width * scale)));
  clone.setAttribute('height', Math.max(1, Math.round(height * scale)));
  const visual = getComputedStyle(board);
  clone.style.color = visual.color;
  clone.style.font = visual.font;
  clone.style.shapeRendering = visual.shapeRendering;
  const background = getComputedStyle(board.parentElement).backgroundColor;
  clone.style.background = background;
  inlineBoardStyles(clone);
  return () => rasterizeBoard(clone, background);
}

export function inlineBoardStyles(clone) {
  // The standalone SVG needs the whole active cascade, not just the theme sheet.
  const style = document.createElementNS(clone.namespaceURI, 'style');
  style.textContent = Array.from(document.styleSheets)
    .filter((sheet) => !sheet.disabled && (!sheet.media.mediaText || matchMedia(sheet.media.mediaText).matches))
    .flatMap((sheet) => Array.from(sheet.cssRules, (rule) => rule.cssText)).join('\n');
  clone.prepend(style);
}

export async function rasterizeBoard(clone, background) {
  const image = new Image();
  image.src = `data:image/svg+xml,${encodeURIComponent(new XMLSerializer().serializeToString(clone))}`;
  await image.decode();
  const frame = document.createElement('canvas');
  frame.width = image.naturalWidth;
  frame.height = image.naturalHeight;
  const ctx = frame.getContext('2d');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, frame.width, frame.height);
  ctx.drawImage(image, 0, 0);
  // A non-exportable preview cannot be attached.
  ctx.getImageData(0, 0, 1, 1);
  return frame;
}

function sendOnCtrlEnter(form) {
  form.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.isComposing) return;
    event.preventDefault();
    form.requestSubmit();
  });
}

export function installChapterFeedback(send) {
  const dialog = document.createElement('dialog');
  dialog.id = 'chapter-feedback';
  dialog.setAttribute('aria-labelledby', 'chapter-feedback-title');
  dialog.innerHTML = `
    <h2 id="chapter-feedback-title"></h2>
    <form>
      <fieldset>
        <legend>How did it go?</legend>
        ${['Easy', 'About right', 'Hard'].map((label, i) =>
          `<label><input type="radio" name="rating" value="${chapterRatings[i]}" required> ${label}</label>`).join('')}
      </fieldset>
      <label for="chapter-comment">Comments (optional)</label>
      <textarea id="chapter-comment" name="comment" rows="3" maxlength="8192"></textarea>
      <p id="chapter-feedback-status" role="status"></p>
      <div class="feedback-actions feedback-submit">
        <button type="button" autofocus>Skip</button>
        <button type="submit">Send feedback</button>
      </div>
    </form>`;
  document.body.append(dialog);
  const form = dialog.querySelector('form');
  const skip = form.querySelector('[type="button"]');
  const submit = form.querySelector('[type="submit"]');
  const status = dialog.querySelector('[role="status"]');
  let level, after, sending;

  function close() {
    dialog.close();
    const action = after;
    after = level = undefined;
    action?.();
  }
  skip.addEventListener('click', close);
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    if (!sending) close();
  });
  sendOnCtrlEnter(form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (sending) return;
    const data = new FormData(form);
    const text = data.get('comment').trim();
    sending = skip.disabled = submit.disabled = true;
    status.textContent = 'Sending…';
    try {
      await send({ type: 'feedback', level, floor: null, rating: data.get('rating'), ...(text ? { text } : {}) });
      close();
    } catch {
      status.textContent = 'Feedback could not be sent. Try again.';
    } finally {
      sending = skip.disabled = submit.disabled = false;
      if (dialog.open) submit.focus();
    }
  });
  return (title, context, next) => {
    level = context;
    after = next;
    form.reset();
    status.textContent = '';
    dialog.querySelector('h2').textContent = `Shift feedback: ${title}`;
    dialog.showModal();
  };
}

export function installFeedback({ snapshot, send, captureBoard = boardImage, host = document.body }) {
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = new URL('./playtest-feedback.css', import.meta.url);
  document.head.append(stylesheet);

  const open = document.createElement('button');
  open.type = 'button';
  open.id = 'feedback-open';
  open.textContent = 'Send feedback';
  open.setAttribute('aria-haspopup', 'dialog');
  host.append(open);

  const sent = document.createElement('span');
  sent.className = 'feedback-announcement';
  sent.setAttribute('role', 'status');
  open.after(sent);

  const dialog = document.createElement('dialog');
  dialog.id = 'feedback-dialog';
  dialog.setAttribute('aria-labelledby', 'feedback-title');
  dialog.innerHTML = `
    <h2 id="feedback-title">Send feedback</h2>
    <form>
      <canvas id="feedback-canvas" role="img" aria-label="Screenshot preview" hidden></canvas>
      <div class="feedback-actions" role="group" aria-label="Screenshot">
        <button id="feedback-capture" type="button">Retry capture</button>
        <button id="feedback-undo" type="button" disabled>Undo ink</button>
        <button id="feedback-clear" type="button" disabled>Clear ink</button>
      </div>
      <label for="feedback-text">Feedback</label>
      <textarea id="feedback-text" rows="3" required autofocus></textarea>
      <label for="feedback-contact">Contact (optional)</label>
      <input id="feedback-contact" type="text" autocomplete="email">
      <p class="feedback-privacy">Sent privately to the developers with the current machine and the image above. Contact details are only used to reply.</p>
      <p id="feedback-status" role="status"></p>
      <div class="feedback-actions feedback-submit">
        <button id="feedback-cancel" type="button">Cancel</button>
        <button id="feedback-send" type="submit" title="Send (Ctrl+Enter)" disabled>Send</button>
      </div>
    </form>`;
  document.body.append(dialog);

  const byId = (id) => dialog.querySelector(`#feedback-${id}`);
  const form = dialog.querySelector('form');
  const canvas = byId('canvas');
  const ctx = canvas.getContext('2d');
  const capture = byId('capture');
  const undo = byId('undo');
  const clear = byId('clear');
  const text = byId('text');
  const contact = byId('contact');
  const cancel = byId('cancel');
  const submit = byId('send');
  const status = byId('status');
  const strokes = [];
  let active;
  let frame;
  let context;
  let sending = false;
  let capturing = false;

  function update() {
    canvas.hidden = !frame;
    undo.disabled = clear.disabled = sending || !strokes.length;
    capture.disabled = cancel.disabled = text.disabled = contact.disabled = sending;
    capture.textContent = frame ? 'Retake screenshot' : 'Retry capture';
    submit.disabled = sending || !text.value.trim();
    submit.textContent = sending ? 'Sending…' : 'Send';
  }

  function close() {
    dialog.close();
    active = frame = context = undefined;
    strokes.length = 0;
    canvas.width = canvas.height = 1;
    form.reset();
    status.textContent = '';
    update();
    open.focus();
  }

  async function takeScreenshot({ first }) {
    if (capturing || sending) return;
    capturing = true;
    // The picker needs the click's user activation; the captured editor must not include this modal.
    if (dialog.open) dialog.close();
    open.disabled = true;
    status.textContent = '';
    try {
      let renderBoard;
      try { renderBoard = captureBoard(); } catch { /* The board or its theme is unavailable. */ }
      let image;
      if (tabCaptureAvailable()) {
        try { image = await captureTab(); } catch { /* A refused tab capture still allows board capture. */ }
      }
      if (!image) {
        image = await renderBoard?.();
        if (!image) throw new Error('No board image');
        status.textContent = 'Board screenshot';
      }
      active = undefined;
      strokes.length = 0;
      frame = image;
      canvas.width = frame.width;
      canvas.height = frame.height;
      ctx.drawImage(frame, 0, 0);
    } catch {
      status.textContent = frame ? 'Retake unavailable' : 'Screenshot unavailable';
    } finally {
      capturing = false;
      open.disabled = false;
      update();
      dialog.showModal();
      if (!first) capture.focus();
    }
  }

  open.addEventListener('click', () => {
    sent.textContent = '';
    context = structuredClone(snapshot());
    void takeScreenshot({ first: true });
  });
  capture.addEventListener('click', () => void takeScreenshot({ first: false }));
  cancel.addEventListener('click', close);
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    if (!sending) close();
  });
  dialog.addEventListener('keydown', (event) => event.stopPropagation());
  text.addEventListener('input', update);

  function point(event) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * canvas.width / rect.width,
      y: (event.clientY - rect.top) * canvas.height / rect.height,
    };
  }

  function paint(from, to) {
    const width = Math.max(3, canvas.width / 350);
    ctx.beginPath();
    if (from.x === to.x && from.y === to.y) {
      ctx.arc(to.x, to.y, width / 2, 0, Math.PI * 2);
      ctx.fillStyle = '#ff3030';
      ctx.fill();
    } else {
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.lineWidth = width;
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#ff3030';
      ctx.stroke();
    }
  }

  function redraw() {
    ctx.drawImage(frame, 0, 0);
    for (const stroke of strokes) {
      paint(stroke[0], stroke[0]);
      for (let i = 1; i < stroke.length; i++) paint(stroke[i - 1], stroke[i]);
    }
    update();
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (!frame || sending || active || event.button !== 0) return;
    const at = point(event);
    const stroke = [at];
    active = { id: event.pointerId, stroke };
    strokes.push(stroke);
    canvas.setPointerCapture(event.pointerId);
    paint(at, at);
    update();
  });
  function addPoint(event) {
    if (active?.id !== event.pointerId) return;
    const at = point(event);
    paint(active.stroke.at(-1), at);
    active.stroke.push(at);
  }
  canvas.addEventListener('pointermove', addPoint);
  canvas.addEventListener('pointerup', (event) => {
    addPoint(event);
    if (active?.id === event.pointerId) active = undefined;
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, (event) => {
      if (active?.id === event.pointerId) active = undefined;
    });
  }
  undo.addEventListener('click', () => {
    active = undefined;
    strokes.pop();
    redraw();
    if (undo.disabled) capture.focus();
  });
  clear.addEventListener('click', () => {
    active = undefined;
    strokes.length = 0;
    redraw();
    capture.focus();
  });

  sendOnCtrlEnter(form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (sending || !text.value.trim()) return;
    active = undefined;
    sending = true;
    status.textContent = 'Sending feedback…';
    const message = text.value.trim();
    const address = contact.value.trim();
    update();
    try {
      const { level, floor } = context;
      await send({ type: 'feedback', level, floor, text: message,
        ...(address ? { contact: address } : {}),
        ...(frame ? { screenshot: canvas.toDataURL('image/png') } : {}) });
      sending = false;
      close();
      sent.textContent = 'Feedback sent.';
    } catch {
      sending = false;
      status.textContent = 'Feedback could not be sent. Try again.';
      update();
      submit.focus();
    }
  });
}
