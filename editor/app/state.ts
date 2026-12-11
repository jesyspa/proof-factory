// The game: the job being played, its board, and everything computed from
// it. No DOM here; the interaction code calls these and redraws.
import { CONTAINER_KINDS, zoneLabels } from '../../campaign/container-implementations.mjs';
import type { ContainerKind } from '../../campaign/container-implementations.mjs';
import { openShifts } from '../../campaign/needs.mjs';
import { outlineOf } from '../../campaign/schema.mjs';
import type { Chapter, ChapterOutline, Starter } from '../../campaign/schema.mjs';
import { numeral } from '../../core/notation.ts';
import { spine } from '../../core/terms.ts';
import type { Term } from '../../core/terms.ts';
import { addBlock, addPort, addWire, canBlueprint, canCap, connectionFault, isLocked, moveNode, removeNode, removePort, removeWire, renamePort, stepNumber, syncArms, toggleBlueprint, toggleCap, uncapped } from '../edit.ts';
import type { Template } from '../edit.ts';
import { isGapError } from '../elaborate.ts';
import type { ElabError, SocketInfo } from '../elaborate.ts';
import type { Metas } from '../metas.ts';
import type { End, Machine, Node, NodeId, Outlet, Port, PortId, Socket, Wire } from '../graph.ts';
import { endKey, isAbstracted, isZone, outletScope, portKey, provisionalArgs, rootOf, samePort, socketScope, zonesBetween } from '../graph.ts';
import { blankPresentation, makeBoard } from './board.ts';
import type { Board, Presentation, Pt, Rect, Size } from './board.ts';
import { assignLayers, choosesLayer, layerFaults, layerOf, portLayer, shiftLayers, uphillLoops, wireFault } from './layers.ts';
import { layerRefusal } from './problem-list.ts';
import type { ChosenLayers, Layers } from './layers.ts';
import { Shift } from '../level.ts';
import { placeWired } from '../wired-start.ts';
import type { WorkspaceResult } from '../workspace.ts';
import { readParts } from './canvas/parts.ts';
import { context, dividerRange, factor, leastFrom, resizeTo, settle, tradeArmWidth } from './canvas/geometry.ts';
import type { Ctx, LevelPlan, Placed, Sides } from './canvas/geometry.ts';
import { visibleScene } from './canvas/visible.ts';
import type { Range } from './canvas/visible.ts';
import { buildScene, local, plugOf, routedWires } from './canvas/scene.ts';
import { Routes } from './canvas/routes.ts';
import type { Scene } from './canvas/scene.ts';
import { applyJobHint, blockBlueprintReference, starterParts } from '../job-hint.ts';
import type { HintEdit } from '../job-hint.ts';
import { History } from './history.ts';
import { SaveStore } from './persistence.ts';
import type { JobId, Storage } from './persistence.ts';

export type { Storage } from './persistence.ts';

export type Placement = Template | { kind: 'build-from'; from: End<Outlet> };
type PlacementOptions = { layer?: number | null; feeds?: End<Socket>; centerd?: boolean; size?: Size };
// A dragged part over a zone: where it would land, where the pointer holds it,
// what it collides with there (parts, or the wall of the room), and why it is
// refused.
// Where an accepted edit would put its part, and the new outlines of the zones
// around it that would grow, innermost first; or why it is refused.
export type Aim = { box?: Rect; grown?: Rect[]; refusal?: string };
type PlacementEdit = { id: NodeId; zoneBody?: NodeId } | { error: string };
type Edit = (m: Machine, p: Presentation) => string | undefined | void;
type CheckedEdit = { copy: Board; result: WorkspaceResult; layers: Layers };

// The block a campaign's starting-block kind names.
// A starting map or bind zone takes the family the job's reference solution
// uses at that place: the k-th starting zone of a kind gets the k-th
// implementation of that kind in the reference.
function startTemplate(shift: Shift, i: number, b: Starter, used: Map<ContainerKind, string[]>): Template {
  switch (b.kind) {
    case 'const': return { kind: 'const', name: b.name, ...(shift.index.has(b.name) ? { apply: shift.arity(b.name) } : {}) };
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

// Job i's board before anyone has touched it. `layers` takes the layers the job gives its loose starting blocks.
export function startMachine(shift: Shift, i: number, layers: ChosenLayers = {}): Machine {
  const m = shift.machine(i);
  const root = rootOf(m)!;
  const blocks = shift.level(i).startingBlocks ?? [];
  const used = blocks.some(({ kind }) => kind === 'map' || kind === 'bind') ? zonesInReference(shift, i) : new Map<ContainerKind, string[]>();
  placeWired(m, blocks, (name) => shift.blockName(i, name), layers);
  for (const b of blocks) {
    if (b.id !== undefined) continue;
    const [id] = addBlock(m, startTemplate(shift, i, b, used), root.id);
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

// Whether a value of `type` can go into a socket with no expected type: a
// type socket takes a type, a Build a function, a Match a value of an
// inductive type. An unknown head may still become any of these.
function shapeFits(metas: Metas, type: Term, socket: SocketInfo) {
  const t = metas.whnf(type);
  const [head] = spine(t);
  if (metas.isUnsolved(head)) return true;
  if (socket.sort) return t.tag === 'sort';
  switch (socket.socket.kind) {
    case 'fn': return t.tag === 'pi';
    case 'scrutinee':
      try { return head.tag === 'const' && metas.core.declaration(head.name).kind === 'inductive'; } catch { return false; }
    default: return true;
  }
}

const connectionKey = ({ from, to }: Wire) => JSON.stringify([endKey(from), endKey(to)]);

export class Game {
  private source: ShiftSource;
  shift!: Shift; // the shift of the open job; no job is open until `open` or `resume`
  c = 0;
  i = 0;
  private board!: Board;
  result!: WorkspaceResult;
  problems!: ElabError[]; // the checker's and the layers'
  scene!: Scene; // the board as drawn; only the canvas reads it
  layers!: Layers; // every block's and port's layer; the mechanics read these, never the scene
  range: Range = { lower: 0, upper: 0 };
  private full!: Ctx; // the presentation with every layer, for layout edits
  private fullScene!: Scene;
  private workLayers = new Map<string, number>();
  private placed?: Placed;
  private placementProbe?: { key: string; refusal?: string; layout?: { ctx: Ctx; id: NodeId; zoneBody?: NodeId; root: NodeId } };
  private placementFitsCache?: { tool: string; targets: Map<string, boolean> };
  private portRefusals = new WeakMap<WorkspaceResult, Map<NodeId, string | undefined>>();
  // Read from the board and its analysis on demand; recompute drops them.
  private nodes?: Map<NodeId, Node>;
  private uphill?: Set<string>;
  private unwired?: { of: Game['analysis']; by: Map<string, Game['analysis']> };
  solved = false;
  // Milliseconds an opening or edit may spend routing wires; `refineRoutes` finishes the rest.
  routeBudget: number;
  private routes = new Routes();
  private openingRoutes?: { layout: string; routes: Routes };
  private openingLayout?: string; // of the opening still being routed
  history!: History<Board>;
  message = '';
  private store: SaveStore;

  // `shifts` gives the shift at a position in the outline, if it is loaded.
  constructor(shifts: Shift[] | ShiftSource, storage: Storage | null = null, id = 'main', routeBudget = Infinity) {
    this.routeBudget = routeBudget;
    this.source = Array.isArray(shifts) ? shiftSource(shifts) : shifts;
    this.store = new SaveStore(storage, id);
  }

  // Calls `warn` once, the first time saving progress or a board fails,
  // including a failure before it was set.
  onSaveFailed(warn: () => void) {
    if (this.store.saveFailed) warn();
    else this.store.onSaveFailed = warn;
  }

  get outline(): readonly ChapterOutline[] { return this.source.outline; }
  get opened() { return this.shift !== undefined; }
  // Whether the player has opened a job before; known without the manifest.
  get returning() { return this.store.current !== undefined; }
  // Where the saved current job is in the outline, if it is still there.
  get saved(): Job | undefined {
    const [topic, level] = this.store.current ?? [];
    const c = this.outline.findIndex(s => s.id === topic);
    const i = c < 0 ? -1 : this.outline[c].levels.findIndex(l => l.id === level);
    return i < 0 ? undefined : [c, i];
  }
  // Open the saved job, or the first one. Its shift must be loaded.
  resume(): this {
    const saved = this.saved;
    this.open(...saved ?? [0, 0], false, !!saved);
    return this;
  }

  sawScene = (shift: string, scene: string) => this.store.sawScene(shift, scene);
  sceneVariant = (shift: string, scene: string) => this.store.sceneVariant(shift, scene);
  sawIntro = (introduces: string) => this.store.sawIntro(introduces);
  markScene = (shift: string, scene: string, variant?: 'full' | 'short', introduces?: string) => this.store.markScene(shift, scene, variant, introduces);

  unknownNoteFits = () => this.store.unknownNoteFits(this.jobId);
  markUnknownNote = () => this.store.markUnknownNote(this.jobId);
  takeDrawHint = () => this.store.takeDrawHint();
  closeNameNote = () => this.store.closeNameNote(this.jobId);
  // The level's note on input names: until the player closes it or edits the board.
  nameNoteShows() {
    if (!this.job.nameNote || !this.store.nameNoteOpen(this.jobId)) return false;
    if (!this.history.canUndo) return true;
    this.closeNameNote();
    return false;
  }

  get machine() { return this.board.machine; }
  get presentation() { return this.board.presentation; }
  get job() { return this.shift.level(this.i); }
  private get zoneNames() { return zoneLabels(this.shift.zones[this.i]); }
  // The shift shows layer 0 alone, and nothing in it stands higher by choice.
  get flat() { return this.shift.chapter.layers === false; }
  private assign(machine: Machine, analysis: Game['analysis'], chosen: ChosenLayers) {
    return assignLayers(machine, analysis, this.flat ? {} : chosen);
  }
  jobKey = (c = this.c, i = this.i) => `${c}:${i}`;
  private get jobId(): JobId { return [this.shift.chapter.id, this.job.id]; }
  isSolved = (c: number, i: number) => {
    const shift = this.outline[c], level = shift?.levels[i];
    return !!level && this.store.won([shift.id, level.id]);
  };

  // Which shifts the saved progress opens, by position in the outline.
  openShifts = () => openShifts(this.outline, (shift, job) => this.store.won([shift, job]));
  // The local test server lets the player open any shift; the map still shows the saved progress.
  freePlay = false;
  isOpen = (c: number) => this.freePlay || (this.openShifts()[c] ?? false);

  start(layers: ChosenLayers = {}): Machine { return startMachine(this.shift, this.i, layers); }

  open(c: number, i: number, fresh = false, visit = true) {
    if (!this.outline[c]?.levels[i]) { c = 0; i = 0; }
    const shift = this.source.shift(c);
    if (!shift) throw new Error(`topic ${this.outline[c].id} is not loaded`);
    this.shift = shift;
    this.c = c; this.i = i;
    this.message = '';
    const saved = fresh ? undefined : this.store.loadBoard(this.jobId);
    const restored = saved !== undefined && this.restore(saved);
    if (!restored) {
      const layers: ChosenLayers = {};
      this.board = makeBoard(this.start(layers));
      Object.assign(this.presentation.layers, layers);
      this.recompute(this.board, undefined, undefined, {
        opening: true, freshFloor: this.levelPlan(this.machine),
      });
    }
    // A Layers lesson leaves one layer for the player to reveal. On resume,
    // show the player's work as on any other board.
    const range = this.defaultRange();
    if (!restored && this.job.layerIntro === 'upper') range.upper--;
    if (!restored && this.job.layerIntro === 'lower') range.lower++;
    this.setRange(range);
    this.history = new History(this.board);
    // Opening a fallback floor must not replace an unreadable saved board.
    if (restored || fresh) this.store.saveBoard(this.jobId, this.board);
    if (visit) this.store.visit(this.jobId);
  }

  // Draws a board of job i that is not the player's own; nothing is saved.
  view(i: number, board: Board) {
    this.shift = this.source.shift(0)!;
    this.c = 0; this.i = i;
    this.board = board;
    this.recompute(board, undefined, undefined, { opening: true });
    this.setRange(this.defaultRange());
  }

  private restore(saved: Board): boolean {
    this.board = saved;
    try {
      this.recompute(saved, undefined, undefined, { opening: true });
      return true;
    } catch { return false; }
  }

  load(machine: Machine) {
    this.routes = new Routes();
    this.board = makeBoard(machine);
    this.recompute(this.board, undefined, undefined, { freshFloor: true });
    this.history = new History(this.board);
  }

  // What the job calls each arm's inputs, so a Match the player places reads
  // like one the job starts with.
  private armNames() {
    return new Map(this.shift.machine(this.i, { solution: true }).nodes
      .flatMap((n) => n.kind === 'arm' ? [[n.ctor, n.ports.map((d) => d.name)] as const] : []));
  }

  private checkMachine(machine: Machine) {
    const names = machine.nodes.some((n) => n.kind === 'match') ? this.armNames() : undefined;
    for (let round = 0; ; round++) {
      const result = this.shift.check(this.i, machine);
      if (round >= 4 || !syncArms(result.core, machine, result.machines.at(-1)!.analysis, names)) return result;
    }
  }

  private recompute(board = this.board, result = this.checkMachine(board.machine),
    layers = this.assign(board.machine, result.machines.at(-1)!.analysis, board.presentation.layers),
    { layoutReady = false, opening = false, freshFloor }: {
      layoutReady?: boolean; opening?: boolean; freshFloor?: true | LevelPlan;
    } = {}) {
    const { machine, presentation } = board;
    const { analysis, problems, verdict } = result.machines.at(-1)!;
    const { layers: chosen } = presentation;
    const choosing = new Set(machine.nodes.filter(choosesLayer).map(n => n.id));
    for (const id of Object.keys(chosen)) if (!choosing.has(id)) delete chosen[id];
    for (const id of choosing) chosen[id] = layerOf(layers, id);
    const faults = layerFaults(machine, layers, !!verdict.definition);
    // An unfilled input that is not shown is not the player's to wire.
    const diagnostics = [...problems, ...faults].filter(e => !(this.flat && isGapError(e) && e.at.kind === 'socket' && portLayer(layers, e.at.node, e.at.socket) > 0));
    const parts = readParts(machine, analysis, result.core, diagnostics, layers, this.flat, this.zoneNames, this.shift.declaredNames(this.i));
    const ctx = context(parts, presentation, machine.wires);
    const root = rootOf(machine)!.id;
    if (!layoutReady) settle(ctx, root, this.placed, freshFloor);
    this.placed = undefined;
    this.board = board;
    this.placementProbe = this.placementFitsCache = undefined;
    this.result = result;
    this.nodes = this.uphill = undefined;
    this.problems = diagnostics;
    this.layers = layers;
    this.full = ctx;
    if (opening) {
      const layout = JSON.stringify([this.jobId, board]);
      this.routes = this.openingRoutes?.layout === layout ? this.openingRoutes.routes.copy() : new Routes();
      this.openingLayout = layout;
    } else {
      this.openingLayout = undefined;
    }
    this.fullScene = buildScene(ctx, machine.wires, this.routes, this.routeBudget);
    // The layers on offer are those with something drawn on them: a folded sort
    // stands on a layer without showing there.
    this.layers = { ...layers, max: Math.max(0, ...this.fullScene.nodes.flatMap(v => [v.layer, ...v.plugs.map(q => q.layer)])) };
    this.keepOpening();
    this.setRange(this.range);
    this.solved = !faults.length && this.shift.solved(this.i, result);
    if (this.solved) this.store.win(this.jobId);
  }

  // Cache the last exact opening, never the paths the player changed later.
  private keepOpening() {
    if (this.openingLayout === undefined || this.routes.pending) return;
    this.openingRoutes = { layout: this.openingLayout, routes: this.routes.copy() };
    this.openingLayout = undefined;
  }

  get routesPending() { return this.routes.pending; }

  // Continues routing for up to `ms`; true if the wires changed.
  refineRoutes(ms = Infinity): boolean {
    if (!this.routes.pending) return false;
    this.routes.refine(ms);
    this.keepOpening();
    const before = this.fullScene.wires;
    const wires = routedWires(this.fullScene, this.machine.wires, this.routes);
    if (wires.length === before.length && wires.every((w, i) => w.path === before[i].path)) return false;
    this.fullScene = { ...this.fullScene, wires };
    this.scene = visibleScene(this.fullScene, this.range);
    return true;
  }

  private wireLayerRefusal(machine: Machine, analysis: Game['analysis'], layers: Layers, added: readonly Wire[]) {
    if (!added.length) return;
    const loops = uphillLoops(machine, analysis);
    if (loops.size) {
      const existing = this.uphill ??= uphillLoops(this.machine, this.analysis);
      if ([...loops].some(rise => !existing.has(rise))) return 'This pipe would create an uphill loop';
    }
    for (const w of added) {
      const fault = wireFault(layers, w);
      if (!fault) continue;
      // Said of the board as it stands, before the refused wire changes any type.
      return layerRefusal({ core: this.result.core, machine: this.machine, analysis: this.analysis, zoneNames: this.zoneNames,
        containers: new Map(Object.values(this.shift.zones[this.i]).flat().map(z => [z.name, z])) },
        w, layers, this.canShiftLayer(w.from.node)) ?? fault;
    }
  }

  // The analysis of the board with one wire taken off, for judging what else
  // its socket takes: expectations may come from the socket's own wire.
  private without(wire: string): Game['analysis'] {
    if (this.unwired?.of !== this.analysis) this.unwired = { of: this.analysis, by: new Map() };
    let analysis = this.unwired.by.get(wire);
    if (!analysis) {
      const trial = { ...this.machine, wires: this.machine.wires.filter(w => w.id !== wire) };
      this.unwired.by.set(wire, analysis = this.shift.check(this.i, trial).machines.at(-1)!.analysis);
    }
    return analysis;
  }

  // Whether the wire from `from` to `to` would be accepted and typecheck: the
  // outlet must be visible from the socket, its type must unify with the
  // socket's, and the wire must keep to the layers. An open socket is judged from
  // the board's analysis; committing the wire checks it in full.
  wireFits(from: End<Outlet>, to: End<Socket>): boolean {
    const nodes = this.nodes ??= new Map(this.machine.nodes.map(n => [n.id, n]));
    const source = nodes.get(from.node), target = nodes.get(to.node);
    if (!source || !target) return false;
    const path = zonesBetween(nodes, socketScope(target, to.port), outletScope(nodes, source, from.port));
    if (!path) return false;
    const socketOf = (a: Game['analysis']) => a.sockets.get(to.node)?.find(s => samePort(s.socket, to.port));
    const wired = socketOf(this.analysis)?.wire;
    // A capped input is judged as it will be once the wire has opened it.
    const open = uncapped(this.machine, to);
    const analysis = open !== this.machine ? this.shift.check(this.i, open).machines.at(-1)!.analysis
      : wired === undefined ? this.analysis : this.without(wired);
    const outlet = analysis.outlets.get(from.node)?.find(o => samePort(o.outlet, from.port));
    const socket = socketOf(analysis);
    const provisional = target.kind === 'build' && to.port.kind === 'arg' && to.port.index < provisionalArgs(target)
      && !this.machine.wires.some(w => w.to.node === to.node && w.to.port.kind === 'fn');
    if (!outlet?.type || (!socket && !provisional)) return false;
    const { metas } = analysis;
    let { type, value } = outlet;
    for (const id of path) {
      const sigma = analysis.refinements.get(id);
      if (sigma?.size) [type, value] = [metas.substitute(type, sigma), value && metas.substitute(value, sigma)];
    }
    const pairs: [Term, Term][] = [];
    if (socket?.expected) pairs.push([type, socket.expected]);
    else if (socket && !shapeFits(metas, type, socket)) return false;
    if (socket?.value && value) pairs.push([socket.value, value]);
    if (!metas.mayUnify(...pairs)) return false;
    const trial = { ...this.machine };
    const wire = addWire(trial, from, to);
    if (typeof wire === 'string') return false;
    const chosen = { ...this.presentation.layers };
    this.lift(chosen, from, to);
    const layers = this.assign(trial, analysis, chosen);
    return !this.wireLayerRefusal(trial, analysis, layers, [wire]);
  }

  save() {
    this.store.saveBoard(this.jobId, this.board);
    this.store.visit(this.jobId);
  }

  private checkEdit(fn: Edit): CheckedEdit | string {
    const copy = structuredClone(this.board);
    const refused = fn(copy.machine, copy.presentation);
    if (typeof refused === 'string') return refused;
    const before = new Set(this.machine.wires.map(connectionKey));
    const added = copy.machine.wires.filter(w => !before.has(connectionKey(w)));
    const fault = connectionFault(copy.machine, added);
    if (fault) return fault;
    // An edit that only lays the board out keeps the checker's verdict.
    const unchanged = JSON.stringify(copy.machine) === JSON.stringify(this.machine);
    const result = unchanged ? this.result : this.checkMachine(copy.machine);
    const { analysis } = result.machines.at(-1)!;
    const layers = this.assign(copy.machine, analysis, copy.presentation.layers);
    const remaining = new Set(copy.machine.wires);
    const layerFault = this.wireLayerRefusal(copy.machine, analysis, layers, added.filter(w => remaining.has(w)));
    return layerFault ?? { copy, result, layers };
  }

  // Runs an edit on a copy. A refusal leaves everything as it was.
  edit(fn: Edit): string | undefined {
    this.placed = undefined;
    const checked = this.checkEdit(fn);
    if (typeof checked === 'string') { this.placed = undefined; return this.message = checked; }
    this.message = '';
    const prior = this.layers;
    this.recompute(checked.copy, checked.result, checked.layers);
    this.revealEdited(prior);
    this.history.push(this.board);
    this.save();
    return undefined;
  }

  setRange(range: Range) {
    const bound = (n: number) => Math.min(this.layers.max, Math.max(0, n));
    this.range = { lower: bound(Math.min(range.lower, range.upper)), upper: bound(Math.max(range.lower, range.upper)) };
    this.scene = visibleScene(this.fullScene, this.range);
  }

  // The layers the job's unfinished work is on: what the reference solution
  // adds to the starting board, and the player's own blocks.
  defaultRange(): Range {
    const key = this.jobKey();
    if (!this.workLayers.has(key)) {
      try { this.measureReference(this.start()); }
      catch { this.workLayers.set(key, 0); }
    }
    let upper = this.workLayers.get(key)!;
    for (const n of this.machine.nodes) if (choosesLayer(n)) upper = Math.max(upper, layerOf(this.layers, n.id));
    return { lower: 0, upper };
  }

  // Present the reference with block blueprints when a job offers no new λ zones.
  referenceBoard(starter: Machine, locked = false): Machine {
    const { allows } = this.job;
    const ref = this.shift.machine(this.i, { solution: true, locked });
    return allows.blueprint && !allows.lambda ? blockBlueprintReference(ref, starter) : ref;
  }

  // The solution Hint follows from the starting board `starter`, and the wires
  // of it that the shift does not show, which the checker is left to fill.
  hintGuide(starter: Machine): { ref: Machine; unseen: Set<string> } {
    const ref = this.referenceBoard(starter, true);
    if (!this.flat) return { ref, unseen: new Set() };
    const layers = assignLayers(ref, this.checkMachine(ref).machines.at(-1)!.analysis);
    return { ref, unseen: new Set(ref.wires.filter(w => portLayer(layers, w.to.node, w.to.port) > 0).map(w => w.id)) };
  }

  // Measure the board Hint builds, with the same locked statement, visible
  // layers and labels as the player's board. Only a fresh start uses its layout.
  private measureReference(start: Machine) {
    const reference = this.referenceBoard(start, true);
    const { core, machines } = this.checkMachine(reference);
    const { analysis } = machines.at(-1)!;
    const layers = assignLayers(reference, analysis);
    const wires = new Set(start.wires.map(connectionKey));
    const nodes = new Set(start.nodes.map(n => n.id));
    this.workLayers.set(this.jobKey(), Math.max(0,
      ...reference.wires.filter(w => !wires.has(connectionKey(w))).map(w => portLayer(layers, w.from.node, w.from.port)),
      ...reference.nodes.filter(n => !nodes.has(n.id)).map(n => layerOf(layers, n.id))));
    return { reference, analysis, core, layers };
  }

  private levelPlan(start: Machine): LevelPlan | true {
    const { reference, analysis, core, layers } = this.measureReference(start);
    const supplied = starterParts(start, reference);
    // An author can preview a start that is not yet part of the solution.
    if (!supplied) return true;
    const parts = readParts(reference, analysis, core, [], layers, this.flat, this.zoneNames, this.shift.declaredNames(this.i));
    return { reference, solution: context(parts, blankPresentation(), reference.wires), supplied };
  }

  private includeLayers(layers: Iterable<number>) {
    let { lower, upper } = this.range;
    for (const layer of layers) {
      lower = Math.min(lower, layer);
      upper = Math.max(upper, layer);
    }
    if (lower !== this.range.lower || upper !== this.range.upper) this.setRange({ lower, upper });
  }

  // A link to a plug needs its part and holders as well as the plug's layer.
  // Zone type sockets are drawn on the tag of the value they type.
  revealTargets(...targets: { node: NodeId; port?: Port }[]) {
    const layers: number[] = [];
    for (const { node, port } of targets) {
      if (port) {
        layers.push(portLayer(this.layers, node, port));
        if (port.kind === 'type') layers.push(portLayer(this.layers, node, { kind: 'port', port: port.port }));
        if (port.kind === 'resultType') layers.push(layerOf(this.layers, node));
      }
      for (let part = this.full.parts.byId.get(node); part?.holder !== undefined; part = this.full.parts.byId.get(part.holder)) {
        layers.push(part.layer);
      }
    }
    this.includeLayers(layers);
  }

  // Widens the range to a block an edit put on a hidden layer.
  private revealEdited(before: Layers) {
    const layers: number[] = [];
    for (const n of this.machine.nodes) {
      if (!choosesLayer(n)) continue;
      const layer = layerOf(this.layers, n.id);
      if (!before.node.has(n.id) || layerOf(before, n.id) !== layer) layers.push(layer);
    }
    this.includeLayers(layers);
  }

  // A statement part stays where the job put it; the board itself stays resizable.
  isFixed = (id: NodeId) => this.machine.nodes.some(n => n.id === id && n.kind !== 'machine' && isLocked(n));
  canMove = (id: NodeId) => this.machine.nodes.some(n => n.id === id && 'zone' in n) && !this.isFixed(id);
  canResize = (id: NodeId) => this.scene.byId.has(id) && this.scene.byId.get(id)!.kind !== 'arm' && !this.isFixed(id);

  // Resizes a part, not below what it holds.
  resize(id: NodeId, requested: Size, sides?: Sides) {
    this.message = '';
    const box = this.presentation.boxes[id];
    if (!box || !this.canResize(id) || !Number.isFinite(requested.w) || !Number.isFinite(requested.h)) return;
    const p = structuredClone(this.presentation);
    const ctx = context(this.full.parts, p, this.machine.wires);
    resizeTo(ctx, id, requested, sides);
    if (p.boxes[id].w === box.w && p.boxes[id].h === box.h) return;
    this.commitLayout(p);
  }
  leastSize = (id: NodeId, sides: Sides = {}) => leastFrom(this.full, id, sides);
  dividerRange = (left: NodeId) => dividerRange(this.full, left);

  resizeDivider(left: NodeId, delta: number) {
    const range = this.dividerRange(left);
    if (!range || !Number.isFinite(delta)) return;
    const dx = Math.max(range.min, Math.min(range.max, delta));
    if (!dx) return;
    const p = structuredClone(this.presentation);
    tradeArmWidth({ ...this.full, p }, left, range.right, dx);
    this.commitLayout(p);
  }

  private commitLayout(p: Presentation) {
    this.message = '';
    this.recompute({ machine: this.machine, presentation: p }, this.result, this.layers, { layoutReady: true });
    this.history.push(this.board);
    this.save();
  }

  private placementAt(id: NodeId, zone: NodeId, at: Pt, anchor: 'corner' | 'center' | 'above', size?: Size): Placed | undefined {
    const z = this.fullScene.byId.get(zone);
    if (!z) return;
    const p = local(z, at);
    if (size) return { id, corner: p, size: { w: size.w / z.unit, h: size.h / z.unit } };
    return anchor === 'center' ? { id, center: p } : anchor === 'above' ? { id, above: p } : { id, corner: p };
  }

  private previewBox(ctx: Ctx, root: NodeId, id: NodeId, placed?: Placed): Aim {
    const trial = { ...ctx, p: structuredClone(ctx.p) };
    settle(trial, root, placed);
    const world = (id: NodeId): Rect => {
      const box = { ...trial.p.boxes[id] };
      box.w *= factor(trial, id);
      box.h *= factor(trial, id);
      for (let up = ctx.parts.byId.get(id)?.holder; up !== undefined; up = ctx.parts.byId.get(up)?.holder) {
        const b = trial.p.boxes[up], unit = factor(trial, up);
        Object.assign(box, { x: b.x + box.x * unit, y: b.y + box.y * unit, w: box.w * unit, h: box.h * unit });
      }
      return box;
    };
    const grown: Rect[] = [];
    for (let up = ctx.parts.byId.get(id)?.holder; up !== undefined; up = ctx.parts.byId.get(up)?.holder) {
      const now = this.fullScene.byId.get(up), next = world(up);
      if (now && (next.w > now.w + 0.5 || next.h > now.h + 0.5)) grown.push(next);
    }
    return { box: world(id), grown };
  }

  // Check the prospective edit once per target, and leave routing to the commit.
  private preview(key: string, zone: NodeId, at: Pt, anchor: 'corner' | 'center',
    prepare: (m: Machine, p: Presentation) => PlacementEdit, size?: Size): Aim {
    if (this.placementProbe?.key !== key) {
      let part!: { id: NodeId; zoneBody?: NodeId };
      const checked = this.checkEdit((m, p) => {
        const made = prepare(m, p);
        if ('error' in made) return made.error;
        part = made;
      });
      this.placementProbe = { key };
      if (typeof checked === 'string') this.placementProbe.refusal = checked;
      else {
        const { copy: { machine, presentation }, result, layers } = checked;
        const { analysis } = result.machines.at(-1)!;
        const ctx = context(readParts(machine, analysis, result.core, [], layers, this.flat, this.zoneNames, this.shift.declaredNames(this.i)), presentation, machine.wires);
        this.placementProbe.layout = { ctx, ...part, root: rootOf(machine)!.id };
      }
    }
    const { layout, refusal } = this.placementProbe;
    if (!layout) return { refusal };
    const { ctx, id, zoneBody, root } = layout;
    const placed = this.placementAt(size && zoneBody ? zoneBody : id, zone, at, anchor, size);
    return placed ? this.previewBox(ctx, root, placed.id, placed) : {};
  }

  landing(t: Placement, zone: NodeId, pointer: Pt, options: PlacementOptions): Rect | undefined {
    return this.placementCheck(t, zone, pointer, options).box;
  }

  placementCheck(t: Placement, zone: NodeId, pointer: Pt, { layer, feeds, size }: PlacementOptions): Aim {
    return this.preview(JSON.stringify([t, zone, layer, feeds]), zone, pointer, 'center',
      (m, p) => this.addPlacement(m, p, t, zone, layer, feeds), size);
  }

  // The board as placing `t` in `zone` would leave it, and the part placed.
  placementShape(t: Placement, zone: NodeId, options: PlacementOptions): { ctx: Ctx; id: NodeId } | undefined {
    this.placementCheck(t, zone, { x: 0, y: 0 }, { ...options, size: undefined });
    return this.placementProbe?.layout;
  }

  // Whether `tool` is accepted at `target`, checked once until the board changes.
  private fitsCached(tool: string, target: string, check: () => boolean): boolean {
    if (this.placementFitsCache?.tool !== tool) this.placementFitsCache = { tool, targets: new Map() };
    const { targets } = this.placementFitsCache;
    if (!targets.has(target)) targets.set(target, check());
    return targets.get(target)!;
  }

  placementFits(t: Placement, zone: NodeId, { layer, feeds }: PlacementOptions): boolean {
    return this.fitsCached(JSON.stringify([t, feeds]), JSON.stringify([zone, layer]), () => {
      // Without a wire, the only refusal possible is an invalid holder.
      const wired = !!feeds || t.kind === 'build-from' || t.kind === 'map' || t.kind === 'bind';
      const refused = wired ? this.checkEdit((m, p) => {
        const made = this.addPlacement(m, p, t, zone, layer, feeds);
        if ('error' in made) return made.error;
      }) : this.placementZone(this.machine, zone) ? undefined : 'Blocks go on the board';
      return typeof refused !== 'string';
    });
  }

  dropFits(id: NodeId, zone: NodeId, relative: number): boolean {
    return this.fitsCached(JSON.stringify(['drop', id]), JSON.stringify([zone, relative]),
      () => typeof this.checkEdit((m, p) => this.movePlacement(m, p, id, zone, relative)) !== 'string');
  }

  dropSpot(id: NodeId, zone: NodeId, at: Pt, relative: number): Rect | undefined {
    return this.dropCheck(id, zone, at, relative).box;
  }

  dropCheck(id: NodeId, zone: NodeId, at: Pt, relative: number): Aim {
    return this.preview(JSON.stringify(['drop', id, zone, relative]), zone, at, 'corner', (m, p) => {
      const error = this.movePlacement(m, p, id, zone, relative);
      return error ? { error } : { id };
    });
  }

  private connect(m: Machine, from: End<Outlet>, to: End<Socket>) {
    return addWire(m, from, to);
  }

  // Places a block on the layer of the socket it feeds, else on `layer`, else on its zone's floor.
  place = (t: Template, zone: NodeId, at?: Pt, { layer, feeds, centerd, size }: PlacementOptions = {}) => this.edit((m, p) => {
    const made = this.addPlacement(m, p, t, zone, layer, feeds);
    if ('error' in made) return made.error;
    if (at) {
      const id = size && made.zoneBody ? made.zoneBody : made.id;
      this.placed = this.placementAt(id, zone, at, centerd ? 'center' : 'corner', size);
      p.moved[id] = true;
    }
  });

  private placementZone(m: Machine, zone: NodeId) {
    const target = m.nodes.find(n => n.id === zone);
    return target && isZone(target) && this.fullScene.byId.has(zone) ? target : undefined;
  }

  private addPlacement(m: Machine, p: Presentation, t: Placement, zone: NodeId, layer?: number | null,
    feeds?: End<Socket>): PlacementEdit {
    const target = this.placementZone(m, zone);
    if (!target) return { error: 'Blocks go on the board' };
    if (t.kind === 'build-from') {
      const { from } = t;
      if (!this.canApplyFunction(from)) return { error: 'This output does not carry a function' };
      const nodes = new Map(m.nodes.map(n => [n.id, n]));
      if (target.kind !== 'machine' && isLocked(target)) return { error: 'The target is fixed' };
      if (!zonesBetween(nodes, zone, outletScope(nodes, nodes.get(from.node)!, from.port))) return { error: 'A pipe cannot leave its zone: what it carries exists only inside it' };
      const [id] = addBlock(m, { kind: 'build' }, zone);
      // An input can feed any layer up to its own; another outlet only its own.
      const own = portLayer(this.layers, from.node, from.port);
      this.standOn(m, p, id, from.port.kind === 'port' ? Math.min(own, layer ?? own) : own);
      const w = addWire(m, from, { node: id, port: { kind: 'fn' } });
      return typeof w === 'string' ? { error: w } : { id };
    }
    const [id, zoneBody] = addBlock(m, t, zone);
    this.standOn(m, p, id, feeds ? portLayer(this.layers, feeds.node, feeds.port) : layer ?? 0);
    const w = feeds && this.connect(m, { node: id, port: { kind: 'out' } }, feeds);
    return typeof w === 'string' ? { error: w } : { id, zoneBody };
  }

  // Puts a new block on a layer, but not below its zone.
  standOn(m: Machine, p: Presentation, id: NodeId, layer: number) {
    const n = m.nodes.find((x) => x.id === id);
    if (n && choosesLayer(n)) p.layers[id] = Math.max(layer, layerOf(this.layers, n.zone));
  }

  // Fixed statement terraces alone don't give a player a reason to lift a block.
  get hasLayerWork() {
    return !this.flat && this.machine.nodes.some(n => !n.locked && (layerOf(this.layers, n.id) > 0 ||
      !!this.analysis.sockets.get(n.id)?.some(({ socket, missing, wire }) =>
        portLayer(this.layers, n.id, socket) > 0 && !isAbstracted(n, socket) && (missing || wire !== undefined))));
  }
  canShiftLayer = (id: NodeId) => !this.flat && this.machine.nodes.some((n: Node) => n.id === id && choosesLayer(n));
  // Raises or lowers a block with everything docked to it.
  shiftLayer = (id: NodeId, delta: -1 | 1) => this.edit((m, p) => shiftLayers(m, this.layers, p.layers, [id], delta));

  // Moves a part to `at` (its corner, in world coordinates) in `zone`, on its relative layer `relLayer`.
  drop(id: NodeId, zone: NodeId, at: Pt, relLayer: number) {
    return this.edit((m, p) => {
      const refusal = this.movePlacement(m, p, id, zone, relLayer);
      if (refusal) return refusal;
      this.placed = this.placementAt(id, zone, at, 'corner');
      p.moved[id] = true;
    });
  }
  private movePlacement(m: Machine, p: Presentation, id: NodeId, zone: NodeId, relative: number) {
    const n = m.nodes.find(x => x.id === id);
    if (!n || !('zone' in n) || !this.fullScene.byId.has(zone)) return 'This part cannot move';
    if (this.isFixed(id)) return 'The target is fixed';
    const refusal = n.zone === zone ? undefined : moveNode(m, id, zone);
    if (refusal) return refusal;
    const delta = layerOf(this.layers, zone) + relative - layerOf(this.layers, id);
    if (delta) return shiftLayers(m, this.layers, p.layers, [id], delta);
  }
  // A block with nothing wired stands where it was let go, so a first wire to a
  // higher layer takes it up there.
  private lift(chosen: ChosenLayers, from: End<Outlet>, to: End<Socket>): string | undefined {
    if (from.port.kind !== 'out' || !this.canShiftLayer(from.node)
      || this.machine.wires.some(w => w.from.node === from.node || w.to.node === from.node)) return;
    const delta = portLayer(this.layers, to.node, to.port) - portLayer(this.layers, from.node, from.port);
    const given = this.analysis.outlets.get(from.node)?.find(o => samePort(o.outlet, from.port))?.type;
    const wanted = this.analysis.sockets.get(to.node)?.find(s => samePort(s.socket, to.port))?.expected;
    if (!(delta > 0 && given && wanted && this.analysis.metas.mayUnify([given, wanted]))) return;
    const refusal = shiftLayers(this.machine, this.layers, chosen, [from.node], delta);
    return refusal && `This block cannot be lifted to layer ${portLayer(this.layers, to.node, to.port)} to reach that input: ${refusal.charAt(0).toLowerCase()}${refusal.slice(1)}`;
  }
  wire = (from: End<Outlet>, to: End<Socket>) => this.edit((m, p) => {
    const refusal = this.lift(p.layers, from, to);
    if (refusal) return refusal;
    const w = this.connect(m, from, to);
    return typeof w === 'string' ? w : undefined;
  });
  move = (id: NodeId, zone: NodeId) => this.edit((m) => moveNode(m, id, zone));
  remove = (sel: { kind: 'node' | 'wire'; id: string }) => this.edit((m) => (sel.kind === 'node' ? removeNode(m, sel.id) : removeWire(m, sel.id)));
  get analysis() { return this.result.machines.at(-1)!.analysis; }

  canBlueprint(id: NodeId) {
    const n = this.machine.nodes.find((x) => x.id === id);
    if (!this.job.allows.blueprint || !n || isLocked(n) || !canBlueprint(n)) return false;
    // A value without inputs, such as a number, has nothing to take.
    return n.kind !== 'const' || !!n.blueprint || !!this.analysis.sockets.get(id)?.some((s) => canCap(n, s.socket));
  }
  blueprint = (node: NodeId) => this.edit((m) => this.canBlueprint(node) ? toggleBlueprint(m, node, this.analysis) : 'Make blueprint is not available');
  cap = (node: NodeId, socket: Socket) => this.edit((m) => this.canBlueprint(node) ? toggleCap(m, node, socket) : 'Make blueprint is not available');

  canAddPort(id: NodeId) {
    const n = this.machine.nodes.find((x) => x.id === id);
    return !!n && !isLocked(n) && (n.kind === 'lambda' || n.kind === 'pi') && !!this.job.allows[n.kind];
  }
  // Why a blueprinted λ zone, whose inputs are part of its type, cannot take
  // another: the board with one more has a type conflict it does not have now.
  addPortRefusal(id: NodeId): string | undefined {
    const n = this.machine.nodes.find((x) => x.id === id);
    if (n?.kind !== 'lambda' || !n.blueprint || !this.canAddPort(id)) return;
    let known = this.portRefusals.get(this.result);
    if (!known) this.portRefusals.set(this.result, known = new Map());
    if (!known.has(id)) {
      const trial = structuredClone(this.machine);
      addPort(trial, id);
      const place = (e: ElabError) => JSON.stringify(e.at);
      const now = new Set(this.analysis.errors.filter(e => !isGapError(e)).map(place));
      const broken = this.checkMachine(trial).machines.at(-1)!.analysis.errors.find(e => !isGapError(e) && !now.has(place(e)));
      const type = this.analysis.outlets.get(id)?.find(o => o.outlet.kind === 'out')?.type;
      known.set(id, broken && (type
        ? `This zone’s type is fixed as ${this.analysis.metas.show(type)}: another input would not fit`
        : 'Another input would not type-check'));
    }
    return known.get(id);
  }
  addPort = (zone: NodeId) => this.edit((m) => {
    if (!this.canAddPort(zone)) return 'This zone cannot take another input';
    const refused = this.addPortRefusal(zone);
    if (refused) return refused;
    const p = addPort(m, zone);
    return typeof p === 'string' ? p : undefined;
  });

  canApplyFunction(from: End<Outlet>) {
    const type = this.analysis.outlets.get(from.node)?.find((o) => samePort(o.outlet, from.port))?.type;
    return !!this.job.allows.build && !!type && this.analysis.metas.whnf(type).tag === 'pi';
  }
  applyFunction(from: End<Outlet>, zone: NodeId, center: Pt, layer?: number | null): NodeId | undefined {
    let id: NodeId | undefined;
    const refusal = this.edit((m, p) => {
      const made = this.addPlacement(m, p, { kind: 'build-from', from }, zone, layer);
      if ('error' in made) return made.error;
      id = made.id;
      this.placed = this.placementAt(id, zone, center, 'center');
      p.moved[id] = true;
    });
    return refusal ? undefined : id;
  }

  buildSteps(id: NodeId) {
    const n = this.machine.nodes.find((x) => x.id === id);
    if (!this.job.allows.build || n?.kind !== 'build' || isLocked(n)) return;
    const app = this.analysis.applications.get(id);
    const count = app?.count ?? (this.machine.wires.some(w => w.to.node === id && w.to.port.kind === 'fn') ? 0 : provisionalArgs(n));
    const more = app?.more ?? false;
    if (!more && count <= 1) return;
    const last = { kind: 'arg', index: count - 1 } as const;
    const less = count > 1 && !n.blueprint?.abstract.some(a => samePort(a.socket, last)) &&
      !this.machine.wires.some(w => w.to.node === id && samePort(w.to.port, last));
    return { count, less, more };
  }
  stepBuild = (id: NodeId, delta: -1 | 1) => this.edit((m) => {
    const n = m.nodes.find(x => x.id === id), steps = this.buildSteps(id);
    if (n?.kind !== 'build' || !steps?.[delta < 0 ? 'less' : 'more']) return 'The number of inputs cannot change';
    n.applyCount = steps.count + delta;
  });

  // Whether the Number block `id` can step down or up, or undefined if it is no Number block.
  numberSteps(id: NodeId): { less: boolean; more: boolean } | undefined {
    const n = this.machine.nodes.find((x) => x.id === id);
    if (!this.job.allows.numerals || n?.kind !== 'const' || isLocked(n) || !numeral(n.name)) return;
    return { less: n.name !== '0', more: true };
  }
  stepNumber = (id: NodeId, delta: -1 | 1) => this.edit(m => this.job.allows.numerals
    ? stepNumber(m, id, delta) : 'This number cannot change');
  removePort = (zone: NodeId, port: PortId) => this.edit((m) => removePort(m, zone, port));
  editParameter = (zone: NodeId, port: PortId, name: string, bound?: boolean) => this.edit(m => {
    const refused = renamePort(m, zone, port, name);
    if (refused || bound === undefined) return refused;
    const n = m.nodes.find(n => n.id === zone)!;
    const gap = { kind: 'gap' as const, port };
    if (n.kind !== 'lambda' || !n.blueprint || !this.canBlueprint(zone)) return 'This is not an input of a function';
    if (bound === isAbstracted(n, gap)) return;
    if (!bound && n.blueprint.abstract.length === 1) return 'This is the function’s last input';
    return toggleCap(m, zone, gap);
  });
  // Applies a hint on the layers its wires need. Returns the block it placed.
  applyHint(step: HintEdit): NodeId | undefined {
    let placed: NodeId | undefined;
    const refused = this.edit(this.hintEdit(step, id => placed = id));
    return refused ? undefined : placed;
  }

  // Where applying a hint's block step would leave the block, and the zones
  // that grow to take it. The box ends above the job's output, which moves out
  // of the block's way only once the step is applied.
  hintLanding(step: HintEdit): Aim {
    let id: NodeId | undefined;
    this.placed = undefined;
    const checked = this.checkEdit(this.hintEdit(step, made => id = made));
    const placed = this.placed as Placed | undefined;
    this.placed = undefined;
    if (typeof checked === 'string' || !id) return {};
    const { copy: { machine, presentation }, result, layers } = checked;
    const { analysis } = result.machines.at(-1)!;
    const ctx = context(readParts(machine, analysis, result.core, [], layers, this.flat, this.zoneNames, this.shift.declaredNames(this.i)), presentation, machine.wires);
    const aim = this.previewBox(ctx, rootOf(machine)!.id, id, placed);
    const box = aim.box!, out = plugOf(this.fullScene.byId.get(rootOf(machine)!.id), 'socket', portKey({ kind: 'result' }));
    if (out?.pill) {
      const gap = 8 * (out.unit ?? 1), { x, w } = out.pill, top = Math.min(out.pill.y, out.at.y) - gap;
      if (box.x < x + w + gap && box.x + box.w > x - gap && box.y < top) box.h = Math.min(box.h, top - box.y);
    }
    return aim;
  }

  private hintEdit(step: HintEdit, made: (id: NodeId) => void): Edit {
    return (m, p) => {
      const { layers } = this;
      if (step.kind === 'number' && !this.job.allows.numerals) return 'This number cannot change';
      if (step.kind === 'wire' && step.from.port.kind === 'out') {
        const delta = portLayer(layers, step.to.node, step.to.port) - portLayer(layers, step.from.node, step.from.port);
        const stuck = delta ? shiftLayers(m, layers, p.layers, [step.from.node], delta) : undefined;
        if (stuck) return stuck;
      }
      const done = applyJobHint(m, step);
      const { placed } = done;
      if (placed) made(placed);
      if (placed && step.kind === 'block' && step.feeds) {
        const { node, port } = step.feeds;
        this.standOn(m, p, placed, portLayer(layers, node, port));
        const socket = plugOf(this.fullScene.byId.get(node), 'socket', portKey(port));
        if (socket) this.placed = this.placementAt(placed, step.zone, socket.at, 'above');
      }
      return done.error;
    };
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

  // An earlier board is routed afresh, not around what has since gone.
  private rewind(board: Board) {
    const kept = this.openingRoutes;
    this.routes = kept?.layout === JSON.stringify([this.jobId, board]) ? kept.routes.copy() : new Routes();
    this.board = board; this.recompute(); this.save();
  }

  undo(): boolean {
    const board = this.history.undo();
    if (!board) return false;
    this.rewind(board);
    return true;
  }
  redo(): boolean {
    const board = this.history.redo();
    if (!board) return false;
    this.rewind(board);
    return true;
  }

  // The Lean for the board, or why there is none.
  lean(): { text: string; ok: boolean } {
    const { verdict, problems: errors } = this.result.machines.at(-1)!;
    if (verdict.lean) return { text: this.result.lean, ok: true };
    if (this.result.draftLean) return { text: this.result.draftLean, ok: false };
    const faults = [...new Set(errors.filter(e => !isGapError(e)).map(e => e.message))];
    const notes = faults.length ? ['-- This board has errors:', ...faults.flatMap(text => text.split('\n').map(line => `-- ${line}`))] : ['-- Board unfinished'];
    if (this.result.rejectedLean) notes.push('', this.result.rejectedLean);
    return { text: notes.join('\n'), ok: false };
  }
}

export const loadShifts = (chapters: Chapter[]) => chapters.map((c) => new Shift(c));

export type Job = [chapter: number, index: number];
export interface ShiftSource { readonly outline: readonly ChapterOutline[]; shift(c: number): Shift | undefined }
// Shifts already built, all at hand.
export const shiftSource = (shifts: Shift[]): ShiftSource => ({ outline: shifts.map(s => outlineOf(s.chapter)), shift: c => shifts[c] });
