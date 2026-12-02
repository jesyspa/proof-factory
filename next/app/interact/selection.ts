import { numeral } from '../../../core/notation.mjs';
import { isLocked, nodeDeleteRefusal, portDeleteRefusal } from '../../edit.ts';
import { isZone, portKey } from '../../graph.ts';
import type { End, Outlet } from '../../graph.ts';
import type { Ctx } from '../view.ts';
import type { PlaytestCount } from './playtest.ts';

type Rect = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;
const gap = 6;
const overlaps = (a: Rect, b: Rect) => a.right > b.left && a.left < b.right && a.top < b.bottom && a.bottom > b.top;

const box = (x: number, y: number, w: number, h: number): Rect => ({ left: x, right: x + w, top: y, bottom: y + h });
const clearOf = (r: Rect, ports: Rect[]) => !ports.some(p => overlaps(r, p));
const contains = (r: Rect, inner: Rect) => r.left <= inner.left && r.right >= inner.right && r.top <= inner.top && r.bottom >= inner.bottom;

// Prefer the edges of the selection. If they are crowded, sweep the free
// space, including inside large zones. Port edges are where gaps open up.
function barPosition(board: Rect, anchor: Rect, ports: Rect[], w: number, h: number) {
  const minX = board.left, maxX = board.right - w;
  const minY = board.top, maxY = board.bottom - h;
  if (maxX < minX || maxY < minY) return;
  const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x));
  const midY = (anchor.top + anchor.bottom - h) / 2;
  const beside = [[anchor.right + gap, midY], [anchor.left - w - gap, midY],
    [anchor.left, anchor.top - h - gap], [anchor.left, anchor.bottom + gap]];
  for (const [px, py] of beside) {
    const x = clamp(Math.round(px), minX, maxX), y = clamp(Math.round(py), minY, maxY);
    const r = box(x, y, w, h);
    if (!overlaps(r, anchor) && clearOf(r, ports)) return { x, y };
  }
  const leftToRight = ports.toSorted((a, b) => a.left - b.left);
  const ys = [anchor.top + gap, anchor.top - h - gap, anchor.bottom + gap, minY, ...ports.map(p => Math.ceil(p.bottom))];
  for (const py of ys) {
    const y = clamp(Math.round(py), minY, maxY);
    for (const start of [clamp(Math.round(anchor.left), minX, maxX), minX]) {
      let x = start;
      for (const p of leftToRight) {
        if (p.left >= x + w) break;
        if (p.right > x && p.top < y + h && p.bottom > y) x = Math.ceil(p.right);
      }
      if (x <= maxX) return { x, y };
    }
  }
}

export function setupSelection(ctx: Ctx, host: HTMLElement, count: (key: PlaytestCount) => void) {
  const { svg, view, game } = ctx;
  const button = (id: string) => host.querySelector<HTMLButtonElement>(`#${id}`)!;
  const build = button('build'), add = button('add-dock'), blueprint = button('blueprint');
  const del = button('delete'), less = button('step-less'), more = button('step-more');
  const inputs = host.querySelector<HTMLSelectElement>('#remove-input')!;
  let inputList = '';
  const rename = document.querySelector<HTMLDialogElement>('#rename')!;
  const name = rename.querySelector('input')!;
  let renameTarget: { node: string; port: string } | undefined;
  const cancelWire = () => { view.wiring = null; view.preview = null; };
  const findNode = (id: string) => game.machine.nodes.find((n) => n.id === id);
  const disarm = () => { cancelWire(); view.placing = null; svg.classList.remove('placing'); };

  function renameInput(from: End<Outlet>) {
    const n = findNode(from.node);
    if (from.port.kind !== 'port' || !n || !isZone(n) || n.kind === 'arm' || isLocked(n)) return false;
    const { port } = from.port;
    const p = n.ports.find((x) => x.id === port);
    if (!p) return false;
    renameTarget = { node: from.node, port };
    view.selected = { kind: 'node', id: from.node, outlet: from.port };
    cancelWire(); ctx.draw();
    name.value = p.name;
    name.setCustomValidity('');
    rename.showModal();
    name.select();
    return true;
  }
  rename.querySelector<HTMLButtonElement>('button[type=button]')!.onclick = () => rename.close();
  name.oninput = () => name.setCustomValidity('');
  rename.querySelector('form')!.onsubmit = (e) => {
    e.preventDefault();
    if (!renameTarget) return;
    const value = name.value.trim();
    const { node, port } = renameTarget;
    const n = findNode(node);
    if (n && isZone(n) && n.ports.find(p => p.id === port)?.name === value) { rename.close(); return; }
    const refused = value ? game.rename(node, port, value) : 'Enter a name.';
    if (refused) { name.setCustomValidity(refused); name.reportValidity(); return; }
    rename.close(); ctx.refresh();
  };

  const selectedNode = () => view.selected?.kind === 'node' && !view.selected.outlet ? findNode(view.selected.id) : undefined;
  const selectedOutlet = (): End<Outlet> | undefined => view.selected?.kind === 'node' && view.selected.outlet
    ? { node: view.selected.id, port: view.selected.outlet } : undefined;
  const canDelete = () => {
    const sel = view.selected;
    if (!sel) return false;
    if (sel.kind === 'wire') return game.machine.wires.some(w => w.id === sel.id && !w.locked);
    if (sel.outlet?.kind === 'port') return !portDeleteRefusal(game.machine, sel.id, sel.outlet.port);
    return !sel.outlet && !nodeDeleteRefusal(game.machine, sel.id);
  };
  function apply() {
    const from = selectedOutlet();
    if (!from || !game.canApplyFunction(from)) return;
    cancelWire();
    view.placing = { kind: 'build-from', from };
    ctx.draw();
    svg.focus({ preventScroll: true });
  }
  function addInput() {
    const n = selectedNode();
    if (!n || !game.canAddPort(n.id)) return false;
    cancelWire();
    if (!game.addPort(n.id)) {
      const zone = findNode(n.id);
      if (zone && isZone(zone)) view.selected = { kind: 'node', id: n.id, outlet: { kind: 'port', port: zone.ports.at(-1)!.id } };
    }
    ctx.refresh(); return true;
  }
  function toggle() {
    const n = selectedNode();
    if (!n || !game.canBlueprint(n.id)) return false;
    cancelWire(); game.blueprint(n.id); ctx.refresh(); return true;
  }
  function remove() {
    const sel = view.selected;
    if (!sel || !canDelete()) return false;
    disarm();
    const refused = sel.kind === 'node' && sel.outlet?.kind === 'port' ? game.removePort(sel.id, sel.outlet.port) : game.remove(sel);
    if (!refused) { count('deletes'); view.selected = null; }
    if (document.activeElement === del) svg.focus({ preventScroll: true });
    ctx.refresh(); return true;
  }
  function step(delta: -1 | 1) {
    const n = selectedNode();
    if (!n) return;
    if (n.kind === 'build') game.stepBuild(n.id, delta);
    else if (n.kind === 'const') game.stepNumber(n.id, delta);
    ctx.refresh();
  }
  build.onclick = apply; add.onclick = addInput; blueprint.onclick = toggle; del.onclick = remove;
  inputs.onchange = () => {
    const n = selectedNode(), port = inputs.value;
    if (!n || !port) return;
    disarm();
    if (!game.removePort(n.id, port)) count('deletes');
    inputs.value = '';
    svg.focus({ preventScroll: true });
    ctx.refresh();
  };
  less.onclick = () => step(-1); more.onclick = () => step(1);

  // Keep the hovered spot stable across redraws. If it becomes unsafe, hide
  // the list until the pointer leaves that spot rather than moving its targets.
  let held: Rect | undefined;
  host.addEventListener('pointerenter', e => {
    if (e.pointerType !== 'touch') held = host.getBoundingClientRect();
  });
  function release() {
    if (!held) return;
    held = undefined;
    actions.draw();
  }
  window.addEventListener('pointermove', e => {
    if (held && e.pointerType !== 'touch') {
      const p = box(e.clientX, e.clientY, 0, 0);
      if (!contains(held, p)) release();
    }
  });
  window.addEventListener('pointerout', e => {
    if (e.pointerType !== 'touch' && !e.relatedTarget) release();
  });

  const actions = {
    renameInput,
    key(k: string) {
      if (view.placing) return false;
      if (k === 'i') return addInput();
      if (k === 'b') return toggle();
      if (k === 'delete' || k === 'backspace') return remove();
      const from = k === 'f2' && selectedOutlet();
      return !!from && renameInput(from);
    },
    draw() {
      const sel = view.selected;
      if (!sel || view.placing || view.moving || view.preview?.dragging) { host.hidden = true; return; }
      const n = selectedNode(), from = selectedOutlet();
      build.hidden = !from || !game.canApplyFunction(from);
      add.hidden = !n || !game.canAddPort(n.id);
      blueprint.hidden = !n || !game.canBlueprint(n.id);
      const blue = !!(n && 'blueprint' in n && n.blueprint);
      blueprint.setAttribute('aria-pressed', String(blue));
      host.classList.toggle('zone-actions', !!n && isZone(n));
      const portsToRemove = n && isZone(n) ? n.ports.filter(p => !portDeleteRefusal(game.machine, n.id, p.id)) : [];
      inputs.hidden = !portsToRemove.length;
      const list = JSON.stringify(portsToRemove);
      if (list !== inputList) {
        inputs.length = 1;
        for (const p of portsToRemove) inputs.add(new Option(p.name, p.id));
        inputList = list;
      }
      del.textContent = from?.port.kind === 'port' ? 'Remove input' : n && isZone(n) ? 'Delete zone' : 'Delete';
      del.hidden = !canDelete();
      const number = n?.kind === 'const' && !isLocked(n) && !!game.job.allows.numerals && numeral(n.name);
      const down = n?.kind === 'build' && game.buildStep(n.id, -1), up = n?.kind === 'build' && game.buildStep(n.id, 1);
      const adjustable = n?.kind === 'build' && !isLocked(n) && !!game.job.allows.build &&
        ((game.analysis.applications.get(n.id)?.count ?? 0) > 1 || up);
      less.hidden = more.hidden = !(number || adjustable);
      less.disabled = number ? n.name === '0' : !down;
      more.disabled = !number && !up;
      less.setAttribute('aria-label', number ? 'Decrease number' : 'Apply one fewer input');
      more.setAttribute('aria-label', number ? 'Increase number' : 'Apply one more input');
      if ([build, add, inputs, blueprint, del, less, more].every(b => b.hidden)) { host.hidden = true; return; }

      const id = CSS.escape(sel.id);
      const selector = sel.kind === 'wire' ? `[data-wire="${id}"]` : from
        ? `[data-outlet="${CSS.escape(`${sel.id}|${portKey(from.port)}`)}"]` : `[data-node="${id}"]`;
      const anchor = svg.querySelector(selector)?.getBoundingClientRect();
      const board = svg.getBoundingClientRect();
      const bounds = { left: Math.max(0, board.left), top: Math.max(0, board.top),
        right: Math.min(document.documentElement.clientWidth, board.right),
        bottom: Math.min(document.documentElement.clientHeight, board.bottom) };
      if (!anchor || !overlaps(bounds, anchor)) { host.hidden = true; return; }
      // A zone's actions can land on its surroundings, including the hall
      // inputs, the goal and nearby case-arm ports.
      const ports = Array.from(svg.querySelectorAll('[data-socket], [data-outlet], [data-addport]'), p => p.getBoundingClientRect())
        .filter(p => overlaps(bounds, p));
      host.hidden = false;
      const { width, height } = host.getBoundingClientRect();
      const spot = held && box(held.left, held.top, width, height);
      if (spot && !(contains(bounds, spot) && clearOf(spot, ports))) { host.hidden = true; return; }
      const inset = { left: bounds.left + gap, top: bounds.top + gap, right: bounds.right - gap, bottom: bounds.bottom - gap };
      const pos = spot ? { x: spot.left, y: spot.top }
        : barPosition(inset, anchor, ports, width, height) ?? barPosition(bounds, anchor, ports, width, height);
      if (!pos) { host.hidden = true; return; }
      host.style.left = `${pos.x - board.left}px`;
      host.style.top = `${pos.y - board.top}px`;
    },
  };
  return actions;
}
