import { campaignHTML } from '../../../campaign/text.mjs';
import type { BoardWords } from '../../../campaign/text.mjs';
import { K, endW, pillW, tagAnchor, tagBox, tagOutline, tagW } from '../canvas/geometry.ts';

function diagramPort(wireX: number, y: number, text: string, side: 'top' | 'bottom', typed = false) {
  const pill = { x: wireX - endW(typed) - pillW(text) / 2, y, w: tagW(text, false, typed), h: K.PILL };
  const box = tagBox(pill, 1, typed), anchor = tagAnchor(pill, side, typed);
  return `<g class="ports"><rect x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}"/>
    <path d="M${tagOutline(pill, side, 1, typed).map(p => `${p.x} ${p.y}`).join('L')}Z"/></g>
    ${typed ? `<path class="callouts" stroke-dasharray="3 2" d="M${box.x + box.w / 2} ${side === 'top' ? y + 26 : y - 10}V${y + 8}"/>
      <circle cx="${box.x + box.w / 2}" cy="${y + 8}" r="3" class="block"/>` : ''}
    <circle cx="${anchor.x}" cy="${anchor.y + (side === 'top' ? -K.DOT_OUT : K.DOT_OUT)}" r="4" class="block"/>
    <text x="${anchor.x}" y="${y + 12}" text-anchor="middle">${text}</text>`;
}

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

  function show(title: string, html: string, choices: Choice[], options: {
    primary?: boolean; stacked?: boolean; escape?: typeof onEscape; focus?: string;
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
    dialog.classList.toggle('stacked', !!options.stacked);
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    const focus = (options.focus && dialog.querySelector<HTMLElement>(options.focus)) || actions.firstElementChild as HTMLElement;
    focus?.focus({ preventScroll: !options.focus });
  }
  return { show, close };
}

export const aboutText = `<p>Hi, I'm Komi Golova. I teach a functional programming course, and I'm making Proving with Pipes so students can build programs and proofs with their hands before they write them in Lean. By day I'm a lecturer at JetBrains, where I teach and do research on Kotlin, including its formal semantics in Lean.</p>
<p>Find me on <a href="https://bsky.app/profile/jesyspa.bsky.social" target="_blank" rel="noopener">Bluesky (@jesyspa.bsky.social)</a> or at <a href="https://jesyspa.dev" target="_blank" rel="noopener">jesyspa.dev</a>.</p>`;

// Every control, with how the mouse and the keyboard reach it.
const CONTROLS: [action: string, mouse: string, key: string][] = [
  ['Wire', 'Drag port to port, or click both', 'Enter on each port'],
  ['Place block', 'Click it, then the machine; or drag it in', '1–9, 0 · P for list'],
  ['Keep placing', 'Shift-click', ''],
  ['Size zone or Match', 'Drag while placing; drag an edge later', 'Arrows on corner'],
  ['Cancel', 'Right-click', 'Esc'],
  ['Set hotkey slot', 'Drag a block onto the bar', ''],
  ['Clear hotkey slot', 'Drag it off the bar', ''],
  ['Move block', 'Drag', ''],
  ['Delete', 'Hover or select, then Delete', 'Del'],
  ['Edit input', 'Double-click its outlet', 'F2'],
  ['Add input', '+ on the zone', 'I'],
  ['Blueprint', 'Hover or select, then To blueprint', 'B'],
  ['Raise or lower', 'Hover or select, then Raise or Lower', 'PgUp, PgDn'],
  ['Pan', 'Drag empty space', ''],
  ['Zoom', 'Wheel', '+, −'],
  ['Fit machine', '', 'F'],
  ['Undo, redo', 'Undo, Redo', 'Ctrl+Z, Ctrl+Y'],
  ['Light or dark', 'Menu', 'T'],
];
export const controlsTable = (layers: boolean) => `<table class="controls"><thead><tr><th>Action</th><th>Mouse</th><th>Key</th></tr></thead><tbody>${
  CONTROLS.filter(([action]) => layers || action !== 'Raise or lower')
    .map(([action, mouse, key]) => `<tr><th scope="row">${action}</th><td>${mouse}</td><td>${key}</td></tr>`).join('')}</tbody></table>`;

export const wiringExample = `<svg class="dialog-diagram" viewBox="0 0 310 94" role="img" aria-label="A wire carrying a proof of p from an outlet to a socket">
  <rect class="casing" x="2" y="2" width="306" height="90" rx="4"/>
  <path class="pipe" d="M78 28V47H234V62"/>
  ${diagramPort(78, 12, 'p', 'bottom', true)}${diagramPort(234, 62, 'p', 'top', true)}
  <text x="112" y="26">Outlet</text><text x="138" y="41">Wire</text><text x="154" y="77">Output</text>
</svg>`;

export const machineExample = `<figure class="machine-example"><svg class="dialog-diagram" viewBox="0 0 310 178" role="img" aria-label="The addOne machine takes a Nat into the Nat.succ block and returns its result.">
  <rect class="casing" x="2" y="2" width="306" height="174" rx="4"/>
  <path class="pipe" d="M100 31V55M100 115V149"/>
  <rect class="block" x="56" y="71" width="88" height="28" rx="3"/>
  ${diagramPort(100, 15, 'Nat', 'bottom')}${diagramPort(100, 55, 'Nat', 'top')}
  ${diagramPort(100, 99, 'Nat', 'bottom')}${diagramPort(100, 149, 'Nat', 'top')}
  <text x="100" y="89" text-anchor="middle">Nat.succ</text>
  <g aria-hidden="true"><path class="callouts" d="M133 23h68M150 85h51M109 132h92M133 157h68"/>
    <text x="207" y="27">Input</text><text x="207" y="89">Block</text><text x="207" y="136">Wire</text><text x="207" y="161">Output</text></g>
</svg><figcaption>This machine adds one to its input.</figcaption></figure>`;
