import { campaignHTML } from '../../../campaign/text.mjs';
import type { BoardWords } from '../../../campaign/text.mjs';

const layers: BoardWords = { level: 'layer', levels: 'layers', name: (n) => (n ? `layer ${n}` : 'bottom layer') };
export const prose = (text: string) => campaignHTML(text, layers);

type Choice = [label: string, action?: () => void, id?: string];

export function setupDialog(dialog: HTMLDialogElement) {
  const heading = dialog.querySelector<HTMLElement>('#dialog-title')!;
  const body = dialog.querySelector<HTMLElement>('#dialog-text')!;
  const actions = dialog.querySelector<HTMLElement>('#dialog-buttons')!;
  let onEscape: (() => void) | false | undefined;
  let opener: HTMLElement | null;

  function close() {
    if (!dialog.open) return;
    dialog.close();
    opener?.focus({ preventScroll: true });
  }
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    if (onEscape === false) return;
    if (onEscape) onEscape();
    else close();
  });

  // A click outside the card of an aside dialog acts as Esc.
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog || !dialog.classList.contains('aside')) return;
    const r = dialog.getBoundingClientRect();
    if (event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom) return;
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
  });

  function show(title: string, html: string, choices: Choice[], options: {
    primary?: boolean; stacked?: boolean; screen?: boolean; aside?: boolean; below?: boolean; escape?: typeof onEscape; focus?: string;
    split?: boolean; // a picture on the left, beside the title, text and buttons
    note?: string; // small print beside the buttons
  } = {}) {
    if (!dialog.open) opener = document.activeElement as HTMLElement | null;
    onEscape = options.escape;
    heading.textContent = title;
    body.innerHTML = html;
    actions.replaceChildren(...choices.map(([label, action, id], i) => {
      const button = document.createElement('button');
      button.textContent = label;
      if (id) button.id = id;
      if (options.primary && i === 0) button.className = 'primary';
      button.onclick = action ?? close;
      return button;
    }));
    if (options.note) {
      const note = document.createElement('small');
      note.textContent = options.note;
      actions.append(note);
    }
    dialog.classList.toggle('split', !!options.split);
    dialog.classList.toggle('stacked', !!options.stacked);
    dialog.classList.toggle('screen', !!options.screen);
    dialog.classList.toggle('aside', !!options.aside);
    dialog.classList.toggle('below', !!options.below);
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    const focus = (options.focus && dialog.querySelector<HTMLElement>(options.focus)) || actions.firstElementChild as HTMLElement;
    focus?.focus({ preventScroll: !options.focus });
  }
  return { show, close };
}

export const aboutText = `<p>Hi, I'm Kameliya Golova. I teach a functional programming course, and I'm making Proving with Pipes so students can build programs and proofs with their hands before they write them in Lean. By day I'm a lecturer at JetBrains, where I teach and do research on Kotlin, including some work in Lean.</p>
<p>Find me on <a href="https://bsky.app/profile/jesyspa.bsky.social" target="_blank" rel="noopener">Bluesky (@jesyspa.bsky.social)</a> or at <a href="https://jesyspa.dev" target="_blank" rel="noopener">jesyspa.dev</a>.</p>`;

// Every control, with how the mouse and the keyboard reach it.
const CONTROLS: [action: string, mouse: string, key: string][] = [
  ['Wire', 'Drag port to port, or click both', 'Enter on each port'],
  ['Place machine', 'Click it, then your machine; or drag it in', '1–9, 0 or P for list, then Enter (places under the pointer)'],
  ['Keep placing', 'Shift-click', 'Shift+Enter'],
  ['Size zone or Match', 'Drag while placing; drag an edge later', 'Arrows on corner'],
  ['Cancel', 'Right-click', 'Esc'],
  ['Set hotkey slot', 'Drag a machine onto the bar', ''],
  ['Clear hotkey slot', 'Drag it off the bar', ''],
  ['Move machine', 'Drag', ''],
  ['Delete', 'Hover or select, then Delete', 'Del'],
  ['Edit input', 'Double-click its output', 'F2'],
  ['Add input', '+ on the zone', 'I'],
  ['Use function', 'Hover or select an output, then Use function', 'A'],
  ['Change number or Build', 'Hover or select, then − or +', '[, ]'],
  ['Make blueprint', 'Hover or select, then Make blueprint; Turn back into a zone undoes it', 'B'],
  ['Raise or lower', 'Hover or select, then Raise or Lower', 'PgUp, PgDn'],
  ['Show layers', 'Drag the arrows of Layers', 'Arrows on an arrow'],
  ['Hint', 'Show hint', ''],
  ['Pan', 'Drag empty space', ''],
  ['Zoom', 'Wheel', '+, −'],
  ['Fit your machine', '', 'F'],
  ['Undo, redo', 'Undo, Redo', 'Ctrl+Z, Ctrl+Y'],
  ['Light or dark', 'Menu', 'T'],
];
export const controlsTable = (layers: boolean) => `<table class="controls"><thead><tr><th>Action</th><th>Mouse</th><th>Key</th></tr></thead><tbody>${
  CONTROLS.filter(([action]) => layers || (action !== 'Raise or lower' && action !== 'Show layers'))
    .map(([action, mouse, key]) => `<tr><th scope="row">${action}</th><td>${mouse}</td><td>${key}</td></tr>`).join('')}</tbody></table>`;
