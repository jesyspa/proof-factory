// The game: the job being played, its machine, and everything computed from
// it. No DOM here; the interaction code calls these and redraws.
import { CONTAINER_KINDS } from '../../campaign/container-implementations.mjs';
import type { ContainerKind } from '../../campaign/container-implementations.mjs';
import type { Chapter, Starter } from '../../campaign/schema.mjs';
import { numeral } from '../../core/notation.mjs';
import { addBlock, addPort, addWire, canBlueprint, isLocked, moveNode, removeNode, removePort, removeWire, renamePort, syncArms, toggleBlueprint, toggleCap } from '../edit.ts';
import type { Template } from '../edit.ts';
import { isGapError } from '../elaborate.ts';
import type { End, Machine, NodeId, Outlet, PortId, Socket, Wire } from '../graph.ts';
import { endKey, outletScope, portKey, rootOf, samePort, zonesBetween } from '../graph.ts';
import { GRID, makeBoard } from './board.ts';
import type { DeckMode } from './decks.ts';
import type { Board, Presentation, Pt } from './board.ts';
import { chainBelow, repairDocks, setDocked } from './docking.ts';
import { Shift } from '../level.ts';
import type { WorkspaceResult } from '../workspace.ts';
import { apart, buildScene, G } from './layout.ts';
import type { Scene } from './layout.ts';
import { dropClearance } from './clearance.ts';
import { History } from './history.ts';
import { SaveStore } from './persistence.ts';
import type { JobId, Storage } from './persistence.ts';

export type { Storage } from './persistence.ts';

// The block a campaign's starting-block kind names.
// A starting map or bind zone takes the family the job's reference solution
// uses at that place: the k-th starting zone of a kind gets the k-th
// implementation of that kind in the reference.
function startTemplate(shift: Shift, i: number, b: Starter, used: Map<ContainerKind, string[]>): Template {
  switch (b.kind) {
    case 'const': return { kind: 'const', name: b.name };
    case 'built': return { kind: 'build' };
    case 'match': case 'self': return { kind: b.kind };
    case 'lambda': return { kind: 'lambda', blueprint: b.blueprint };
    case 'map': case 'bind': {
      const impls = shift.zones[i][b.kind] ?? [];
      const name = used.get(b.kind)?.shift();
      const impl = impls.find((x) => x.name === name) ?? impls[0];
      return { kind: b.kind, impl };
    }
  }
}

function zonesInReference(shift: Shift, i: number): Map<ContainerKind, string[]> {
  const used = new Map<ContainerKind, string[]>();
  const zones = shift.zones[i];
  const kinds = CONTAINER_KINDS.filter((kind) => zones[kind]?.length);
  if (!kinds.length) return used;
  for (const n of shift.machine(i, { solution: true }).nodes) {
    if (n.kind !== 'const') continue;
    for (const kind of kinds) if (zones[kind]?.some((x) => x.name === n.name)) used.set(kind, [...(used.get(kind) ?? []), n.name]);
  }
  return used;
}

export class Game {
  shifts: Shift[];
  c = 0;
  i = 0;
  private board!: Board;
  result!: WorkspaceResult;
  scene!: Scene;
  solved = false;
  history!: History<Board>;
  message = '';
  private store: SaveStore;
  readonly hasSavedJob: boolean;
  deckMode: DeckMode = 'side';
  private openingInputs?: { key: string; ports: ReadonlySet<PortId>; statement: ReadonlySet<string> };

  constructor(shifts: Shift[], storage: Storage | null = null, id = 'main') {
    this.shifts = shifts;
    this.store = new SaveStore(storage, id);
    const [topic, level] = this.store.current ?? [];
    const c = shifts.findIndex(s => s.chapter.id === topic);
    const i = level === undefined ? -1 : shifts[c]?.index.get(level) ?? -1;
    this.hasSavedJob = i >= 0;
    this.open(c, i, false, this.hasSavedJob);
  }

  get machine() { return this.board.machine; }
  get presentation() { return this.geometry(this.board); }
  private geometry(board: Board): Presentation {
    if (this.deckMode === 'terraces') return board.presentation;
    const side = (board.side ??= { boxes: {}, slots: {}, pins: structuredClone(board.presentation.pins) });
    return { ...side, docks: board.presentation.docks };
  }

  setDeckMode(mode: DeckMode) {
    if (mode === this.deckMode) return;
    this.deckMode = mode;
    this.recompute();
  }
  get shift() { return this.shifts[this.c]; }
  get job() { return this.shift.level(this.i); }
  get requiredInputs(): ReadonlySet<PortId> { return this.jobInputs.ports; }
  private get jobInputs() {
    const key = this.jobKey();
    if (this.openingInputs?.key !== key) {
      const reference = this.shift.machine(this.i, { solution: true, locked: true });
      const root = rootOf(reference)?.id;
      const ports = new Set(reference.wires.flatMap(({ from, locked }) =>
        !locked && from.node === root && from.port.kind === 'port' ? [from.port.port] : []));
      const statement = new Set(reference.wires.filter(w => w.locked).map(w => `${endKey(w.from)}>${endKey(w.to)}`));
      this.openingInputs = { key, ports, statement };
    }
    return this.openingInputs;
  }
  jobKey = (c = this.c, i = this.i) => `${c}:${i}`;
  private get jobId(): JobId { return [this.shift.chapter.id, this.job.id]; }
  isSolved = (c: number, i: number) => {
    const shift = this.shifts[c], level = shift?.level(i);
    return !!level && this.store.won([shift.chapter.id, level.id]);
  };

  start(): Machine {
    const m = this.shift.machine(this.i);
    const root = rootOf(m)!;
    const blocks = this.job.startingBlocks ?? [];
    const used = blocks.some(({ kind }) => kind === 'map' || kind === 'bind') ? zonesInReference(this.shift, this.i) : new Map<ContainerKind, string[]>();
    for (const b of blocks) {
      const [id] = addBlock(m, startTemplate(this.shift, this.i, b, used), root.id);
      if (b.kind !== 'lambda') continue;
      const zone = m.nodes.find(n => n.id === id);
      if (zone?.kind !== 'lambda') continue;
      const port = zone.ports[0];
      if (b.delivers) addWire(m, { node: id, port: { kind: 'out' } }, { node: root.id, port: { kind: 'result' } });
      const input = root.ports.find(p => p.name === b.inputType);
      if (input) addWire(m, { node: root.id, port: { kind: 'port', port: input.id } }, { node: id, port: { kind: 'type', port: port.id } });
    }
    return m;
  }

  open(c: number, i: number, fresh = false, visit = true) {
    if (!this.shifts[c]?.level(i)) { c = 0; i = 0; }
    this.c = c; this.i = i;
    this.message = '';
    const saved = fresh ? undefined : this.store.loadBoard(this.jobId);
    const restored = saved !== undefined && this.restore(saved);
    if (!restored) {
      this.board = makeBoard(this.start());
      this.recompute();
    }
    this.history = new History(this.board);
    // Opening a fallback floor must not replace an unreadable saved board.
    if (restored || fresh) this.store.saveBoard(this.jobId, this.board);
    if (visit) this.store.visit(this.jobId);
  }

  private restore(saved: Board): boolean {
    this.board = saved;
    try {
      this.recompute();
      return true;
    } catch { return false; }
  }

  loadReference() { this.load(this.shift.machine(this.i, { solution: true })); }

  load(machine: Machine) {
    this.board = makeBoard(machine);
    this.recompute();
    this.history = new History(this.board);
  }

  recompute(recordWin = true) {
    for (let round = 0; ; round++) {
      this.result = this.shift.check(this.i, this.machine);
      const { analysis, problems } = this.result.machines.at(-1)!;
      if (round < 4 && syncArms(this.result.core, this.machine, analysis)) continue;
      const { pins, docks, boxes, slots } = this.presentation;
      const ids = new Set(this.machine.nodes.map(n => n.id));
      for (const table of [pins, boxes, slots] as Record<string, unknown>[]) for (const id of Object.keys(table)) if (!ids.has(id)) delete table[id];
      repairDocks(this.machine, docks);
      const { ports, statement } = this.jobInputs;
      const layout = () => buildScene(this.machine, analysis, this.result.core, problems, this.presentation, this.deckMode, ports, statement);
      this.scene = layout();
      // Connecting another consumer can change a producer's deck. The wire
      // stays, but it can no longer be a physical joint.
      let changed = false;
      for (const w of this.machine.wires) if (docks[w.id] === true && !this.sameDeck(w)) { delete docks[w.id]; changed = true; }
      if (changed) this.scene = layout();
      break;
    }
    this.solved = this.shift.solved(this.i, this.result);
    if (recordWin && this.solved) this.store.win(this.jobId);
  }

  save() {
    this.store.saveBoard(this.jobId, this.board);
    this.store.visit(this.jobId);
  }

  // Runs an edit on a copy. A refusal leaves everything as it was.
  edit(fn: (m: Machine, p: Presentation) => string | undefined | void, clearAfterLayout?: () => boolean): string | undefined {
    const copy = structuredClone(this.board);
    const refused = fn(copy.machine, this.geometry(copy));
    this.message = typeof refused === 'string' ? refused : '';
    if (typeof refused === 'string') return refused;
    const previous = this.board;
    this.board = copy;
    this.recompute(!clearAfterLayout);
    if (clearAfterLayout) {
      if (!clearAfterLayout()) {
        this.board = previous;
        this.recompute();
        return this.message = 'No clear space here';
      }
      if (this.solved) this.store.win(this.jobId);
    }
    this.history.push(this.board);
    this.save();
    return undefined;
  }

  private sameDeck(w: Wire) {
    const source = this.scene.byId.get(w.from.node)?.out;
    const inlet = this.scene.byId.get(w.to.node)?.rows.find(r => r.key === portKey(w.to.port));
    return source && inlet && source.deck === inlet.deck;
  }

  // A position relative to the zone, on the grid.
  private at(zone: NodeId, at: Pt, snap = true, field = false): Pt {
    const parent = (field && this.scene.fields.find((f) => f.owner === zone)?.origin) || this.scene.byId.get(zone)!;
    const f = snap ? (v: number) => Math.round(v / GRID) * GRID : Math.round;
    return { x: f(at.x - parent.x), y: f(at.y - parent.y) };
  }

  private connect(m: Machine, p: Presentation, from: End<Outlet>, to: End<Socket>) {
    // A replacement wire can reuse the old ID without inheriting its seam.
    const old = m.wires.find(w => endKey(w.to) === endKey(to));
    if (old) delete p.docks[old.id];
    return addWire(m, from, to);
  }

  // Layout finds a free casing-sized spot. With the new part's actual
  // ports available, leave space for the hoods and faces as well.
  private clearPlacement(id: NodeId) {
    const v = this.scene.byId.get(id)!;
    if (!('zone' in v.node)) return true;
    const zone = v.node.zone, floor = this.scene.byId.get(zone)?.interior;
    const clear = dropClearance(this.scene, [id], zone);
    if (clear({ x: 0, y: 0 })) return true;
    if (!floor) return false;
    const box = this.presentation.boxes[id];
    // Keep an obstructed drop near the pointer, or leave it unplaced.
    for (let radius = 1; radius <= 12; radius++) {
      for (let y = -radius; y <= radius; y++) for (let x = -radius; x <= radius; x++) {
        if (Math.max(Math.abs(x), Math.abs(y)) !== radius) continue;
        const dx = x * GRID, dy = y * GRID, px = v.x + dx, py = v.y + dy;
        if (px < floor.x || py < floor.y || px + v.w > floor.x + floor.w || py + v.h > floor.y + floor.h) continue;
        if (!clear({ x: dx, y: dy })) continue;
        box.x += dx; box.y += dy;
        this.recompute(false);
        // A side shelf can change position when its casing moves.
        return dropClearance(this.scene, [id], zone)({ x: 0, y: 0 });
      }
    }
    return false;
  }

  place = (t: Template, zone: NodeId, at?: Pt) => {
    let id: NodeId;
    return this.edit((m, p) => {
      [id] = addBlock(m, t, zone);
      if (at) p.boxes[id] = { ...this.at(zone, at), w: 0, h: 0 };
    }, at ? () => this.clearPlacement(id) : undefined);
  };

  private canDrop(chain: NodeId[], zone: NodeId, delta: Pt, joint?: Wire) {
    const moving = new Set(chain);
    const oldMate = this.machine.wires.find(w => this.presentation.docks[w.id] && w.to.node === chain[0])?.from.node;
    for (const id of chain) {
      const v = this.scene.byId.get(id)!;
      const footprint = id === chain[0] && joint?.to.node !== id ? v.undockedPlacement ?? v.placement : v.placement;
      const b = footprint ?? v;
      const target = { x: b.x + delta.x, y: b.y + delta.y, w: b.w, h: b.h };
      for (const other of this.scene.nodes) {
        if (moving.has(other.id) || !('zone' in other.node) || other.node.zone !== zone) continue;
        if (!!this.presentation.boxes[id]?.field !== !!this.presentation.boxes[other.id]?.field) continue;
        if ((joint?.from.node === id && joint.to.node === other.id) || (joint?.to.node === id && joint.from.node === other.id)) continue;
        const clearance = other.id === oldMate ? other.undockedPlacement ?? other.placement : other.placement;
        if ((footprint || clearance) && !apart(target, clearance ?? other)) return false;
      }
    }
    return true;
  }

  // Moves a block and the blocks docked below it. `delta` is in world units;
  // the caller snaps it to the grid unless the block snaps to a joint.
  drop(id: NodeId, zone: NodeId, delta: Pt, joint?: Wire) {
    const chain = chainBelow(this.machine, this.presentation.docks, id);
    return this.edit((m, p) => {
      if (!this.canDrop(chain, zone, delta, joint)) return 'Leave room for the side ports';
      for (const w of m.wires) if (p.docks[w.id] === true && w.to.node === id) delete p.docks[w.id];
      for (const k of chain) {
        const refusal = moveNode(m, k, zone);
        if (refusal) return refusal;
        const v = this.scene.byId.get(k)!;
        const inField = !!p.boxes[k].field;
        p.boxes[k] = { ...p.boxes[k], ...this.at(zone, { x: v.x + delta.x, y: v.y + delta.y }, false, inField) };
      }
      if (!joint) return;
      const existing = m.wires.find(w => w.from.node === joint.from.node && w.from.port.kind === 'out' && w.to.node === joint.to.node && samePort(w.to.port, joint.to.port));
      const wire = existing ?? this.connect(m, p, joint.from, joint.to);
      if (typeof wire === 'string') return wire;
      return setDocked(m, p.docks, wire.id, true);
    }, () => {
      // Moving or undocking can expose a different side shelf than the
      // one in the drag preview. Check its actual footprint before saving.
      const field = this.presentation.boxes[id]?.field ? this.scene.fields.find(f => f.owner === zone) : undefined;
      return dropClearance(this.scene, chain, zone, field)({ x: 0, y: 0 });
    });
  }

  // The size the player dragged a node to, not under what its sockets need.
  resize = (id: NodeId, w: number, h: number) => this.edit((_, p) => {
    const v = this.scene.byId.get(id), b = p.boxes[id];
    if (!v || !b) return;
    b.w = Math.max(v.min.w, Math.round(w));
    b.h = Math.max(v.min.h, Math.round(h));
  });
  wire = (from: End<Outlet>, to: End<Socket>, replacing?: string) => this.edit((m, p) => {
    if (replacing) {
      const refused = removeWire(m, replacing);
      if (refused) return refused;
      delete p.docks[replacing];
    }
    const w = this.connect(m, p, from, to);
    return typeof w === 'string' ? w : undefined;
  });
  move = (id: NodeId, zone: NodeId) => this.edit((m) => moveNode(m, id, zone));
  remove = (sel: { kind: 'node' | 'wire'; id: string }) => this.edit((m) => (sel.kind === 'node' ? removeNode(m, sel.id) : removeWire(m, sel.id)));
  get analysis() { return this.result.machines.at(-1)!.analysis; }

  canBlueprint(id: NodeId) {
    const n = this.machine.nodes.find((x) => x.id === id);
    return !!this.job.allows.blueprint && !!n && !isLocked(n) && canBlueprint(n);
  }
  blueprint = (node: NodeId) => this.edit((m) => this.canBlueprint(node) ? toggleBlueprint(m, node, this.analysis) : 'Blueprint is not available');
  cap = (node: NodeId, socket: Socket) => this.edit((m) => this.canBlueprint(node) ? toggleCap(m, node, socket) : 'Blueprint is not available');

  canAddPort(id: NodeId) {
    const n = this.machine.nodes.find((x) => x.id === id);
    return !!n && !isLocked(n) && (n.kind === 'lambda' || n.kind === 'pi') && !!this.job.allows[n.kind];
  }
  addPort = (zone: NodeId) => this.edit((m) => {
    if (!this.canAddPort(zone)) return 'This zone cannot take another input';
    const p = addPort(m, zone);
    return typeof p === 'string' ? p : undefined;
  });

  canApplyFunction(from: End<Outlet>) {
    const type = this.analysis.outlets.get(from.node)?.find((o) => samePort(o.outlet, from.port))?.type;
    return !!this.job.allows.build && !!type && this.analysis.metas.whnf(type).tag === 'pi';
  }
  applyFunction(from: End<Outlet>, zone: NodeId, at: Pt): NodeId | undefined {
    let id: NodeId | undefined;
    const refusal = this.edit((m, p) => {
      if (!this.canApplyFunction(from)) return 'This outlet does not offer a function';
      const nodes = new Map(m.nodes.map((n) => [n.id, n]));
      const target = nodes.get(zone);
      if (target?.kind !== 'machine' && isLocked(target)) return 'The statement is fixed';
      if (!zonesBetween(nodes, zone, outletScope(nodes, nodes.get(from.node)!, from.port))) return 'The source is not visible here';
      [id] = addBlock(m, { kind: 'build' }, zone);
      p.boxes[id] = { ...this.at(zone, at), w: 0, h: 0 };
      const w = addWire(m, from, { node: id, port: { kind: 'fn' } });
      if (typeof w === 'string') return w;
    }, () => !!id && this.clearPlacement(id));
    return refusal ? undefined : id;
  }

  buildStep(id: NodeId, delta: -1 | 1) {
    const n = this.machine.nodes.find((x) => x.id === id);
    const app = this.analysis.applications.get(id);
    if (!this.job.allows.build || n?.kind !== 'build' || isLocked(n) || !app) return false;
    if (delta > 0) return app.more;
    const last = { kind: 'arg', index: app.count - 1 } as const;
    return app.count > 1 && !n.blueprint?.abstract.some((a) => samePort(a.socket, last)) &&
      !this.machine.wires.some((w) => w.to.node === id && samePort(w.to.port, last));
  }
  stepBuild = (id: NodeId, delta: -1 | 1) => this.edit((m) => {
    const n = m.nodes.find((x) => x.id === id);
    if (n?.kind !== 'build' || !this.buildStep(id, delta)) return 'The applied inputs cannot change';
    n.applyCount = this.analysis.applications.get(id)!.count + delta;
  });

  stepNumber = (id: NodeId, delta: -1 | 1) => this.edit((m) => {
    const n = m.nodes.find((x) => x.id === id);
    if (!this.job.allows.numerals || n?.kind !== 'const' || isLocked(n) || !numeral(n.name) || (delta < 0 && n.name === '0')) return 'This number cannot change';
    n.name = String(BigInt(n.name) + BigInt(delta));
  });
  removePort = (zone: NodeId, port: PortId) => this.edit((m) => removePort(m, zone, port));
  rename = (zone: NodeId, port: PortId, name: string) => this.edit((m) => renamePort(m, zone, port, name));
  dock = (id: string) => this.edit((m, p) => {
    const w = m.wires.find(w => w.id === id);
    const on = p.docks[id] !== true;
    if (w && on && !this.sameDeck(w)) return 'These plugs are on different decks';
    const refused = setDocked(m, p.docks, id, on);
    if (refused || !on || !w) return refused;
    // Joining a seam brings the lower block, and what hangs from it, under the upper one.
    const up = this.scene.byId.get(w.from.node), down = this.scene.byId.get(w.to.node);
    const row = down?.rows.find(r => r.key === portKey(w.to.port));
    if (!up?.out || !row) return;
    const dx = up.out.at.x - row.at.x + (row.enter === 'right' ? G.DOCK : 0);
    const dy = up.out.at.y - row.at.y + (row.enter === 'down' ? G.DOCK : 0);
    for (const k of chainBelow(m, p.docks, w.to.node)) { const b = p.boxes[k]; if (b) { b.x = Math.round(b.x + dx); b.y = Math.round(b.y + dy); } }
  });
  restart = () => { this.open(this.c, this.i, true); };

  undo(): boolean {
    const board = this.history.undo();
    if (!board) return false;
    this.board = board; this.recompute(); this.save();
    return true;
  }
  redo(): boolean {
    const board = this.history.redo();
    if (!board) return false;
    this.board = board; this.recompute(); this.save();
    return true;
  }

  // The Lean for the machine, or why there is none.
  lean(): { text: string; ok: boolean } {
    const { verdict, problems: errors } = this.result.machines.at(-1)!;
    if (verdict.lean) return { text: this.result.lean, ok: true };
    if (this.result.draftLean) return { text: this.result.draftLean, ok: false };
    const faults = [...new Set(errors.filter(e => !isGapError(e)).map(e => e.message))];
    const notes = faults.length ? ['-- This machine has errors:', ...faults.flatMap(text => text.split('\n').map(line => `-- ${line}`))] : ['-- Machine unfinished'];
    if (this.result.rejectedLean) notes.push('', this.result.rejectedLean);
    return { text: notes.join('\n'), ok: false };
  }
}

export const loadShifts = (chapters: Chapter[]) => chapters.map((c) => new Shift(c));
