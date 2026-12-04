import { isZone, parentZone } from '../graph.ts';
import type { Machine, Node, NodeId, Outlet, Socket, Wire, ZonePort } from '../graph.ts';
import type { Board, Docks, Presentation } from './board.ts';
import { MAX_DECK } from './decks.ts';
import type { ChosenDecks } from './decks.ts';
import { legacyOrder } from './legacy-order.ts';

export type JobId = readonly [topic: string, level: string];
type StoredWire = Wire & { docked?: boolean };
type StoredMachine = Omit<Machine, 'wires'> & { wires: StoredWire[]; pins?: Presentation['pins'] };
export interface Storage { getItem(key: string): string | null; setItem(key: string, value: string): void }

const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === 'string';
const natural = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const flag = (v: unknown) => v === undefined || typeof v === 'boolean';
const jobId = (v: unknown): v is JobId => Array.isArray(v) && v.length === 2 && v.every(text);
const keyOf = (job: JobId) => JSON.stringify(job);

const socket = (v: unknown): v is Socket => {
  if (!record(v)) return false;
  switch (v.kind) {
    case 'arg': case 'index': return natural(v.index);
    case 'type': case 'gap': return text(v.port);
    case 'fn': case 'domain': case 'codomain': case 'scrutinee': case 'motive': case 'result': case 'resultType': return true;
    default: return false;
  }
};
const outlet = (v: unknown): v is Outlet => record(v) && (v.kind === 'out' || (v.kind === 'port' && text(v.port)));
const zonePort = (v: unknown): v is ZonePort => record(v) && text(v.id) && text(v.name);
const uniqueIds = (v: readonly { id: string }[]) => new Set(v.map(({ id }) => id)).size === v.length;
const ports = (v: unknown) => Array.isArray(v) && v.every(zonePort) && uniqueIds(v);
const node = (v: unknown): v is Node => {
  if (!record(v) || !text(v.id) || !flag(v.locked)) return false;
  if (v.blueprint !== undefined && !(record(v.blueprint) && Array.isArray(v.blueprint.abstract) &&
      v.blueprint.abstract.every(a => record(a) && socket(a.socket) && text(a.name)))) return false;
  if (v.kind === 'machine') return ports(v.ports);
  if (v.kind === 'arm') return text(v.match) && text(v.ctor) && ports(v.ports);
  if (!text(v.zone)) return false;
  switch (v.kind) {
    case 'pi': case 'lambda': return ports(v.ports);
    case 'const': return text(v.name);
    case 'sort': return natural(v.level);
    case 'build': return v.applyCount === undefined || natural(v.applyCount);
    case 'match': case 'arrow': case 'self': return true;
    default: return false;
  }
};
const wire = (v: unknown): v is StoredWire => record(v) && text(v.id) && flag(v.locked) && flag(v.docked) &&
  record(v.from) && text(v.from.node) && outlet(v.from.port) && record(v.to) && text(v.to.node) && socket(v.to.port);

const pins = (v: unknown): v is Presentation['pins'] =>
  record(v) && Object.values(v).every(p => record(p) && Number.isFinite(p.x) && Number.isFinite(p.y));

const anchors = (v: unknown): v is Presentation['anchors'] => record(v) && Object.values(v).every(a =>
  record(a) && text(a.parent) && Number.isFinite(a.x) && Number.isFinite(a.y) && natural(a.support) && a.support <= MAX_DECK &&
  [a.minW, a.minH, a.resultX].every(n => n === undefined || (typeof n === 'number' && Number.isFinite(n) && n >= 0)));

const decks = (v: unknown): v is ChosenDecks => record(v) && Object.values(v).every(d => natural(d) && d <= MAX_DECK);

const docks = (v: unknown): v is Docks => record(v) && Object.values(v).every(on => on === true);

function storedMachine(v: unknown, level: string): v is StoredMachine {
  if (!record(v) || v.name !== level || !Array.isArray(v.nodes) || !v.nodes.every(node) || !uniqueIds(v.nodes) ||
      !Array.isArray(v.wires) || !v.wires.every(wire) || !uniqueIds(v.wires)) return false;
  if (v.pins !== undefined && !pins(v.pins)) return false;

  const roots = v.nodes.filter(n => n.kind === 'machine');
  if (roots.length !== 1) return false;
  const nodes = new Map(v.nodes.map(n => [n.id, n]));
  if (v.wires.some(w => !nodes.has(w.from.node) || !nodes.has(w.to.node))) return false;
  // Graph wires may form cycles. Zone nesting must always reach the root.
  const rooted = new Set([roots[0].id]);
  for (const n of v.nodes) {
    const path = new Set<NodeId>();
    let cursor = n;
    while (!rooted.has(cursor.id)) {
      if (path.has(cursor.id) || (cursor.kind === 'arm' && nodes.get(cursor.match)?.kind !== 'match')) return false;
      path.add(cursor.id);
      const parent = nodes.get(parentZone(nodes, cursor) ?? '');
      if (!parent || !isZone(parent)) return false;
      cursor = parent;
    }
    for (const id of path) rooted.add(id);
  }
  return true;
}

function decodeBoard(saved: unknown, level: string): Board | undefined {
  const split = record(saved) && 'machine' in saved;
  const graph = split ? saved.machine : saved;
  if (!storedMachine(graph, level)) return undefined;
  // Older boards stored their job's noInfer. The job's own rules apply instead.
  const { pins: oldPins, wires, noInfer: _noInfer, ...machine } = graph as StoredMachine & { noInfer?: unknown };
  const stored = split ? saved.presentation : {
    pins: oldPins ?? {}, docks: Object.fromEntries(wires.filter(w => w.docked).map(w => [w.id, true])),
  };
  // Boards saved without decks take the ones the rule gives.
  const chosen = record(stored) ? stored.decks ?? {} : {};
  if (!record(stored) || !pins(stored.pins) || !docks(stored.docks) || !decks(chosen)) return undefined;
  const { anchors: positions = {}, sizes = {}, flowWidth } = stored;
  if (!anchors(positions) || !record(sizes) || (flowWidth !== undefined && (!natural(flowWidth) || flowWidth < 1))) return undefined;
  const roomSizes = Object.fromEntries(Object.entries(sizes).flatMap(([id, s]) =>
    record(s) && typeof s.w === 'number' && Number.isFinite(s.w) && s.w > 0 &&
      typeof s.h === 'number' && Number.isFinite(s.h) && s.h > 0 ? [[id, { w: s.w, h: s.h }]] : []));
  // Rebuild only automatic placement when the layout changes. A single
  // hand-placed part, seam or requested size preserves the whole arrangement.
  const reflow = record(saved) && saved.layoutVersion === undefined &&
    [stored.pins, stored.docks, roomSizes].every(map => !Object.keys(map).length);
  return {
    machine: { ...machine, wires: wires.map(({ docked: _docked, ...wire }) => wire) },
    presentation: { pins: stored.pins, docks: stored.docks, decks: chosen, anchors: reflow ? {} : positions,
      sizes: roomSizes, flowWidth: reflow ? undefined : flowWidth },
  };
}

export class SaveStore {
  current?: JobId;
  private wins = new Map<string, JobId>();
  private legacy = new Map<string, JobId>();
  private legacyPositions = new Map<string, string>();
  private storage: Storage | null;
  private prefix: string;
  private legacyPrefix: string;

  constructor(storage: Storage | null, campaign: string) {
    this.storage = storage;
    this.prefix = `proving-with-pipes-next:v2:${JSON.stringify([campaign])}:`;
    this.legacyPrefix = `proving-with-pipes-next:${campaign}:`;
    legacyOrder.get(campaign)?.forEach(([topic, levels], c) => levels.split(' ').forEach((level, i) => {
      const job: JobId = [topic, level];
      this.legacy.set(`${c}:${i}`, job);
      this.legacyPositions.set(keyOf(job), `${c}:${i}`);
    }));

    const saved = this.read(`${this.prefix}progress`);
    if (saved === undefined && this.legacy.size) {
      const old = this.read(`${this.legacyPrefix}progress`);
      if (!record(old)) return;
      const cur = old.current;
      if (Array.isArray(cur) && cur.length === 2 && cur.every(natural)) this.current = this.legacy.get(`${cur[0]}:${cur[1]}`);
      if (record(old.solved)) for (const [pos, won] of Object.entries(old.solved)) {
        const job = this.legacy.get(pos);
        if (job && won === true) this.win(job);
      }
    } else if (record(saved)) {
      if (jobId(saved.current)) this.current = saved.current;
      if (Array.isArray(saved.solved)) for (const job of saved.solved) if (jobId(job)) this.win(job);
    }
  }

  won(job: JobId) { return this.wins.has(keyOf(job)); }
  win(job: JobId) { this.wins.set(keyOf(job), job); }

  visit(job: JobId) {
    this.current = job;
    this.write(`${this.prefix}progress`, { current: job, solved: [...this.wins.values()] });
  }

  loadBoard(job: JobId): Board | undefined {
    const key = keyOf(job);
    let saved = this.read(`${this.prefix}m:${key}`);
    // Boards migrate independently of progress, only when opened. Even a
    // corrupt new record takes precedence over a stale positional board.
    const pos = this.legacyPositions.get(key);
    if (saved === undefined && pos !== undefined) saved = this.read(`${this.legacyPrefix}m:${pos}`);
    return decodeBoard(saved, job[1]);
  }

  saveBoard(job: JobId, board: Board) { this.write(`${this.prefix}m:${keyOf(job)}`, { ...board, layoutVersion: 1 }); }

  private read(key: string): unknown {
    try {
      const raw = this.storage?.getItem(key);
      return raw == null ? undefined : JSON.parse(raw);
    } catch { return null; }
  }

  private write(key: string, value: unknown) {
    try { this.storage?.setItem(key, JSON.stringify(value)); } catch { /* Storage may be unavailable or full. */ }
  }
}
