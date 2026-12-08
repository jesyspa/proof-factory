import { blockLabel, numeral } from '../../../core/notation.ts';
import { spine } from '../../../core/terms.ts';
import { lambdaTitle, portKey, samePort } from '../../graph.ts';
import type { End, Outlet, Port } from '../../graph.ts';
import { hintSources, nextJobHint } from '../../job-hint.ts';
import type { HintStep } from '../../job-hint.ts';
import { MIN_SCALE } from '../camera.ts';
import type { Ctx } from '../view.ts';
import { paletteItems } from './palette.ts';

export type HintAction = 'highlight' | 'apply' | 'output';
const NS = 'http://www.w3.org/2000/svg';
const selector = (attr: string, value: string) => `[data-${attr}="${CSS.escape(value)}"]`;
const plug = (e: End<Port>) => selector(e.port.kind === 'out' || e.port.kind === 'port' ? 'outlet' : 'socket', `${e.node}|${portKey(e.port)}`);
const inspectOnly = (step: HintStep) => step.kind === 'output' || step.kind === 'socket';

export function setupHint(ctx: Ctx, button: HTMLButtonElement, enabled: () => boolean, log: (action: HintAction) => void) {
  const { game, view, svg } = ctx;
  let pending: { step: HintStep; board: typeof game.machine; job: string; sources: End<Outlet>[] } | undefined;
  let reference: { job: string; ref: typeof game.machine; starter: typeof game.machine; unseen: Set<string> } | undefined;
  let paletteMark: Element | null = null;
  const overlay = document.createElementNS(NS, 'g');
  overlay.classList.add('job-hint-overlay');
  overlay.setAttribute('aria-hidden', 'true');
  const target = (selector: string) => svg.querySelector(`${selector}:not(.layer-obscured *)`);
  const node = (id: string) => target(selector('node', id));
  const endpoint = (e: End<Port>) => svg.querySelector(plug(e)) ? target(plug(e)) : node(e.node);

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
    const ring = (b: DOMRect | undefined, extra = {}) => b && shape('rect', { x: b.left - board.left - 3, y: b.top - board.top - 3, width: b.width + 6, height: b.height + 3, rx: 5, ...extra });
    // A plug without its wider hit area, so the ring stops above a value under it.
    const drawn = (el: Element | null | undefined) => {
      const parts = [...el?.querySelectorAll(':scope > :not([data-plug-hit], title)') ?? []].map(c => c.getBoundingClientRect()).filter(r => r.width && r.height);
      if (!el?.matches('.plug') || !parts.length) return el?.getBoundingClientRect();
      const x = Math.min(...parts.map(r => r.left)), y = Math.min(...parts.map(r => r.top));
      return new DOMRect(x, y, Math.max(...parts.map(r => r.right)) - x, Math.max(...parts.map(r => r.bottom)) - y);
    };
    for (const el of targets(step)) ring(drawn(el));
    for (const from of pending.sources) ring(drawn(target(plug(from))), { class: 'job-hint-source' });
    const [a, b] = boxes;
    if (step.kind === 'wire' && a && b) {
      // Dot to dot, leaving sideways, clear of the tag and the value under it.
      const [a, b] = targets(step).map(el => (el!.querySelector('circle') ?? el!).getBoundingClientRect());
      const x = a.left + a.width / 2 - board.left, y = a.top + a.height / 2 - board.top;
      const tx = b.left + b.width / 2 - board.left, ty = b.top + b.height / 2 - board.top;
      shape('path', { d: `M${x} ${y} C${x + 0.8 * (tx - x)} ${y} ${tx} ${(y + ty) / 2} ${tx} ${ty}` });
    }
    if (step.kind === 'block') {
      const r = step.ref;
      const item = step.container && paletteItems(game).flatMap(s => s.items).find(i =>
        (i.template.kind === 'map' || i.template.kind === 'bind') && i.template.impl.name === step.container!.impl.name);
      const key = item ? item.key : r.kind === 'const' ? (numeral(r.name) && !game.job.allows.constants.includes(r.name) ? 'number' : `const:${r.name}`) : r.kind;
      if (!step.reuse) paletteMark = document.querySelector(`#palette ${selector('palette', key)}`);
      const dest = step.reuse ? b : a;
      const label = item ? item.label : r.kind === 'const' ? blockLabel(r.name) : r.kind === 'sort' ? (r.level === 0 ? 'Prop' : 'Type')
        : r.kind === 'lambda' ? lambdaTitle(r.blueprint) : { pi: 'Π zone', match: 'Match', self: 'Self', build: 'Build', arrow: '→' }[r.kind];
      // Mid-zone, clear of its title.
      if (dest) shape('text', { x: Math.max(12, dest.left - board.left + dest.width / 2), y: Math.max(26, dest.top - board.top + dest.height / 2), 'text-anchor': 'middle' }).textContent = label;
    } else if (step.kind === 'blueprint') {
      paletteMark = document.querySelector('#blueprint:not([hidden])');
      if (a && !paletteMark) shape('text', { x: Math.max(12, a.left - board.left + 12), y: Math.max(26, a.top - board.top + 26) }).textContent = 'Make blueprint';
    }
    paletteMark?.classList.add('job-hint-control');
    svg.append(overlay);
  }

  function includeTargets(step: HintStep) {
    switch (step.kind) {
      case 'wire': game.revealTargets(step.from, step.to); break;
      case 'output': case 'socket': game.revealTargets(step.to); break;
      case 'block': game.revealTargets({ node: step.zone }, ...(step.reuse ? [{ node: step.reuse }] : [])); break;
      case 'dock': case 'blueprint': game.revealTargets({ node: step.node }); break;
    }
  }

  function reveal(step: HintStep) {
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
    if (!enabled() || game.solved || view.moving) return;
    Object.assign(view, { placing: null, wiring: null, preview: null });
    const job = game.jobKey();
    if (pending?.board === game.machine && pending.job === job) {
      const { step } = pending;
      includeTargets(step);
      if (inspectOnly(step)) { log('output'); reveal(step); return; }
      pending = undefined;
      log('apply');
      const placed = game.applyHint(step);
      if (placed) view.selected = { kind: 'node', id: placed };
      ctx.refresh();
      return;
    }
    if (reference?.job !== job) {
      const starter = game.start();
      reference = { job, ...game.hintGuide(starter), starter };
    }
    const step = nextJobHint(game.machine, reference.ref, game.analysis, {
      starter: reference.starter, moved: new Set(Object.keys(game.presentation.moved)), zones: game.shift.zones[game.i], unseen: reference.unseen,
    });
    includeTargets(step);
    let sources: End<Outlet>[] = [];
    if (inspectOnly(step)) {
      // An outlet whose type is not known yet would fit anything; Hint does not suggest it.
      const { metas, outlets } = game.analysis;
      const known = (node: string, port: Outlet) => {
        const type = outlets.get(node)?.find(o => samePort(o.outlet, port))?.type;
        return !!type && !metas.isUnsolved(spine(metas.whnf(type))[0]);
      };
      const candidates = game.scene.nodes.flatMap(({ id: node, plugs }) => plugs.flatMap(({ outlet }) =>
        outlet && known(node, outlet) ? [{ node, port: outlet }] : []));
      sources = hintSources(game.machine, step.to, candidates, from => game.wireFits(from, step.to));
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
      // A solved job needs the room for Next job.
      button.hidden = !enabled() || game.solved;
      if (pending && (pending.board !== game.machine || pending.job !== game.jobKey() || game.solved)) pending = undefined;
    },
    draw,
    // The overlay follows the board when the camera moves.
    moved() { if (pending) draw(); },
  };
}
