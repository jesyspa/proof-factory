// The game: the job being played, its machine, and everything computed from
// it. No DOM here; the interaction code calls these and redraws.
import { CONTAINER_KINDS } from '../../campaign/container-implementations.mjs';
import type { ContainerKind } from '../../campaign/container-implementations.mjs';
import type { Chapter, Starter } from '../../campaign/schema.mjs';
import { numeral } from '../../core/notation.mjs';
import { addBlock, addPort, addWire, canBlueprint, connectionFault, isLocked, moveNode, removeNode, removePort, removeWire, renamePort, syncArms, toggleBlueprint, toggleCap } from '../edit.ts';
import type { Template } from '../edit.ts';
import { isGapError } from '../elaborate.ts';
import type { ElabError } from '../elaborate.ts';
import type { End, Machine, Node, NodeId, Outlet, PortId, Socket, Wire } from '../graph.ts';
import { endKey, isAbstracted, outletScope, portKey, rootOf, samePort, socketScope, zonesBetween } from '../graph.ts';
import { makeBoard } from './board.ts';
import type { Board, Presentation, Pt, Size } from './board.ts';
import { assignDecks, choosesDeck, deckFaults, deckOf, portDeck, shiftDecks, uphillLoops, wireFault } from './decks.ts';
import type { ChosenDecks, Decks } from './decks.ts';
import { chainBelow, dockedWith, repairDocks, setDocked } from './docking.ts';
import { rise } from './project.ts';
import { Shift } from '../level.ts';
import type { WorkspaceResult } from '../workspace.ts';
import { buildScene } from './layout.ts';
import type { Scene } from './layout.ts';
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
type EditPlacement = { dragging?: ReadonlySet<NodeId>; localZone?: NodeId };

export class Game {
  shifts: Shift[];
  c = 0;
  i = 0;
  private board!: Board;
  result!: WorkspaceResult;
  problems!: ElabError[]; // the checker's and the decks'
  scene!: Scene;
  decks!: Decks; // every block's and port's deck; the mechanics read these, never the scene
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

  // `decks` takes the decks the job gives its loose starting blocks.
  start(decks: ChosenDecks = {}): Machine {
    const m = this.shift.machine(this.i);
    const root = rootOf(m)!;
    const blocks = this.job.startingBlocks ?? [];
    const used = blocks.some(({ kind }) => kind === 'map' || kind === 'bind') ? zonesInReference(this.shift, this.i) : new Map<ContainerKind, string[]>();
    for (const b of blocks) {
      const [id] = addBlock(m, startTemplate(this.shift, this.i, b, used), root.id);
      if (b.level) decks[id] = b.level;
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
      const decks: ChosenDecks = {};
      this.board = makeBoard(this.start(decks));
      Object.assign(this.presentation.decks, decks);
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
    decks = assignDecks(board.machine, result.machines.at(-1)!.analysis, board.presentation.decks),
    options: EditPlacement & { previous?: Scene; resizing?: boolean } = {}) {
    const { previous, resizing } = options;
    const { machine, presentation } = board;
    const { analysis, problems, verdict } = result.machines.at(-1)!;
    const { pins, docks, decks: chosen, anchors, sizes } = presentation;
    const live = new Set(machine.nodes.map(n => n.id));
    for (const map of [pins, anchors, sizes]) for (const id of Object.keys(map)) if (!live.has(id)) delete map[id];
    repairDocks(machine, docks);
    // A wire can stay even when its plugs can no longer form a joint.
    for (const { id, from, to } of machine.wires) if (docks[id] && portDeck(decks, from.node, from.port) !== portDeck(decks, to.node, to.port)) delete docks[id];
    const choosing = new Set(machine.nodes.filter(choosesDeck).map(n => n.id));
    for (const id of Object.keys(chosen)) if (!choosing.has(id)) delete chosen[id];
    for (const id of choosing) chosen[id] = deckOf(decks, id);
    const faults = deckFaults(machine, decks, !!verdict.definition);
    const diagnostics = [...problems, ...faults];
    const scene = buildScene(machine, analysis, result.core, diagnostics, presentation, decks, options);
    if (scene.refusedDrop || (resizing && scene.nodes.some(v => {
      const old = previous?.byId.get(v.id);
      return old && (Math.abs(old.x - v.x) > 1e-6 || Math.abs(old.y - v.y) > 1e-6);
    }))) return 'No clear space here';
    presentation.flowWidth = scene.flowWidth;
    for (const v of scene.nodes) {
      const n = v.node;
      const parent = scene.byId.get(n.kind === 'machine' ? n.id : n.kind === 'arm' ? n.match : n.zone)!;
      const resultX = v.right.find(r => r.key === 'result')?.at.x;
      anchors[v.id] = {
        ...anchors[v.id], parent: parent.id, x: v.x - parent.x, y: v.y - parent.y,
        support: Math.max(0, v.deck - parent.deck - v.lift),
        ...(v.isZone ? { minW: v.w, minH: v.h } : {}),
        ...(resultX === undefined ? {} : { resultX: resultX - v.x }),
      };
    }
    this.board = board;
    this.result = result;
    this.problems = diagnostics;
    this.scene = scene;
    this.decks = decks;
    this.solved = !faults.length && this.shift.solved(this.i, result);
    if (this.solved) this.store.win(this.jobId);
  }

  private wireDeckRefusal(machine: Machine, analysis: Game['analysis'], decks: Decks, added: readonly Wire[]) {
    if (!added.length) return;
    const loops = uphillLoops(machine, analysis);
    if (loops.size) {
      const existing = uphillLoops(this.machine, this.analysis);
      if ([...loops].some(rise => !existing.has(rise))) return 'This wire would create an uphill loop';
    }
    for (const w of added) {
      const fault = wireFault(decks, w);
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
    const decks = assignDecks(trial, analysis, this.presentation.decks);
    if (!this.wireDeckRefusal(trial, analysis, decks, [wire])) return { trial, wire, analysis, problems, core: result.core, decks };
  }

  wireFits(from: End<Outlet>, to: End<Socket>): boolean {
    return !!this.wireTrial(from, to);
  }

  previewResult(from: End<Outlet>, to: End<Socket>) {
    if (to.port.kind !== 'result' && to.port.kind !== 'resultType') return;
    const fit = this.wireTrial(from, to);
    if (!fit) return;
    const { trial, wire, analysis, problems, core, decks } = fit;
    const docks = { ...this.presentation.docks };
    const old = this.machine.wires.find(w => endKey(w.to) === endKey(to));
    if (old) delete docks[old.id];
    const scene = buildScene(trial, analysis, core, problems, { ...this.presentation, docks }, decks,
      { previous: this.scene, localZone: to.node });
    if (!scene.refusedDrop) return scene.wires.find(w => w.wire.id === wire.id)?.path;
  }

  save() {
    this.store.saveBoard(this.jobId, this.board);
    this.store.visit(this.jobId);
  }

  // Runs an edit on a copy. A refusal leaves everything as it was.
  edit(fn: (m: Machine, p: Presentation) => string | undefined | void, placement?: EditPlacement): string | undefined {
    const copy = structuredClone(this.board);
    const refused = fn(copy.machine, copy.presentation);
    this.message = typeof refused === 'string' ? refused : '';
    if (typeof refused === 'string') return refused;
    const before = new Set(this.machine.wires.map(connectionKey));
    const added = copy.machine.wires.filter(w => !before.has(connectionKey(w)));
    const fault = connectionFault(copy.machine, added);
    if (fault) return this.message = fault;
    const result = this.checkMachine(copy.machine);
    const { analysis } = result.machines.at(-1)!;
    const decks = assignDecks(copy.machine, analysis, copy.presentation.decks);
    const remaining = new Set(copy.machine.wires);
    const deckFault = this.wireDeckRefusal(copy.machine, analysis, decks, added.filter(w => remaining.has(w)));
    if (deckFault) return this.message = deckFault;
    const noSpace = this.recompute(copy, result, decks, { ...placement, previous: this.scene });
    if (noSpace) return this.message = noSpace;
    this.history.push(this.board);
    this.save();
    return undefined;
  }

  canResize = (id: NodeId) => {
    const v = this.scene.byId.get(id);
    return v?.kind === 'machine' || (v?.kind === 'lambda' && !v.locked);
  };

  resize(id: NodeId, requested: Size) {
    const v = this.scene.byId.get(id);
    if (!v?.minSize || !this.canResize(id) || !Number.isFinite(requested.w) || !Number.isFinite(requested.h)) return;
    const w = Math.max(v.minSize.w, requested.w), h = Math.max(v.minSize.h, requested.h);
    this.message = '';
    if (w === v.w && h === v.h) return;
    const p = structuredClone(this.presentation);
    p.sizes[id] = { w, h };
    // Replace the settled bounds of this room only. Its children and the
    // surrounding floor still reserve their established places.
    if (w !== v.w) delete p.anchors[id].minW;
    if (h !== v.h) delete p.anchors[id].minH;
    const refusal = this.recompute({ machine: this.machine, presentation: p }, this.result, this.decks, { previous: this.scene, resizing: true });
    if (refusal) { this.message = refusal; return; }
    this.history.push(this.board);
    this.save();
  }

  private sameDeck(w: Wire) {
    return portDeck(this.decks, w.from.node, w.from.port) === portDeck(this.decks, w.to.node, w.to.port);
  }

  // A pin is a place on the floor: a block drawn at `at` stands lower in the picture the higher its deck.
  private pin(p: Presentation, id: NodeId, zone: NodeId, at: Pt, deck = p.decks[id] ?? 0) {
    const parent = this.scene.byId.get(zone)!;
    p.pins[id] = { x: at.x - parent.x, y: at.y - parent.y + rise(Math.max(0, deck - parent.deck)) };
  }

  private connect(m: Machine, p: Presentation, from: End<Outlet>, to: End<Socket>) {
    // A replacement wire can reuse the old ID without inheriting its seam.
    const old = m.wires.find(w => endKey(w.to) === endKey(to));
    if (old) delete p.docks[old.id];
    return addWire(m, from, to);
  }

  // Places a block on the deck of the socket it feeds, else on `deck`, else on its zone's floor.
  place = (t: Template, zone: NodeId, at?: Pt, { deck, feeds }: { deck?: number | null; feeds?: End<Socket> } = {}) => this.edit((m, p) => {
    const [id] = addBlock(m, t, zone);
    this.standOn(m, p, id, feeds ? portDeck(this.decks, feeds.node, feeds.port) : deck ?? 0);
    if (at) this.pin(p, id, zone, at);
    if (!feeds) return;
    const w = this.connect(m, p, { node: id, port: { kind: 'out' } }, feeds);
    return typeof w === 'string' ? w : undefined;
  }, { localZone: zone });

  // Puts a new block on a deck, but not below its zone.
  standOn(m: Machine, p: Presentation, id: NodeId, deck: number) {
    const n = m.nodes.find((x) => x.id === id);
    if (n && choosesDeck(n)) p.decks[id] = Math.max(deck, deckOf(this.decks, n.zone));
  }

  // Fixed statement terraces alone don't give a player a reason to lift a block.
  get hasDeckWork() {
    return !!this.job.highlights?.includes('up') || this.machine.nodes.some(n => !n.locked && (deckOf(this.decks, n.id) > 0 ||
      !!this.analysis.sockets.get(n.id)?.some(({ socket, missing, wire }) =>
        portDeck(this.decks, n.id, socket) > 0 && !isAbstracted(n, socket) && (missing || wire !== undefined))));
  }
  canShiftDeck = (id: NodeId) => this.machine.nodes.some((n: Node) => n.id === id && choosesDeck(n));
  // Raises or lowers a block with everything docked to it.
  shiftDeck = (id: NodeId, delta: -1 | 1) => this.edit((m, p) => shiftDecks(m, this.decks, p.decks, dockedWith(m, p.docks, id), delta));

  drop(id: NodeId, zone: NodeId, delta: Pt, joint?: Wire, raise = 0) {
    const chain = chainBelow(this.machine, this.presentation.docks, id);
    return this.edit((m, p) => {
      // A zone on a higher deck lifts what is dropped in it.
      const { decks } = this;
      const shift = Math.max(raise, deckOf(decks, zone) - Math.min(...chain.map(k => deckOf(decks, k))));
      // Breaking a seam keeps the proof wire and the upstream block in place.
      for (const w of m.wires) if (p.docks[w.id] === true && w.to.node === id) delete p.docks[w.id];
      for (const k of chain) {
        const refusal = moveNode(m, k, zone);
        if (refusal) return refusal;
        const at = this.scene.byId.get(k)!;
        this.pin(p, k, zone, { x: at.x + delta.x, y: at.y + delta.y - rise(raise) }, at.deck + shift);
      }
      const stuck = shift ? shiftDecks(m, decks, p.decks, chain, shift) : undefined;
      if (stuck) return stuck;
      if (!joint) return;
      const existing = m.wires.find(w => w.from.node === joint.from.node && w.from.port.kind === 'out' && w.to.node === joint.to.node && samePort(w.to.port, joint.to.port));
      const wire = existing ?? this.connect(m, p, joint.from, joint.to);
      if (typeof wire === 'string') return wire;
      return setDocked(m, p.docks, wire.id, true);
    }, { dragging: new Set(chain), localZone: zone });
  }
  wire = (from: End<Outlet>, to: End<Socket>) => {
    const target = this.scene.byId.get(to.node)?.node;
    return this.edit((m, p) => {
      const w = this.connect(m, p, from, to);
      return typeof w === 'string' ? w : undefined;
    }, { localZone: target && socketScope(target, to.port) });
  };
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
  applyFunction(from: End<Outlet>, zone: NodeId, at: Pt, deck?: number | null): NodeId | undefined {
    let id: NodeId | undefined;
    const refusal = this.edit((m, p) => {
      if (!this.canApplyFunction(from)) return 'This outlet does not offer a function';
      const nodes = new Map(m.nodes.map((n) => [n.id, n]));
      const target = nodes.get(zone);
      if (target?.kind !== 'machine' && isLocked(target)) return 'The statement is fixed';
      if (!zonesBetween(nodes, zone, outletScope(nodes, nodes.get(from.node)!, from.port))) return 'The source is not visible here';
      [id] = addBlock(m, { kind: 'build' }, zone);
      // An input can feed any deck up to its own; another outlet only its own.
      const own = portDeck(this.decks, from.node, from.port);
      this.standOn(m, p, id, from.port.kind === 'port' ? Math.min(own, deck ?? own) : own);
      this.pin(p, id, zone, at);
      const w = addWire(m, from, { node: id, port: { kind: 'fn' } });
      if (typeof w === 'string') return w;
    }, { localZone: zone });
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
  }, { localZone: zone });
  dock = (id: string) => this.edit((m, p) => {
    const w = m.wires.find(w => w.id === id);
    const on = p.docks[id] !== true;
    if (w && on && !this.sameDeck(w)) return 'These plugs are on different decks';
    return setDocked(m, p.docks, id, on);
  });
  // Applies a hint on the decks its wires need. Returns the block it placed.
  applyHint(step: HintEdit): NodeId | undefined {
    let placed: NodeId | undefined;
    const refused = this.edit((m, p) => {
      const { decks } = this;
      if (step.kind === 'wire' && step.from.port.kind === 'out') {
        const delta = portDeck(decks, step.to.node, step.to.port) - portDeck(decks, step.from.node, step.from.port);
        const stuck = delta ? shiftDecks(m, decks, p.decks, dockedWith(m, p.docks, step.from.node), delta) : undefined;
        if (stuck) return stuck;
      }
      const done = applyJobHint(m, step);
      placed = done.placed;
      if (placed) {
        delete p.pins[placed];
        if (step.kind === 'block' && step.feeds) this.standOn(m, p, placed, portDeck(decks, step.feeds.node, step.feeds.port));
      }
      return done.error;
    });
    return refused ? undefined : placed;
  }
  arrange() {
    const p = structuredClone(this.presentation);
    p.pins = {}; p.anchors = {}; delete p.flowWidth;
    this.message = '';
    this.recompute({ machine: this.machine, presentation: p }, this.result, this.decks);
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
