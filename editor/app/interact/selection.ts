import { isLocked, nodeDeleteRefusal, portDeleteRefusal } from '../../edit.ts';
import { isAbstracted, isZone, portKey } from '../../graph.ts';
import type { End, Outlet } from '../../graph.ts';
import type { Ctx, Selection } from '../view.ts';

// What the blueprint button does, said on the button.
// Names what the action does to the node: only a λ is a zone once it is no blueprint.
export const blueprintLabel = (n: { kind: string; blueprint?: unknown }) =>
  !n.blueprint ? 'Make blueprint' : n.kind === 'lambda' ? 'Turn back into a zone' : 'Turn back into a block';
const blueprintTitle = (blue: boolean) => blue ? 'Runs it where it stands, so it is no longer a blueprint' : 'Turns it into a blueprint for Build';

export interface Action { id: 'edit' | 'apply' | 'less' | 'more' | 'add' | 'blueprint' | 'raise' | 'lower' | 'delete'; label: string; key: string; press: string; title?: string; keyOnly?: true }
import { sortWords } from '../../elaborate.ts';
import type { PlaytestCount } from './playtest.ts';
import { socketSelector } from './wire.ts';

export function setupSelection(ctx: Ctx, host: HTMLElement, count: (key: PlaytestCount) => void) {
  const { svg, view, game } = ctx;
  const button = (id: string) => host.querySelector<HTMLButtonElement>(`#${id}`)!;
  const build = button('build'), blueprint = button('blueprint');
  const del = button('delete'), less = button('step-less'), more = button('step-more');
  const raise = button('raise'), lower = button('lower');
  const editInput = button('edit-input');
  const title = host.querySelector<HTMLElement>('#selection-title')!;
  const typeLine = host.querySelector<HTMLElement>('#selection-type')!;
  const rename = document.querySelector<HTMLDialogElement>('#rename')!;
  const modeField = rename.querySelector<HTMLElement>('#argument-mode-field')!;
  const mode = rename.querySelector<HTMLSelectElement>('#argument-mode')!;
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
    const bound = isAbstracted(n, { kind: 'gap', port });
    modeField.hidden = n.kind !== 'lambda' || !n.blueprint || !game.canBlueprint(n.id) ||
      (bound && n.blueprint.abstract.length === 1);
    mode.value = bound ? 'bound' : 'supplied';
    name.setCustomValidity('');
    rename.showModal();
    name.select();
    return true;
  }
  rename.querySelector<HTMLButtonElement>('button[type=button]')!.onclick = () => rename.close();
  name.oninput = mode.onchange = () => name.setCustomValidity('');
  rename.querySelector('form')!.onsubmit = (e) => {
    e.preventDefault();
    if (!renameTarget) return;
    const value = name.value.trim();
    const { node, port } = renameTarget;
    const n = findNode(node);
    const bound = modeField.hidden ? undefined : mode.value === 'bound';
    if (n && isZone(n) && n.ports.find(p => p.id === port)?.name === value &&
      (bound === undefined || bound === isAbstracted(n, { kind: 'gap', port }))) { rename.close(); return; }
    const refused = value ? game.editParameter(node, port, value, bound) : 'A name is needed.';
    // The dialog says it, so the board does not.
    if (refused) { game.message = ''; name.setCustomValidity(refused); name.reportValidity(); return; }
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
    if (game.scene.byId.get(sel.id)?.plugs.some(r => r.socket && r.key === portKey(sel.socket) && r.missing)) return n;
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
    if (!from || !game.canApplyFunction(from)) return false;
    cancelWire();
    view.placing = { kind: 'build-from', from };
    ctx.draw();
    svg.focus({ preventScroll: true });
    return true;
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
  // The −/+ of a number or a Build, and which of the two can act.
  function steps() {
    const n = selectedNode();
    if (!n || isLocked(n)) return;
    if (n.kind === 'const') { const c = game.numberSteps(n.id); return c && { number: true, ...c }; }
    if (n.kind !== 'build' || !game.job.allows.build) return;
    const less = !!game.buildStep(n.id, -1), more = !!game.buildStep(n.id, 1);
    return more || (game.analysis.applications.get(n.id)?.count ?? 0) > 1 ? { number: false, less, more } : undefined;
  }
  const stepLabels = (number: boolean) => number ? ['Decrease number', 'Increase number'] : ['Use one fewer input', 'Use one more input'];
  function step(delta: -1 | 1) {
    const n = selectedNode(), s = steps();
    if (!n || !s || !(delta < 0 ? s.less : s.more)) return false;
    cancelWire();
    if (n.kind === 'build') game.stepBuild(n.id, delta);
    else game.stepNumber(n.id, delta);
    ctx.refresh(); return true;
  }
  const canShift = () => { const n = selectedNode(); return !!n && game.canShiftLayer(n.id); };
  function shift(delta: -1 | 1) {
    const n = selectedNode();
    if (!n || !canShift()) return false;
    disarm();
    game.shiftLayer(n.id, delta);
    ctx.refresh(); return true;
  }
  raise.onclick = () => shift(1); lower.onclick = () => shift(-1);
  editInput.onclick = () => { const from = selectedOutlet(); if (from) renameInput(from); };
  build.onclick = apply; blueprint.onclick = toggle; del.onclick = remove;
  less.onclick = () => step(-1); more.onclick = () => step(1);

  // The actions that apply to `sel`, each with the key that runs it.
  function actionsFor(sel: Selection): Action[] {
    const saved = view.selected;
    view.selected = sel;
    try {
      const list: Action[] = [];
      if (selectedOutlet() && game.canApplyFunction(selectedOutlet()!)) list.push({ id: 'apply', label: 'Use function', key: 'A', press: 'a' });
      // A block's output offers what the block does, too.
      if (sel.kind === 'node' && sel.outlet?.kind === 'out') return [...list, ...actionsFor({ kind: 'node', id: sel.id })];
      const n = selectedNode(), from = selectedOutlet(), bp = blueprintNode();
      const owner = from && findNode(from.node);
      if (from && owner && isZone(owner) && owner.kind !== 'arm' && !isLocked(owner) && from.port.kind === 'port') list.push({ id: 'edit', label: 'Edit input', key: 'F2', press: 'f2' });
      // The zone's own + is the button for this; the list only gives it its key.
      if (n && game.canAddPort(n.id)) list.push({ id: 'add', label: 'Add input', key: 'I', press: 'i', keyOnly: true });
      if (bp && game.canBlueprint(bp.id)) list.push({ id: 'blueprint', label: blueprintLabel(bp), title: blueprintTitle('blueprint' in bp && !!bp.blueprint), key: 'B', press: 'b' });
      const s = steps();
      if (s) {
        const [fewer, more] = stepLabels(s.number);
        if (s.less) list.push({ id: 'less', label: fewer, key: '[', press: '[' });
        if (s.more) list.push({ id: 'more', label: more, key: ']', press: ']' });
      }
      if (canShift() && game.hasLayerWork) list.push({ id: 'raise', label: 'Raise', key: 'PgUp', press: 'pageup' }, { id: 'lower', label: 'Lower', key: 'PgDn', press: 'pagedown' });
      if (canDelete()) list.push({ id: 'delete', label: 'Delete', key: 'Del', press: 'delete' });
      return list;
    } finally { view.selected = saved; }
  }

  return {
    renameInput, actionsFor,
    // Selects `sel` and runs one of its actions.
    run(sel: Selection, action: Action['id']) {
      view.selected = sel.kind === 'node' && sel.outlet?.kind === 'out' && action !== 'apply' ? { kind: 'node', id: sel.id } : sel;
      cancelWire();
      const done = action === 'edit' ? !!selectedOutlet() && renameInput(selectedOutlet()!) : action === 'apply' ? apply()
        : action === 'less' ? step(-1) : action === 'more' ? step(1) : action === 'add' ? addInput() : action === 'blueprint' ? toggle()
        : action === 'raise' ? shift(1) : action === 'lower' ? shift(-1) : remove();
      if (!done) ctx.draw();
    },
    key(k: string) {
      if (view.placing) return false;
      if (k === 'a') return apply();
      if (k === '[') return step(-1);
      if (k === ']') return step(1);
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
      const owner = from && findNode(from.node);
      editInput.hidden = !owner || !isZone(owner) || owner.kind === 'arm' || isLocked(owner) || from?.port.kind !== 'port';
      build.hidden = !from || !game.canApplyFunction(from);
      host.querySelector<HTMLElement>('#build-note')!.hidden = build.hidden;
      blueprint.hidden = !bp || !game.canBlueprint(bp.id);
      const blue = !!(n && 'blueprint' in n && n.blueprint);
      blueprint.textContent = n ? blueprintLabel(n) : 'Make blueprint';
      blueprint.title = blueprintTitle(blue);
      raise.hidden = lower.hidden = !(canShift() && game.hasLayerWork);
      del.hidden = !canDelete();
      const s = steps();
      less.hidden = more.hidden = !s;
      less.disabled = !s?.less;
      more.disabled = !s?.more;
      const [fewer, further] = stepLabels(!!s?.number);
      less.setAttribute('aria-label', fewer);
      more.setAttribute('aria-label', further);
      const carrier = sel.kind === 'wire' && game.scene.wires.find(w => w.wire.id === sel.id);
      const v = game.scene.byId.get(sel.id);
      // A selected outlet's or socket's type, a wire's cargo, or a part's value.
      const plug = sel.kind === 'socket' ? v?.plugs.find(r => r.socket && r.key === portKey(sel.socket))
        : from ? v?.plugs.find(r => r.outlet && r.key === portKey(from.port)) : undefined;
      const known = (t: string | undefined) => t && t !== '?' ? t : undefined;
      const type = known(carrier ? carrier.info.type : plug ? plug.type
        : sel.kind === 'node' ? v?.outlets.find(o => o.outlet?.kind === 'out')?.type ?? v?.result?.type : undefined);
      typeLine.hidden = !type;
      const prop = v?.node.kind === 'sort' && v.node.level === 0;
      typeLine.textContent = !type ? '' : prop ? 'Prop is the type of propositions' : sortWords(type) ? `This is ${sortWords(type)}` : `Type: ${type}`;
      if (!carrier && !type && [editInput, build, blueprint, del, less, more, raise, lower].every(b => b.hidden)) return hide();

      const row = from && v?.plugs.find(r => r.outlet && r.key === portKey(from.port));
      if (carrier) {
        const { from, to } = carrier.wire, source = game.scene.byId.get(from.node)!, sink = game.scene.byId.get(to.node)!;
        const start = from.port.kind === 'port' ? source.plugs.find(r => r.outlet && r.key === portKey(from.port))?.label ?? source.title : source.title;
        const end = sink.plugs.find(r => r.socket && r.key === portKey(to.port))?.label || portKey(to.port);
        title.textContent = `${start} → ${sink.kind === 'machine' ? 'Output' : sink.title} · ${end}`;
      } else title.textContent = row?.label ?? (v?.kind === 'machine' ? 'Your board' : v?.blueprint && v.kind !== 'lambda' ? `${v.title} blueprint` : v?.title ?? 'Selection');
      host.hidden = false;
      if (focused?.hidden || focused?.disabled) svg.focus({ preventScroll: true });
    },
  };
}
