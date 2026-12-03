import { blockLabel, numeral } from '../../../core/notation.mjs';
import { portKey } from '../../graph.ts';
import type { End, Outlet, Port } from '../../graph.ts';
import { blockBlueprintReference, hintSources, nextJobHint } from '../../job-hint.ts';
import type { HintStep } from '../../job-hint.ts';
import { MIN_SCALE } from '../camera.ts';
import { deckOf, portDeck, wireFault } from '../decks.ts';
import type { Ctx } from '../view.ts';
import { paletteItems } from './palette.ts';

export type HintAction = 'highlight' | 'apply' | 'output';
const NS = 'http://www.w3.org/2000/svg';
const selector = (attr: string, value: string) => `[data-${attr}="${CSS.escape(value)}"]`;
const plug = (e: End<Port>) => selector(e.port.kind === 'out' || e.port.kind === 'port' ? 'outlet' : 'socket', `${e.node}|${portKey(e.port)}`);
const inspectOnly = (step: HintStep) => step.kind === 'output' || step.kind === 'socket';

export function setupHint(ctx: Ctx, button: HTMLButtonElement, enabled: boolean, log: (action: HintAction) => void) {
  const { game, view, svg } = ctx;
  let pending: { step: HintStep; board: typeof game.machine; job: string; sources: End<Outlet>[] } | undefined;
  let reference: { job: string; ref: typeof game.machine; starter: typeof game.machine } | undefined;
  let paletteMark: Element | null = null;
  const overlay = document.createElementNS(NS, 'g');
  overlay.classList.add('job-hint-overlay');
  overlay.setAttribute('aria-hidden', 'true');
  const node = (id: string) => svg.querySelector(selector('node', id));
  const endpoint = (e: End<Port>) => svg.querySelector(plug(e)) ?? node(e.node);

  function targets(step: HintStep): (Element | null)[] {
    switch (step.kind) {
      case 'wire': return [endpoint(step.from), endpoint(step.to)];
      case 'output': case 'socket': return [endpoint(step.to)];
      case 'block': return [node(step.reuse ?? step.zone), ...(step.reuse ? [node(step.zone)] : [])];
      case 'dock': return [node(step.node), svg.querySelector(selector('addport', step.node))];
      case 'blueprint': return [node(step.node)];
    }
  }
  function shape(tag: 'rect' | 'path' | 'text', attrs: Record<string, string | number>) {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    overlay.append(el);
    return el;
  }
  function draw() {
    overlay.remove();
    overlay.replaceChildren();
    paletteMark?.classList.remove('job-hint-control');
    paletteMark = null;
    button.textContent = pending && !inspectOnly(pending.step) ? 'Apply step' : 'Show hint';
    if (!pending) return;
    const { step } = pending;
    const board = svg.getBoundingClientRect();
    const boxes = targets(step).map(el => el?.getBoundingClientRect());
    const ring = (b: DOMRect | undefined, extra = {}) => b && shape('rect', { x: b.left - board.left - 3, y: b.top - board.top - 3, width: b.width + 6, height: b.height + 6, rx: 5, ...extra });
    for (const b of boxes) ring(b);
    for (const from of pending.sources) ring(svg.querySelector(plug(from))?.getBoundingClientRect(), { class: 'job-hint-source' });
    const [a, b] = boxes;
    if (step.kind === 'wire' && a && b) {
      const x = a.left + a.width / 2 - board.left, y = a.top + a.height / 2 - board.top;
      const tx = b.left + b.width / 2 - board.left, ty = b.top + b.height / 2 - board.top;
      const mid = (y + ty) / 2;
      shape('path', { d: `M${x} ${y} C${x} ${mid} ${tx} ${mid} ${tx} ${ty}` });
    }
    if (step.kind === 'block') {
      const r = step.ref;
      const item = step.container && paletteItems(game).flatMap(s => s.items).find(i =>
        (i.template.kind === 'map' || i.template.kind === 'bind') && i.template.impl.name === step.container!.impl.name);
      const key = item ? item.key : r.kind === 'const' ? (numeral(r.name) && !game.job.allows.constants.includes(r.name) ? 'number' : `const:${r.name}`) : r.kind;
      if (!step.reuse) paletteMark = document.querySelector(`#palette ${selector('palette', key)}`);
      const dest = step.reuse ? b : a;
      const label = item ? item.label : r.kind === 'const' ? blockLabel(r.name) : r.kind === 'sort' ? (r.level === 0 ? 'Prop' : 'Type')
        : { lambda: 'λ zone', pi: 'Π zone', match: 'Match', self: 'Self', build: 'Build', arrow: '→' }[r.kind];
      if (dest) shape('text', { x: Math.max(12, dest.left - board.left + 12), y: Math.max(26, dest.top - board.top + 26) }).textContent = label;
    } else if (step.kind === 'blueprint' || step.kind === 'dock') {
      paletteMark = document.querySelector(step.kind === 'blueprint' ? '#blueprint:not([hidden])' : '#add-dock:not([hidden])');
      if (a && !paletteMark) shape('text', { x: Math.max(12, a.left - board.left + 12), y: Math.max(26, a.top - board.top + 26) }).textContent = step.kind === 'blueprint' ? 'To blueprint' : 'Add input';
    }
    paletteMark?.classList.add('job-hint-control');
    svg.append(overlay);
  }

  function reveal(step: HintStep) {
    const { decks } = game.scene;
    if ('to' in step) {
      const dest = portDeck(decks, step.to.node, step.to.port);
      view.focus = step.kind === 'wire' && portDeck(decks, step.from.node, step.from.port) !== dest ? null : dest;
    } else view.focus = deckOf(decks, step.kind === 'block' ? step.reuse ?? step.zone : step.node);
    if (step.kind === 'blueprint' || step.kind === 'dock') view.selected = { kind: 'node', id: step.node };
    ctx.refresh();
    paletteMark?.closest('details')?.setAttribute('open', '');
    if (paletteMark?.closest('nav')) paletteMark.scrollIntoView({ block: 'nearest' });
    const board = svg.getBoundingClientRect();
    const boxes = targets(step).flatMap(el => el ? [el.getBoundingClientRect()] : []);
    if (!boxes.length) return;
    // Use the zone's header, not its entire footprint, as the placement anchor.
    const points = boxes.map(b => ({ x: b.left + b.width / 2 - board.left, y: b.top + Math.min(b.height / 2, 80) - board.top }));
    const xs = points.map(p => p.x), ys = points.map(p => p.y);
    const l = Math.min(...xs), r = Math.max(...xs), t = Math.min(...ys), b = Math.max(...ys);
    if (l >= 30 && t >= 30 && r <= board.width - 30 && b <= board.height - 30) return;
    const { x, y, scale } = view.camera;
    const fit = Math.max(MIN_SCALE, scale * Math.min(1, board.width / (r - l + 100), board.height / (b - t + 100)));
    view.camera = { x: x + (l + r) / 2 / scale - board.width / 2 / fit, y: y + (t + b) / 2 / scale - board.height / 2 / fit, scale: fit };
    ctx.draw();
  }

  button.onclick = () => {
    if (!enabled || game.solved || view.moving) return;
    Object.assign(view, { placing: null, wiring: null, preview: null });
    const job = game.jobKey();
    if (pending?.board === game.machine && pending.job === job) {
      const { step } = pending;
      if (inspectOnly(step)) { log('output'); reveal(step); return; }
      pending = undefined;
      log('apply');
      const placed = game.applyHint(step);
      if (placed) view.selected = { kind: 'node', id: placed };
      if (step.kind === 'block' && view.selected?.kind === 'node') view.focus = deckOf(game.scene.decks, view.selected.id);
      ctx.refresh();
      return;
    }
    if (reference?.job !== job) {
      const { allows } = game.job;
      const ref = game.shift.machine(game.i, { solution: true, locked: true });
      const starter = game.start();
      reference = { job, ref: allows.blueprint && !allows.lambda ? blockBlueprintReference(ref, starter) : ref, starter };
    }
    const step = nextJobHint(game.machine, reference.ref, game.analysis, {
      starter: reference.starter, moved: new Set(Object.keys(game.presentation.pins)), zones: game.shift.zones[game.i],
    });
    let sources: End<Outlet>[] = [];
    if (inspectOnly(step)) {
      const candidates = [...game.analysis.outlets].flatMap(([node, infos]) => infos.flatMap(({ outlet, type }) =>
        type && svg.querySelector(plug({ node, port: outlet })) ? [{ node, port: outlet }] : []));
      sources = hintSources(game.machine, step.to, candidates, m => game.shift.check(game.i, m).machines.at(-1)!.analysis)
        // An input rises to the deck it is used on.
        .filter(from => from.port.kind === 'port' || !wireFault(game.scene.decks, { from, to: step.to }));
    }
    pending = { step, board: game.machine, job, sources };
    log(inspectOnly(step) ? 'output' : 'highlight');
    reveal(step);
  };
  addEventListener('keydown', e => {
    if (e.key === 'Escape' && pending && !document.querySelector('dialog[open]')) {
      pending = undefined;
      draw();
    }
  }, true);

  return {
    refresh() {
      button.hidden = !enabled;
      button.disabled = game.solved;
      if (pending && (pending.board !== game.machine || pending.job !== game.jobKey() || game.solved)) pending = undefined;
    },
    draw,
  };
}
