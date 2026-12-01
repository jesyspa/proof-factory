// The game: the job being played, its machine, and everything computed from
// it. No DOM here; the interaction code calls these and redraws.
import type { Chapter } from '../../campaign/elaborate.mjs';
import { addBlock, addPort, addWire, moveNode, removeNode, removePort, removeWire, renamePort, syncArms, toggleBlueprint } from '../edit.ts';
import type { Template } from '../edit.ts';
import type { End, Machine, NodeId, Outlet, PortId, Socket } from '../graph.ts';
import { rootOf } from '../graph.ts';
import { repairDocks, setDocked } from './docking.ts';
import { Shift } from '../level.ts';
import type { WorkspaceResult } from '../workspace.ts';
import { buildScene } from './layout.ts';
import type { Scene } from './layout.ts';
import { History } from './history.ts';

export interface Progress { solved: Record<string, boolean>; current: [number, number] }

export interface Storage { getItem(k: string): string | null; setItem(k: string, v: string): void }

// The block a campaign's starting-block kind names.
// A starting map or bind zone takes the family the job's reference solution
// uses at that place: the k-th starting zone of a kind gets the k-th
// implementation of that kind in the reference.
function startTemplate(shift: Shift, i: number, b: { kind: string; name?: string }, used: Map<string, string[]>): Template | undefined {
  switch (b.kind) {
    case 'const': return b.name ? { kind: 'const', name: b.name } : undefined;
    case 'built': return { kind: 'build' };
    case 'match': case 'self': case 'lambda': return { kind: b.kind };
    case 'map': case 'bind': {
      const impls = shift.zones[i][b.kind] ?? [];
      const name = used.get(b.kind)?.shift();
      const impl = impls.find((x) => x.name === name) ?? impls[0];
      return impl && { kind: b.kind, impl };
    }
    default: return undefined;
  }
}

function zonesInReference(shift: Shift, i: number): Map<string, string[]> {
  const used = new Map<string, string[]>();
  const kinds = Object.entries(shift.zones[i]);
  if (!kinds.length) return used;
  for (const n of shift.machine(i, { solution: true }).nodes) {
    if (n.kind !== 'const') continue;
    for (const [kind, impls] of kinds) if (impls!.some((x) => x.name === n.name)) used.set(kind, [...(used.get(kind) ?? []), n.name]);
  }
  return used;
}

export class Game {
  shifts: Shift[];
  c = 0;
  i = 0;
  machine!: Machine;
  result!: WorkspaceResult;
  scene!: Scene;
  solved = false;
  history!: History<Machine>;
  message = '';
  progress: Progress = { solved: {}, current: [0, 0] };

  private storage: Storage | null;
  private id: string;

  constructor(shifts: Shift[], storage: Storage | null = null, id = 'main') {
    this.shifts = shifts;
    this.storage = storage;
    this.id = id;
    try { const p = JSON.parse(storage?.getItem(this.key('progress')) ?? 'null'); if (p) this.progress = p; } catch { /* a fresh start */ }
    this.open(...this.progress.current);
  }

  private key = (k: string) => `proving-with-pipes-next:${this.id}:${k}`;
  get shift() { return this.shifts[this.c]; }
  get job() { return this.shift.level(this.i); }
  jobKey = (c = this.c, i = this.i) => `${c}:${i}`;
  isSolved = (c: number, i: number) => !!this.progress.solved[this.jobKey(c, i)];

  start(): Machine {
    const m = this.shift.machine(this.i);
    const root = rootOf(m)!;
    const blocks = ((this.job as unknown as { startingBlocks?: { kind: string; name?: string }[] }).startingBlocks) ?? [];
    const used = zonesInReference(this.shift, this.i);
    for (const b of blocks) { const t = startTemplate(this.shift, this.i, b, used); if (t) addBlock(m, t, root.id); }
    return m;
  }

  open(c: number, i: number, fresh = false) {
    if (c >= this.shifts.length || i >= this.shifts[c].length) { c = 0; i = 0; }
    this.c = c; this.i = i;
    let saved: Machine | undefined;
    try { saved = fresh ? undefined : JSON.parse(this.storage?.getItem(this.key(`m:${c}:${i}`)) ?? 'null') ?? undefined; } catch { /* ignore */ }
    this.machine = saved ?? this.start();
    this.history = new History(this.machine);
    this.message = '';
    this.progress.current = [c, i];
    this.recompute();
    this.save();
  }

  load(machine: Machine) {
    this.machine = machine;
    this.history = new History(machine);
    this.recompute();
  }

  recompute() {
    for (let round = 0; ; round++) {
      this.result = this.shift.check(this.i, this.machine);
      const elab = this.result.machines.at(-1)!.elaboration;
      if (round < 4 && syncArms(this.result.core, this.machine, elab)) continue;
      this.scene = buildScene(this.machine, elab, this.result.core);
      break;
    }
    this.solved = this.shift.solved(this.i, this.result);
    if (this.solved && !this.progress.solved[this.jobKey()]) { this.progress.solved[this.jobKey()] = true; }
  }

  save() {
    if (!this.storage) return;
    this.storage.setItem(this.key('progress'), JSON.stringify(this.progress));
    this.storage.setItem(this.key(`m:${this.c}:${this.i}`), JSON.stringify(this.machine));
  }

  // Runs an edit on a copy. A refusal leaves everything as it was.
  edit(fn: (m: Machine) => string | undefined | void): string | undefined {
    const copy = structuredClone(this.machine);
    const refused = fn(copy);
    if (typeof refused !== 'string') repairDocks(copy);
    this.message = typeof refused === 'string' ? refused : '';
    if (typeof refused === 'string') return refused;
    this.machine = copy;
    this.recompute();
    this.history.push(this.machine);
    this.save();
    return undefined;
  }

  place = (t: Template, zone: NodeId) => this.edit((m) => { addBlock(m, t, zone); });
  wire = (from: End<Outlet>, to: End<Socket>) => this.edit((m) => { const w = addWire(m, from, to); return typeof w === 'string' ? w : undefined; });
  move = (id: NodeId, zone: NodeId) => this.edit((m) => moveNode(m, id, zone));
  remove = (sel: { kind: 'node' | 'wire'; id: string }) => this.edit((m) => (sel.kind === 'node' ? removeNode(m, sel.id) : removeWire(m, sel.id)));
  blueprint = (node: NodeId, socket: Socket) => this.edit((m) => toggleBlueprint(m, node, socket));
  addPort = (zone: NodeId) => this.edit((m) => { const p = addPort(m, zone); return typeof p === 'string' ? p : undefined; });
  removePort = (zone: NodeId, port: PortId) => this.edit((m) => removePort(m, zone, port));
  rename = (zone: NodeId, port: PortId, name: string) => this.edit((m) => renamePort(m, zone, port, name));
  dock = (wire: string) => this.edit((m) => setDocked(m, wire, !m.wires.find((w) => w.id === wire)?.docked));
  restart = () => { this.open(this.c, this.i, true); };

  undo(): boolean {
    const m = this.history.undo();
    if (!m) return false;
    this.machine = m; this.recompute(); this.save();
    return true;
  }
  redo(): boolean {
    const m = this.history.redo();
    if (!m) return false;
    this.machine = m; this.recompute(); this.save();
    return true;
  }

  // The Lean for the machine, or why there is none.
  lean(): { text: string; ok: boolean } {
    const last = this.result.machines.at(-1)!;
    const errors = last.elaboration.errors;
    if (last.lean) return { text: this.result.lean, ok: true };
    if (errors.length) return { text: `-- This machine has errors:\n${errors.map((e) => `-- ${e.message}`).join('\n')}\n${this.result.rejectedLean ?? ''}`, ok: false };
    return { text: '-- This machine is not finished: some inputs are not wired yet.', ok: false };
  }
}

export const loadShifts = (chapters: Chapter[]) => chapters.map((c) => new Shift(c));
