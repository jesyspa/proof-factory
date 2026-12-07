// The starting-board screen: the game's own page and board, on the job as the
// editor has it. It runs before the game's script, which asks it what to load
// instead of the campaign. Start writes the board back to the job; Solution and
// Player view only look.
import { highlightable, outlineOf, parseChapter } from '../../../campaign/schema.mjs';
import type { Chapter, Level } from '../../../campaign/schema.mjs';
import { elementName, elementOf, findElement, startOf } from '../../start-term.ts';
import type { Element, Start } from '../../start-term.ts';
import { Shift } from '../../level.ts';
import { portKey } from '../../graph.ts';
import type { Ctx } from '../view.ts';
import { el } from './dom.ts';

// What the editor's page hands this one.
export interface BoardHost {
  chapter: Chapter;
  job: string;
  write(start: Start): void;
  highlight(name: string): void;
  // The job's comments on board elements, numbered as the pane lists them.
  pins(): { element: Element; text: string }[];
  comment(element: Element): void;
}
const host = (parent as unknown as { boardHost: BoardHost }).boardHost;
const { chapter } = host;
const job = () => chapter.levels.find((l) => l.id === host.job)!;
const index = chapter.levels.findIndex((l) => l.id === host.job);

let shift: Shift;
const rebuild = () => { shift = new Shift(parseChapter(chapter, chapter.id)); };
rebuild();
const files = { get outline() { return [outlineOf(shift.chapter)]; }, shift: () => shift, manifest: { hint: false } };

type Mode = 'Start' | 'Solution' | 'Player view';

function start({ ctx, reset }: { ctx: Ctx; reset(): void }) {
  const { game, view, svg } = ctx;
  const pick = ({ start, startingBlocks }: Level): Start => structuredClone({ ...(startingBlocks ? { startingBlocks } : {}), ...(start === undefined ? {} : { start }) });
  const original = pick(job());
  let mode: Mode = 'Start';
  let seen = '';

  const state = el('pre', { id: 'start-as' });
  const modes = (['Start', 'Solution', 'Player view'] as const).map((name) => el('button', { type: 'button', onclick: () => show(name) }, name));
  const highlights = el('span', {}, ...highlightable(job().allows).map((name) => {
    const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: !!job().highlights?.includes(name) });
    box.onchange = () => { host.highlight(name); rebuild(); };
    return el('label', {}, box, ` ${name} `);
  }));
  // The game's header makes way; its title stays, hidden, for the game to write.
  const header = document.querySelector<HTMLElement>('header.bar')!;
  for (const child of header.children) (child as HTMLElement).hidden = true;
  header.append(el('span', { id: 'authoring', title: 'Press C to comment on the selected port, block or zone.' },
    ...modes, el('button', { type: 'button', onclick: () => { host.write(original); show('Start'); } }, 'Reset'), ' Highlight: ', highlights), state);

  const written = () => { state.textContent = 'Start as ' + (Object.keys(pick(job())).length ? JSON.stringify(pick(job())) : 'an empty board'); };

  function show(next: Mode) {
    mode = next;
    for (const button of modes) button.setAttribute('aria-pressed', String(button.textContent === mode));
    rebuild();
    game.open(0, index, true, false);
    if (mode === 'Solution') game.load(shift.machine(index, { solution: true }));
    seen = JSON.stringify(game.machine);
    svg.parentElement!.style.pointerEvents = mode === 'Solution' ? 'none' : '';
    written();
    reset();
    ctx.refresh();
  }

  // Writes the board back after each change to its blocks and wires.
  function sync() {
    const now = JSON.stringify(game.machine);
    if (mode !== 'Start' || now === seen) return;
    seen = now;
    const result = startOf(chapter, host.job, game);
    if ('problem' in result) {
      state.textContent = `Not written: ${result.problem}`;
      return;
    }
    host.write(result);
    written();
  }

  const pins = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  pins.setAttribute('class', 'pins');
  function pin() {
    const camera = svg.firstElementChild!;
    if (pins.parentNode !== camera) camera.append(pins);
    pins.replaceChildren(...host.pins().flatMap(({ element, text }, n) => {
      const found = findElement(game.machine, element);
      const node = found && game.scene.byId.get(found.node);
      if (!node) return [];
      const port = found.socket ?? found.outlet;
      const plug = port && node.plugs.find((p) => p.key === portKey(port) && !!p.outlet === !!found.outlet);
      const at = plug ? plug.at : { x: node.x + node.w, y: node.y };
      const mark = document.createElementNS(pins.namespaceURI, 'g') as SVGGElement;
      mark.setAttribute('transform', `translate(${at.x} ${at.y}) scale(${1 / view.camera.scale})`);
      mark.innerHTML = `<circle r="9"/><text dy="4">${n + 1}</text><title></title>`;
      mark.querySelector('title')!.textContent = `${elementName(element)}: ${text}`;
      return [mark];
    }));
  }
  const { draw, refresh } = ctx;
  ctx.draw = (countZoom) => { draw(countZoom); pin(); };
  ctx.refresh = () => { refresh(); sync(); };
  addEventListener('keydown', (event) => {
    const selected = view.selected;
    if (event.key !== 'c' || event.ctrlKey || event.metaKey || !selected || (event.target as Element & HTMLElement).matches('input, textarea')) return;
    event.preventDefault();
    const wire = selected.kind === 'wire' ? game.machine.wires.find((w) => w.id === selected.id) : undefined;
    const [id, port] = selected.kind === 'socket' ? [selected.id, selected.socket] : selected.kind === 'node' ? [selected.id, selected.outlet] : [wire!.from.node, wire!.from.port];
    host.comment(elementOf(game.machine, id, port));
  });
  (window as unknown as { redrawPins: () => void }).redrawPins = pin;
  show('Start');
}

(window as unknown as { authoring: object }).authoring = { files, start };
