import { numeral } from '../../../core/notation.mjs';
import { isLocked, nodeDeleteRefusal, portDeleteRefusal } from '../../edit.ts';
import { isZone, portKey } from '../../graph.ts';
import type { End, Outlet } from '../../graph.ts';
import type { Ctx } from '../view.ts';
import type { PlaytestCount } from './playtest.ts';
import { plugBounds, plugSelector, socketSelector } from './wire.ts';

type Rect = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;
const gap = 6;
const overlaps = (a: Rect, b: Rect) => a.right > b.left && a.left < b.right && a.top < b.bottom && a.bottom > b.top;

// Try the edges of the selected shape first. When a large zone fills the
// board, also allow the bar inside it, but never over a port.
export function barPosition(board: Rect, anchor: Rect, ports: Rect[], w: number, h: number) {
  const minX = board.left + gap, maxX = board.right - w - gap;
  const minY = board.top + gap, maxY = board.bottom - h - gap;
  if (maxX < minX || maxY < minY || !overlaps(board, anchor)) return;
  const clampX = (x: number) => Math.max(minX, Math.min(maxX, x));
  const clampY = (y: number) => Math.max(minY, Math.min(maxY, y));
  const valid = (x: number, y: number) => {
    const r = { left: x, right: x + w, top: y, bottom: y + h };
    return !ports.some((p) => overlaps(r, p));
  };
  const midY = (anchor.top + anchor.bottom - h) / 2;
  const beside = [[anchor.right + gap, midY], [anchor.left - w - gap, midY],
    [anchor.left, anchor.top - h - gap], [anchor.left, anchor.bottom + gap]];
  for (const [px, py] of beside) {
    const x = clampX(px), y = clampY(py);
    if (!overlaps({ left: x, right: x + w, top: y, bottom: y + h }, anchor) && valid(x, y)) return { x, y };
  }
  const ys = [anchor.top + gap, anchor.top - h - gap, anchor.bottom + gap, minY, maxY, ...ports.flatMap(p => [p.top - h, p.bottom])];
  const byLeft = ports.slice().sort((a, b) => a.left - b.left);
  for (const y of new Set(ys.map(clampY))) {
    if (valid(clampX(anchor.left), y)) return { x: clampX(anchor.left), y };
    // Slide across this strip, skipping the ports that obstruct it.
    let x = minX;
    for (const p of byLeft) {
      if (p.top >= y + h || p.bottom <= y || p.right <= x) continue;
      if (p.left >= x + w) break;
      x = p.right;
    }
    if (x <= maxX) return { x, y };
  }
}

export function setupSelection(ctx: Ctx, host: HTMLElement, count: (key: PlaytestCount) => void) {
  const { svg, view, game } = ctx;
  const button = (id: string) => host.querySelector<HTMLButtonElement>(`#${id}`)!;
  const build = button('build'), add = button('add-dock'), blueprint = button('blueprint');
  const del = button('delete'), less = button('step-less'), more = button('step-more');
  const raise = button('raise'), lower = button('lower');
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
  const blueprintNode = () => {
    const sel = view.selected;
    if (sel?.kind !== 'socket') return selectedNode();
    const n = findNode(sel.id);
    if (n?.kind !== 'lambda' || n.blueprint || sel.socket.kind !== 'gap') return;
    if (game.scene.byId.get(sel.id)?.rows.some(r => r.key === portKey(sel.socket) && r.missing)) return n;
  };
  const canDelete = () => {
    const sel = view.selected;
    if (!sel || sel.kind === 'socket') return false;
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
    const n = blueprintNode();
    if (!n || !game.canBlueprint(n.id)) return false;
    cancelWire(); game.blueprint(n.id); ctx.refresh(); return true;
  }
  function remove() {
    const sel = view.selected;
    if (!sel || sel.kind === 'socket' || !canDelete()) return false;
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
  const canShift = () => { const n = selectedNode(); return !!n && game.canShiftDeck(n.id); };
  function shift(delta: -1 | 1) {
    const n = selectedNode();
    if (!n || !canShift()) return false;
    disarm();
    game.shiftDeck(n.id, delta);
    ctx.refresh(); return true;
  }
  raise.onclick = () => shift(1); lower.onclick = () => shift(-1);
  build.onclick = apply; add.onclick = addInput; blueprint.onclick = toggle; del.onclick = remove;
  less.onclick = () => step(-1); more.onclick = () => step(1);

  return {
    renameInput,
    key(k: string) {
      if (view.placing) return false;
      if (k === 'i') return addInput();
      if (k === 'b') return toggle();
      if (k === 'pageup') return shift(1);
      if (k === 'pagedown') return shift(-1);
      if (k === 'delete' || k === 'backspace') return remove();
      const from = k === 'f2' && selectedOutlet();
      return !!from && renameInput(from);
    },
    draw() {
      const sel = view.selected;
      const focused = host.contains(document.activeElement) ? document.activeElement as HTMLButtonElement : null;
      const hide = () => { host.hidden = true; if (focused) svg.focus({ preventScroll: true }); };
      const socket = sel?.kind === 'socket' ? svg.querySelector(socketSelector(sel.id, sel.socket)) : null;
      socket?.classList.add('socket-selected');
      if (!sel || view.placing || view.moving || view.preview?.dragging) return hide();
      const n = selectedNode(), from = selectedOutlet(), bp = blueprintNode();
      build.hidden = !from || !game.canApplyFunction(from);
      add.hidden = !n || !game.canAddPort(n.id);
      blueprint.hidden = !bp || !game.canBlueprint(bp.id);
      const blue = !!(n && 'blueprint' in n && n.blueprint);
      blueprint.setAttribute('aria-pressed', String(blue));
      raise.hidden = lower.hidden = !canShift();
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
      if ([build, add, blueprint, del, less, more, raise, lower].every(b => b.hidden)) return hide();

      const id = CSS.escape(sel.id);
      const selector = sel.kind === 'wire' ? `[data-wire="${id}"]` : from
        ? `[data-outlet="${CSS.escape(`${sel.id}|${portKey(from.port)}`)}"]` : `[data-node="${id}"]`;
      const anchor = sel.kind === 'socket' ? socket && plugBounds(socket)
        : svg.querySelector(selector)?.getBoundingClientRect();
      if (!anchor) return hide();
      const board = svg.getBoundingClientRect();
      if (!overlaps(board, anchor)) return hide();
      // A neighbouring outlet can be the other end of the wire. Leave room
      // around every plug's hit area, not just those on the selected block.
      const ports = Array.from(svg.querySelectorAll(`${plugSelector}, [data-addport]`), (p) => {
        const r = plugBounds(p);
        return { left: r.left - gap, right: r.right + gap, top: r.top - gap, bottom: r.bottom + gap };
      }).filter(p => overlaps(board, p));
      host.hidden = false;
      const pos = barPosition(board, anchor, ports, host.offsetWidth, host.offsetHeight);
      if (!pos) return hide();
      host.style.left = `${pos.x - board.left}px`;
      host.style.top = `${pos.y - board.top}px`;
      if (focused?.hidden || focused?.disabled) svg.focus({ preventScroll: true });
    },
  };
}
