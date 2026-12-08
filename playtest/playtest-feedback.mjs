import { chapterRatings, hasBoxComment, maxBoxCommentLength, maxFeedbackBoxes } from './playtest-schema.mjs';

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

// The visible page as a standalone SVG, for when there is no tab capture. The
// DOM is copied at once; the returned function draws the copy.
// `modals` is the open modal dialogs, bottom to top.
function pageImage(modals) {
  const { innerWidth: width, innerHeight: height, scrollX, scrollY } = window;
  const body = document.body.cloneNode(true);
  const originals = document.body.querySelectorAll('*');
  const copies = body.querySelectorAll('*');
  copies.forEach((copy, i) => copyState(originals[i], copy));
  // A copy has no top layer: pin each modal where it is, over its backdrop.
  modals.forEach((modal, i) => {
    const copy = copies[Array.prototype.indexOf.call(originals, modal)];
    const { left, top, width, height } = modal.getBoundingClientRect();
    const layer = { position: 'fixed', zIndex: 1000 + i };
    Object.assign(copy.style, layer, { boxSizing: 'border-box', margin: '0', inset: `${top}px auto auto ${left}px`,
      width: `${width}px`, height: `${height}px`, maxWidth: 'none', maxHeight: 'none' });
    const backdrop = document.createElement('div');
    Object.assign(backdrop.style, layer, { inset: '0', background: getComputedStyle(modal, '::backdrop').backgroundColor });
    copy.before(backdrop);
  });
  body.querySelectorAll('script').forEach((script) => script.remove());

  const html = document.documentElement.cloneNode(false);
  Object.assign(html.style, { position: 'relative', left: `${-scrollX}px`, top: `${-scrollY}px` });
  // The standalone image needs the whole active cascade. Animations would be
  // drawn at their first frame; without them everything is at rest.
  const style = document.createElement('style');
  style.textContent = Array.from(document.styleSheets)
    .filter((sheet) => !sheet.disabled && (!sheet.media.mediaText || matchMedia(sheet.media.mediaText).matches))
    .flatMap((sheet) => Array.from(sheet.cssRules, (rule) => rule.cssText))
    .concat('*, *::before, *::after { animation: none !important; transition: none !important }').join('\n');
  html.append(style, body);

  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  // `:root` rules match the SVG, whose size also answers media queries.
  Object.assign(svg.dataset, document.documentElement.dataset);
  svg.setAttribute('width', width);
  svg.setAttribute('height', height);
  const page = document.createElementNS(ns, 'foreignObject');
  page.setAttribute('width', width);
  page.setAttribute('height', height);
  page.append(html);
  svg.append(page);
  const background = getComputedStyle(document.body).backgroundColor;
  return () => rasterize(svg, width, height, background);
}

// What cloning and serializing lose: form values, scroll positions and the top
// layer that modal dialogs are drawn in.
function copyState(original, copy) {
  if (original.matches('textarea')) copy.textContent = original.value;
  else if (original.matches('input[type="checkbox"], input[type="radio"]')) copy.toggleAttribute('checked', original.checked);
  else if (original.matches('input')) copy.setAttribute('value', original.value);
  else if (original.matches('option')) copy.toggleAttribute('selected', original.selected);
  const { scrollLeft, scrollTop } = original;
  if (scrollLeft || scrollTop) {
    copy.style.overflow = 'hidden';
    Array.from(original.children, (child, i) => {
      if (getComputedStyle(child).position !== 'fixed') copy.children[i].style.translate = `${-scrollLeft}px ${-scrollTop}px`;
    });
  }
}

async function rasterize(svg, width, height, background) {
  const image = new Image();
  image.src = `data:image/svg+xml,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`;
  await image.decode();
  const scale = Math.min(1, 1600 / Math.max(width, height));
  const frame = document.createElement('canvas');
  frame.width = Math.max(1, Math.round(width * scale));
  frame.height = Math.max(1, Math.round(height * scale));
  const ctx = frame.getContext('2d');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, frame.width, frame.height);
  ctx.drawImage(image, 0, 0, frame.width, frame.height);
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

// Only the topmost modal dialog takes input. Calls `place` with it, passing
// over `own`, or with nothing when none is open, whenever dialogs open or close.
export function followModals(own, place) {
  const modals = [...document.querySelectorAll('dialog:modal')]; // bottom to top
  function update(records) {
    for (const { target } of records) {
      if (!(target instanceof HTMLDialogElement)) continue;
      const at = modals.indexOf(target);
      if (at >= 0) modals.splice(at, 1);
      if (target.matches(':modal')) modals.push(target);
    }
    place(modals.findLast((modal) => modal !== own));
  }
  const observer = new MutationObserver(update);
  observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
  update([]);
  return { modals, flush: () => update(observer.takeRecords()), stop: () => observer.disconnect() };
}

export function installFeedback({ snapshot, send, host = document.body }) {
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = new URL('./playtest-feedback.css', import.meta.url);
  document.head.append(stylesheet);

  const open = document.createElement('button');
  open.type = 'button';
  open.id = 'feedback-open';
  open.textContent = 'Send feedback';
  open.setAttribute('aria-haspopup', 'dialog');
  const home = document.createComment('feedback');
  host.append(home, open);

  const sent = document.createElement('span');
  sent.className = 'feedback-announcement';
  sent.setAttribute('role', 'status');
  open.after(sent);

  const dialog = document.createElement('dialog');
  dialog.id = 'feedback-dialog';
  dialog.setAttribute('aria-labelledby', 'feedback-title');
  dialog.innerHTML = `
    <h2 id="feedback-title" tabindex="-1" autofocus>Send feedback</h2>
    <form>
      <div class="feedback-picture">
        <div class="feedback-preview">
          <canvas id="feedback-canvas" role="img" aria-label="Screenshot preview" hidden></canvas>
        </div>
        <div class="feedback-actions" role="group" aria-label="Screenshot">
          <button id="feedback-capture" type="button">Retry capture</button>
          <button id="feedback-undo" type="button" disabled>Undo box</button>
          <button id="feedback-clear" type="button" disabled>Clear boxes</button>
          <p id="feedback-capture-status" role="status"></p>
        </div>
      </div>
      <div class="feedback-details">
        <div class="feedback-fields">
          <ol id="feedback-boxes" aria-label="Screenshot comments" hidden></ol>
          <label id="feedback-text-label" for="feedback-text">Overall feedback</label>
          <textarea id="feedback-text" rows="3" maxlength="8192" required></textarea>
          <label for="feedback-contact">Contact (optional)</label>
          <input id="feedback-contact" type="text" autocomplete="email">
          <p class="feedback-privacy">Sent privately to the developers with the current machine and any attached image. Contact details are only used to reply.</p>
        </div>
        <p id="feedback-status" role="status"></p>
        <div class="feedback-actions feedback-submit">
          <button id="feedback-cancel" type="button">Cancel</button>
          <button id="feedback-send" type="submit" title="Send (Ctrl+Enter)" disabled>Send</button>
        </div>
      </div>
    </form>`;
  document.body.append(dialog);

  const top = followModals(dialog, (modal) => {
    if (modal) {
      if (open.parentElement !== modal) modal.append(open, sent);
    } else if (home.nextSibling !== open) {
      home.after(open, sent);
    }
  });

  const byId = (id) => dialog.querySelector(`#feedback-${id}`);
  const form = dialog.querySelector('form');
  const canvas = byId('canvas');
  const ctx = canvas.getContext('2d');
  const capture = byId('capture');
  const undo = byId('undo');
  const clear = byId('clear');
  const text = byId('text');
  const textLabel = byId('text-label');
  const contact = byId('contact');
  const cancel = byId('cancel');
  const submit = byId('send');
  const status = byId('status');
  const captureStatus = byId('capture-status');
  const comments = byId('boxes');
  const boxes = [];
  const boxColor = '#d62828';
  let active;
  let frame;
  let context;
  let sending = false;
  let capturing = false;

  function update() {
    canvas.hidden = !frame;
    comments.hidden = !boxes.length;
    for (const field of comments.querySelectorAll('textarea')) field.disabled = sending;
    undo.disabled = clear.disabled = sending || !boxes.length;
    canvas.classList.toggle('can-draw', !sending && boxes.length < maxFeedbackBoxes);
    capture.disabled = cancel.disabled = text.disabled = contact.disabled = sending;
    capture.textContent = frame ? 'Retake screenshot' : 'Retry capture';
    text.required = !hasBoxComment(boxes);
    textLabel.textContent = text.required ? 'Overall feedback' : 'Overall feedback (optional)';
    submit.disabled = sending || (text.required && !text.value.trim());
    submit.textContent = sending ? 'Sending…' : 'Send';
  }

  function resetBoxes() {
    active = undefined;
    boxes.length = 0;
    comments.replaceChildren();
  }

  function close() {
    dialog.close();
    resetBoxes();
    frame = context = undefined;
    canvas.width = canvas.height = 1;
    form.reset();
    status.textContent = captureStatus.textContent = '';
    update();
    open.focus();
  }

  async function takeScreenshot({ first }) {
    if (capturing || sending) return;
    capturing = true;
    if (active) {
      active = undefined;
      redraw();
    }
    // The picker needs the click's user activation; the captured editor must not include this modal.
    if (dialog.open) dialog.close();
    top.flush();
    status.textContent = captureStatus.textContent = '';
    try {
      let renderPage;
      try { renderPage = pageImage(top.modals); } catch { /* The tab capture may still work. */ }
      open.disabled = true;
      let image;
      if (tabCaptureAvailable()) {
        try { image = await captureTab(); } catch { /* A refused tab capture still allows a page image. */ }
      }
      image ??= await renderPage?.();
      if (!image) throw new Error('No page image');
      resetBoxes();
      frame = image;
      canvas.width = frame.width;
      canvas.height = frame.height;
      canvas.parentElement.style.setProperty('--screenshot-ratio', frame.width / frame.height);
      redraw();
    } catch {
      captureStatus.textContent = frame ? 'Retake unavailable' : 'Screenshot unavailable';
    } finally {
      capturing = false;
      open.disabled = false;
      update();
      dialog.showModal();
      if (!first) capture.focus({ preventScroll: true });
      else if (!frame) text.focus();
    }
  }

  open.addEventListener('click', (event) => {
    // A click inside a cutscene would otherwise advance it.
    event.stopPropagation();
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
    const pixel = (offset, displayed, size) => Math.round(Math.max(0, Math.min(size, offset * size / displayed)));
    return {
      x: pixel(event.clientX - rect.left, rect.width, canvas.width),
      y: pixel(event.clientY - rect.top, rect.height, canvas.height),
    };
  }

  function rectangle(from, to) {
    return { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y),
      width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y) };
  }

  function redraw() {
    if (!frame) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(frame, 0, 0);
    const scale = Math.max(canvas.width, canvas.height);
    // The numbers keep one small size on screen, however large the image is.
    const shown = canvas.getBoundingClientRect().width;
    const r = Math.min(Math.max(8, Math.round(9 * (shown ? canvas.width / shown : 1))), canvas.width / 2, canvas.height / 2);
    const draft = active && rectangle(active.from, active.to);
    const marks = draft?.width && draft.height ? [...boxes, draft] : boxes;
    ctx.lineWidth = Math.max(2, scale * 0.003);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = boxColor;
    for (const { x, y, width, height } of marks) ctx.strokeRect(x, y, width, height);
    ctx.lineWidth = Math.max(1.5, r / 6);
    ctx.strokeStyle = '#fff';
    ctx.font = `bold ${Math.max(1, Math.round(r * 1.1))}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    marks.forEach(({ x, y }, i) => {
      const cx = Math.max(r, Math.min(x, canvas.width - r));
      const cy = Math.max(r, Math.min(y, canvas.height - r));
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, 2 * Math.PI);
      ctx.fillStyle = boxColor;
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.fillText(String(i + 1), cx, cy);
    });
  }

  function addBox(rect) {
    const box = { ...rect, comment: '' };
    boxes.push(box);
    const item = document.createElement('li');
    const badge = document.createElement('span');
    badge.textContent = boxes.length;
    badge.setAttribute('aria-hidden', 'true');
    const field = document.createElement('textarea');
    field.setAttribute('aria-label', `Box ${boxes.length} comment`);
    field.rows = 2;
    field.maxLength = maxBoxCommentLength;
    field.addEventListener('input', () => {
      box.comment = field.value;
      update();
    });
    item.append(badge, field);
    comments.append(item);
    update();
    field.focus();
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (!frame || sending || active || boxes.length >= maxFeedbackBoxes || event.button !== 0) return;
    const at = point(event);
    active = { id: event.pointerId, from: at, to: at };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (active?.id !== event.pointerId) return;
    active.to = point(event);
    redraw();
  });
  canvas.addEventListener('pointerup', (event) => {
    if (active?.id !== event.pointerId) return;
    const rect = rectangle(active.from, point(event));
    active = undefined;
    if (rect.width && rect.height) addBox(rect);
    redraw();
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, (event) => {
      if (active?.id !== event.pointerId) return;
      active = undefined;
      redraw();
    });
  }
  undo.addEventListener('click', () => {
    active = undefined;
    boxes.pop();
    comments.lastElementChild.remove();
    redraw();
    update();
    if (undo.disabled) capture.focus();
  });
  clear.addEventListener('click', () => {
    resetBoxes();
    redraw();
    update();
    capture.focus();
  });

  sendOnCtrlEnter(form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const message = text.value.trim();
    if (sending || (!message && !hasBoxComment(boxes))) return;
    active = undefined;
    redraw();
    sending = true;
    status.textContent = 'Sending feedback…';
    const address = contact.value.trim();
    update();
    try {
      const { level, floor } = context;
      await send({ type: 'feedback', level, floor,
        ...(message ? { text: message } : {}),
        ...(address ? { contact: address } : {}),
        ...(frame ? { screenshot: canvas.toDataURL('image/png') } : {}),
        ...(boxes.length ? { annotations: boxes.map((box) => ({ ...box, comment: box.comment.trim() })) } : {}) });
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
