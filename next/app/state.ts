// The game: the job being played, its machine, and everything computed from
// it. No DOM here; the interaction code calls these and redraws.
import { CONTAINER_KINDS } from '../../campaign/container-implementations.mjs';
import type { ContainerKind } from '../../campaign/container-implementations.mjs';
import type { Chapter, Starter } from '../../campaign/schema.mjs';
import { numeral } from '../../core/notation.ts';
import { addBlock, addPort, addWire, canBlueprint, connectionFault, isLocked, moveNode, removeNode, removePort, removeWire, renamePort, syncArms, toggleBlueprint, toggleCap } from '../edit.ts';
import type { Template } from '../edit.ts';
import { isGapError } from '../elaborate.ts';
import type { ElabError } from '../elaborate.ts';
import type { End, Machine, Node, NodeId, Outlet, PortId, Socket, Wire } from '../graph.ts';
import { endKey, isAbstracted, outletScope, rootOf, samePort, zonesBetween } from '../graph.ts';
import { makeBoard } from './board.ts';
import type { Board, Presentation, Pt, Size } from './board.ts';
import { assignLayers, choosesLayer, layerFaults, layerOf, portLayer, shiftLayers, uphillLoops, wireFault } from './layers.ts';
import type { ChosenLayers, Layers } from './layers.ts';
import { Shift } from '../level.ts';
import type { WorkspaceResult } from '../workspace.ts';
import { readParts } from './canvas/parts.ts';
import { context, dividerRange, leastSize, resizeTo, settle, tradeArmWidth } from './canvas/geometry.ts';
import { buildScene } from './canvas/scene.ts';
import type { Scene } from './canvas/scene.ts';
import { applyJobHint } from '../job-hint.ts';
import type { HintEdit } from '../job-hint.ts';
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

const connectionKey = ({ from, to }: Wire) => JSON.stringify([endKey(from), endKey(to)]);

export class Game {
  shifts: Shift[];
  c = 0;
  i = 0;
  private board!: Board;
  result!: WorkspaceResult;
  problems!: ElabError[]; // the checker's and the layers'
  scene!: Scene; // the board as drawn; only the canvas reads it
  layers!: Layers; // every block's and port's layer; the mechanics read these, never the scene
  private placed?: { id: NodeId; at: Pt }; // where the edit being made puts its new block, in zone coordinates
  solved = false;
  history!: History<Board>;
  message = '';
  private store: SaveStore;
  readonly hasSavedJob: boolean;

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
  get presentation() { return this.board.presentation; }
  get shift() { return this.shifts[this.c]; }
  get job() { return this.shift.level(this.i); }
  jobKey = (c = this.c, i = this.i) => `${c}:${i}`;
  private get jobId(): JobId { return [this.shift.chapter.id, this.job.id]; }
  isSolved = (c: number, i: number) => {
    const shift = this.shifts[c], level = shift?.level(i);
    return !!level && this.store.won([shift.chapter.id, level.id]);
  };

  // `layers` takes the layers the job gives its loose starting blocks.
  start(layers: ChosenLayers = {}): Machine {
    const m = this.shift.machine(this.i);
    const root = rootOf(m)!;
    const blocks = this.job.startingBlocks ?? [];
    const used = blocks.some(({ kind }) => kind === 'map' || kind === 'bind') ? zonesInReference(this.shift, this.i) : new Map<ContainerKind, string[]>();
    for (const b of blocks) {
      const [id] = addBlock(m, startTemplate(this.shift, this.i, b, used), root.id);
      if (b.level) layers[id] = b.level;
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
      const layers: ChosenLayers = {};
      this.board = makeBoard(this.start(layers));
      Object.assign(this.presentation.layers, layers);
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

  load(machine: Machine) {
    this.board = makeBoard(machine);
    this.recompute();
    this.history = new History(this.board);
  }

  private checkMachine(machine: Machine) {
    for (let round = 0; ; round++) {
      const result = this.shift.check(this.i, machine);
      if (round >= 4 || !syncArms(result.core, machine, result.machines.at(-1)!.analysis)) return result;
    }
  }

  private recompute(board = this.board, result = this.checkMachine(board.machine),
    layers = assignLayers(board.machine, result.machines.at(-1)!.analysis, board.presentation.layers)) {
    const { machine, presentation } = board;
    const { analysis, problems, verdict } = result.machines.at(-1)!;
    const { layers: chosen } = presentation;
    const choosing = new Set(machine.nodes.filter(choosesLayer).map(n => n.id));
    for (const id of Object.keys(chosen)) if (!choosing.has(id)) delete chosen[id];
    for (const id of choosing) chosen[id] = layerOf(layers, id);
    const faults = layerFaults(machine, layers, !!verdict.definition);
    const diagnostics = [...problems, ...faults];
    const parts = readParts(machine, analysis, result.core, diagnostics, layers);
    const ctx = context(parts, presentation, machine.wires);
    settle(ctx, rootOf(machine)!.id, this.placed);
    this.placed = undefined;
    this.board = board;
    this.result = result;
    this.problems = diagnostics;
    this.layers = layers;
    this.scene = buildScene(ctx, machine.wires);
    this.solved = !faults.length && this.shift.solved(this.i, result);
    if (this.solved) this.store.win(this.jobId);
  }

  private wireLayerRefusal(machine: Machine, analysis: Game['analysis'], layers: Layers, added: readonly Wire[]) {
    if (!added.length) return;
    const loops = uphillLoops(machine, analysis);
    if (loops.size) {
      const existing = uphillLoops(this.machine, this.analysis);
      if ([...loops].some(rise => !existing.has(rise))) return 'This wire would create an uphill loop';
    }
    for (const w of added) {
      const fault = wireFault(layers, w);
      if (fault) return fault;
    }
  }

  private wireTrial(from: End<Outlet>, to: End<Socket>) {
    const trial = { ...this.machine, nodes: [...this.machine.nodes] };
    const wire = addWire(trial, from, to);
    if (typeof wire === 'string') return;
    const result = this.checkMachine(trial);
    const { analysis, problems } = result.machines.at(-1)!;
    if (!analysis.sockets.get(to.node)?.some(s => s.wire === wire.id) ||
      !analysis.outlets.get(from.node)?.some(o => o.type && samePort(o.outlet, from.port)) ||
      analysis.errors.some(({ at }) => at.kind === 'wire' && at.wire === wire.id)) return;
    const layers = assignLayers(trial, analysis, this.presentation.layers);
    if (!this.wireLayerRefusal(trial, analysis, layers, [wire])) return { trial, wire, analysis, problems, core: result.core, layers };
  }

  wireFits(from: End<Outlet>, to: End<Socket>): boolean {
    return !!this.wireTrial(from, to);
  }

  save() {
    this.store.saveBoard(this.jobId, this.board);
    this.store.visit(this.jobId);
  }

  // Runs an edit on a copy. A refusal leaves everything as it was.
  edit(fn: (m: Machine, p: Presentation) => string | undefined | void): string | undefined {
    const copy = structuredClone(this.board);
    this.placed = undefined;
    const refused = fn(copy.machine, copy.presentation);
    this.message = typeof refused === 'string' ? refused : '';
    if (typeof refused === 'string') { this.placed = undefined; return refused; }
    const before = new Set(this.machine.wires.map(connectionKey));
    const added = copy.machine.wires.filter(w => !before.has(connectionKey(w)));
    const fault = connectionFault(copy.machine, added);
    if (fault) { this.placed = undefined; return this.message = fault; }
    const result = this.checkMachine(copy.machine);
    const { analysis } = result.machines.at(-1)!;
    const layers = assignLayers(copy.machine, analysis, copy.presentation.layers);
    const remaining = new Set(copy.machine.wires);
    const layerFault = this.wireLayerRefusal(copy.machine, analysis, layers, added.filter(w => remaining.has(w)));
    if (layerFault) { this.placed = undefined; return this.message = layerFault; }
    this.recompute(copy, result, layers);
    this.history.push(this.board);
    this.save();
    return undefined;
  }

  canResize = (id: NodeId) => this.scene.byId.has(id) && this.scene.byId.get(id)!.kind !== 'arm';

  // Resizes a part, not below what it holds.
  resize(id: NodeId, requested: Size) {
    this.message = '';
    const box = this.presentation.boxes[id];
    if (!box || !this.canResize(id) || !Number.isFinite(requested.w) || !Number.isFinite(requested.h)) return;
    const p = structuredClone(this.presentation);
    const ctx = context(this.scene.ctx.parts, p, this.machine.wires);
    resizeTo(ctx, id, requested);
    if (p.boxes[id].w === box.w && p.boxes[id].h === box.h) return;
    this.commitLayout(p);
  }
  leastSize = (id: NodeId) => leastSize(this.scene.ctx, id);
  dividerRange = (left: NodeId) => dividerRange(this.scene.ctx, left);

  resizeDivider(left: NodeId, delta: number) {
    const range = this.dividerRange(left);
    if (!range || !Number.isFinite(delta)) return;
    const dx = Math.max(range.min, Math.min(range.max, delta));
    if (!dx) return;
    const p = structuredClone(this.presentation);
    tradeArmWidth({ ...this.scene.ctx, p }, left, range.right, dx);
    this.commitLayout(p);
  }

  private commitLayout(p: Presentation) {
    this.message = '';
    this.recompute({ machine: this.machine, presentation: p }, this.result, this.layers);
    this.history.push(this.board);
    this.save();
  }

  // Where a block placed at world point `at` in `zone` stands, in the zone's coordinates.
  private placeAt(id: NodeId, zone: NodeId, at: Pt) {
    const z = this.scene.byId.get(zone);
    if (z) this.placed = { id, at: { x: at.x - z.x, y: at.y - z.y } };
  }

  private connect(m: Machine, from: End<Outlet>, to: End<Socket>) {
    return addWire(m, from, to);
  }

  // Places a block on the layer of the socket it feeds, else on `layer`, else on its zone's floor.
  place = (t: Template, zone: NodeId, at?: Pt, { layer, feeds }: { layer?: number | null; feeds?: End<Socket> } = {}) => this.edit((m, p) => {
    const [id] = addBlock(m, t, zone);
    this.standOn(m, p, id, feeds ? portLayer(this.layers, feeds.node, feeds.port) : layer ?? 0);
    if (at) { this.placeAt(id, zone, at); p.moved[id] = true; }
    if (!feeds) return;
    const w = this.connect(m, { node: id, port: { kind: 'out' } }, feeds);
    return typeof w === 'string' ? w : undefined;
  });

  // Puts a new block on a layer, but not below its zone.
  standOn(m: Machine, p: Presentation, id: NodeId, layer: number) {
    const n = m.nodes.find((x) => x.id === id);
    if (n && choosesLayer(n)) p.layers[id] = Math.max(layer, layerOf(this.layers, n.zone));
  }

  // Fixed statement terraces alone don't give a player a reason to lift a block.
  get hasLayerWork() {
    return !!this.job.highlights?.includes('up') || this.machine.nodes.some(n => !n.locked && (layerOf(this.layers, n.id) > 0 ||
      !!this.analysis.sockets.get(n.id)?.some(({ socket, missing, wire }) =>
        portLayer(this.layers, n.id, socket) > 0 && !isAbstracted(n, socket) && (missing || wire !== undefined))));
  }
  canShiftLayer = (id: NodeId) => this.machine.nodes.some((n: Node) => n.id === id && choosesLayer(n));
  // Raises or lowers a block with everything docked to it.
  shiftLayer = (id: NodeId, delta: -1 | 1) => this.edit((m, p) => shiftLayers(m, this.layers, p.layers, [id], delta));

  // Moves a part to `at` (its corner, in world coordinates) in `zone`, on its relative layer `relLayer`.
  drop(id: NodeId, zone: NodeId, at: Pt, relLayer: number) {
    return this.edit((m, p) => {
      const n = m.nodes.find(x => x.id === id);
      const z = this.scene.byId.get(zone);
      if (!n || !z || !('zone' in n)) return 'This part cannot move';
      const layer = layerOf(this.layers, zone) + relLayer;
      if (n.zone !== zone || layer !== layerOf(this.layers, id)) {
        if (n.locked) return 'The statement is fixed';
        const refusal = n.zone === zone ? undefined : moveNode(m, id, zone);
        if (refusal) return refusal;
        const delta = layer - layerOf(this.layers, id);
        const stuck = delta ? shiftLayers(m, this.layers, p.layers, [id], delta) : undefined;
        if (stuck) return stuck;
      }
      const box = p.boxes[id];
      if (box) Object.assign(box, { x: at.x - z.x, y: at.y - z.y });
      p.moved[id] = true;
    });
  }
  wire = (from: End<Outlet>, to: End<Socket>) => this.edit((m) => {
    const w = this.connect(m, from, to);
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
  applyFunction(from: End<Outlet>, zone: NodeId, at: Pt, layer?: number | null): NodeId | undefined {
    let id: NodeId | undefined;
    const refusal = this.edit((m, p) => {
      if (!this.canApplyFunction(from)) return 'This outlet does not offer a function';
      const nodes = new Map(m.nodes.map((n) => [n.id, n]));
      const target = nodes.get(zone);
      if (target?.kind !== 'machine' && isLocked(target)) return 'The statement is fixed';
      if (!zonesBetween(nodes, zone, outletScope(nodes, nodes.get(from.node)!, from.port))) return 'The source is not visible here';
      [id] = addBlock(m, { kind: 'build' }, zone);
      // An input can feed any layer up to its own; another outlet only its own.
      const own = portLayer(this.layers, from.node, from.port);
      this.standOn(m, p, id, from.port.kind === 'port' ? Math.min(own, layer ?? own) : own);
      this.placeAt(id, zone, at);
      p.moved[id] = true;
      const w = addWire(m, from, { node: id, port: { kind: 'fn' } });
      if (typeof w === 'string') return w;
    });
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
  editParameter = (zone: NodeId, port: PortId, name: string, bound?: boolean) => this.edit(m => {
    const refused = renamePort(m, zone, port, name);
    if (refused || bound === undefined) return refused;
    const n = m.nodes.find(n => n.id === zone)!;
    const gap = { kind: 'gap' as const, port };
    if (n.kind !== 'lambda' || !n.blueprint || !this.canBlueprint(zone)) return 'This input is not a blueprint parameter';
    if (bound === isAbstracted(n, gap)) return;
    if (!bound && n.blueprint.abstract.length === 1) return 'This is the blueprint’s last parameter';
    return toggleCap(m, zone, gap);
  });
  // Applies a hint on the layers its wires need. Returns the block it placed.
  applyHint(step: HintEdit): NodeId | undefined {
    let placed: NodeId | undefined;
    const refused = this.edit((m, p) => {
      const { layers } = this;
      if (step.kind === 'wire' && step.from.port.kind === 'out') {
        const delta = portLayer(layers, step.to.node, step.to.port) - portLayer(layers, step.from.node, step.from.port);
        const stuck = delta ? shiftLayers(m, layers, p.layers, [step.from.node], delta) : undefined;
        if (stuck) return stuck;
      }
      const done = applyJobHint(m, step);
      placed = done.placed;
      if (placed) {
        if (step.kind === 'block' && step.feeds) this.standOn(m, p, placed, portLayer(layers, step.feeds.node, step.feeds.port));
      }
      return done.error;
    });
    return refused ? undefined : placed;
  }
  arrange() {
    const p = structuredClone(this.presentation);
    p.boxes = {}; p.floors = {}; p.islands = {};
    this.message = '';
    this.recompute({ machine: this.machine, presentation: p }, this.result, this.layers);
    this.history.push(this.board);
    this.save();
  }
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
