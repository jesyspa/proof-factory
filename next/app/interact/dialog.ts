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

export const wiringExample = `<svg class="dialog-diagram" viewBox="0 0 310 94" role="img" aria-label="A wire carrying a proof of p from an outlet to a socket">
  <rect class="casing" x="2" y="2" width="306" height="90" rx="4"/>
  <path class="pipe" d="M78 32v19h150v11"/>
  <g class="ports"><rect x="54" y="14" width="43" height="23"/><rect x="204" y="62" width="43" height="18"/></g>
  <path class="callouts" d="M61 18v12m150 37v8M72 33h12"/>
  <text x="78" y="28" text-anchor="middle">p</text><text x="228" y="75" text-anchor="middle">p</text>
  <text x="110" y="28">Outlet</text><text x="138" y="45">Wire</text><text x="159" y="75">Goal</text>
</svg>`;

export const machineExample = `<figure class="machine-example"><svg class="dialog-diagram" viewBox="0 0 310 178" role="img" aria-label="The addOne machine: a wire carries input n of type Nat into the Nat.succ block. Another carries the result to the output, also of type Nat.">
  <rect class="casing" x="2" y="2" width="306" height="174" rx="4"/>
  <path class="pipe" d="M100 29v34m0 47v45"/>
  <rect class="block" x="56" y="62" width="88" height="49" rx="3"/>
  <g class="ports"><rect x="74" y="15" width="52" height="18" rx="5"/><rect x="74" y="148" width="52" height="18" rx="5"/></g>
  <text x="100" y="28" text-anchor="middle">n : Nat</text><text x="100" y="91" text-anchor="middle">Nat.succ</text><text x="100" y="161" text-anchor="middle">Nat</text>
  <g aria-hidden="true"><path class="callouts" d="M132 24h69M150 86h51M109 126h92M132 157h69"/>
    <text x="207" y="28">Input n</text><text x="207" y="90">Block</text><text x="207" y="130">Wire</text><text x="207" y="161">Output</text></g>
</svg><figcaption>This machine adds one to <code>n</code>.</figcaption></figure>`;
