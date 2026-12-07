import type { ChapterOutline } from '../../campaign/schema.mjs';
import { floorConstant } from '../../core/notation.ts';
import { isZone, parentZone } from '../graph.ts';
import type { Machine, Node, NodeId, Outlet, Socket, Wire, ZonePort } from '../graph.ts';
import { blankPresentation } from './board.ts';
import type { Board, Rect } from './board.ts';
import { MAX_LAYER } from './layers.ts';
import type { ChosenLayers } from './layers.ts';
import { legacyOrder } from './legacy-order.ts';

export type JobId = readonly [topic: string, level: string];
type StoredWire = Wire & { docked?: boolean };
type StoredMachine = Omit<Machine, 'wires'> & { wires: StoredWire[]; pins?: unknown };
export interface Storage { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void }

// Keys earlier versions of this editor wrote and no version reads any more.
const RETIRED = ['proving-with-pipes-next:deck-mode', 'proving-with-pipes-next-privacy-notice-v1', 'proving-with-pipes-next-privacy-notice-v2'];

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
    case 'const': return text(v.name) && (v.applyCount === undefined || natural(v.applyCount));
    case 'sort': return natural(v.level);
    case 'build': return v.applyCount === undefined || natural(v.applyCount);
    case 'match': case 'arrow': case 'self': return true;
    default: return false;
  }
};
const wire = (v: unknown): v is StoredWire => record(v) && text(v.id) && flag(v.locked) && flag(v.docked) &&
  record(v.from) && text(v.from.node) && outlet(v.from.port) && record(v.to) && text(v.to.node) && socket(v.to.port);

const box = (v: unknown): v is Rect => record(v) && [v.x, v.y, v.w, v.h].every(n => typeof n === 'number' && Number.isFinite(n)) &&
  (v.w as number) >= 0 && (v.h as number) >= 0;
const boxes = (v: unknown): v is Record<string, Rect> => record(v) && Object.values(v).every(box);
const islands = (v: unknown): v is Record<string, Rect[]> => record(v) && Object.values(v).every(a => Array.isArray(a) && a.every(box));
const marks = (v: unknown): v is Record<string, true> => record(v) && Object.values(v).every(on => on === true);
const layers = (v: unknown): v is ChosenLayers => record(v) && Object.values(v).every(d => natural(d) && d <= MAX_LAYER);

function storedMachine(v: unknown, level: string): v is StoredMachine {
  if (!record(v) || v.name !== level || !Array.isArray(v.nodes) || !v.nodes.every(node) || !uniqueIds(v.nodes) ||
      !Array.isArray(v.wires) || !v.wires.every(wire) || !uniqueIds(v.wires)) return false;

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

export function decodeBoard(saved: unknown, level: string): Board | undefined {
  const split = record(saved) && 'machine' in saved;
  const graph = split ? saved.machine : saved;
  if (!storedMachine(graph, level)) return undefined;
  // Older boards stored their job's noInfer. The job's own rules apply instead.
  const { pins: _pins, wires, noInfer: _noInfer, ...machine } = graph as StoredMachine & { noInfer?: unknown };
  const stored = split ? saved.presentation : {};
  if (!record(stored)) return undefined;
  // Boards saved before the rename keep their layers under `decks`; boards
  // saved without either take the ones the rule gives.
  const chosen = stored.layers ?? stored.decks ?? {};
  if (!layers(chosen)) return undefined;
  const presentation = blankPresentation();
  presentation.layers = chosen;
  const version = record(saved) ? saved.layoutVersion : undefined;
  if (version === 2 || version === 3 || version === 4 || version === 5 || version === 6) {
    const { boxes: b = {}, floors = {}, islands: i = {}, moved = {}, floorInputs } = stored;
    if (!boxes(b) || !boxes(floors) || !islands(i) || !marks(moved)) return undefined;
    Object.assign(presentation, { boxes: b, floors, islands: i, moved });
    if (record(floorInputs) && Array.isArray(floorInputs.order) && floorInputs.order.every(text) &&
      typeof floorInputs.width === 'number' && Number.isFinite(floorInputs.width) && floorInputs.width > 0) {
      const { approaches } = floorInputs;
      presentation.floorInputs = { order: floorInputs.order, width: floorInputs.width };
      if (record(approaches) && Object.values(approaches).every(x => typeof x === 'number' && Number.isFinite(x))) {
        presentation.floorInputs.approaches = approaches as Record<string, number>;
      }
    }
    if ((version === 4 || version === 5 || version === 6) && stored.legacyStatement === true) presentation.legacyStatement = true;
  }
  return { machine: { ...machine, wires: wires.map(({ docked: _docked, ...wire }) => wire) }, presentation,
    ...(version === 2 || version === 3 ? { compactStatement: true } : {}),
    ...(version === 2 || version === 3 || version === 4 ? { compactMatches: true } : {}),
    ...(version === 2 || version === 3 || version === 4 || version === 5 ? { compactBlocks: true } : {}) };
}

export class SaveStore {
  current?: JobId;
  private wins = new Map<string, JobId>();
  private seen = new Set<string>();
  private legacy = new Map<string, JobId>();
  private legacyPositions = new Map<string, string>();
  private storage: Storage | null;
  private prefix: string;
  private legacyPrefix: string;
  private failed = false;
  // Called the first time a save fails, when storage is full or refuses writes.
  onSaveFailed?: () => void;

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
    if (saved === undefined) {
      const old = this.legacy.size ? this.read(`${this.legacyPrefix}progress`) : undefined;
      if (record(old)) {
        const cur = old.current;
        if (Array.isArray(cur) && cur.length === 2 && cur.every(natural)) this.current = this.legacy.get(`${cur[0]}:${cur[1]}`);
        if (record(old.solved)) for (const [pos, won] of Object.entries(old.solved)) {
          const job = this.legacy.get(pos);
          if (job && won === true) this.win(job);
        }
      }
      // The old editor's progress, keyed `topic/level`. Its boards do not carry over.
      const alpha = this.read(campaign === 'main' ? 'proving-with-pipes-campaign' : `proving-with-pipes-campaign-${campaign}`);
      if (record(alpha) && record(alpha.solved)) for (const [key, won] of Object.entries(alpha.solved)) {
        const cut = key.lastIndexOf('/');
        if (won === true && cut > 0 && cut < key.length - 1) this.win([key.slice(0, cut), key.slice(cut + 1)]);
      }
    } else if (record(saved)) {
      if (jobId(saved.current)) this.current = saved.current;
      if (Array.isArray(saved.solved)) for (const job of saved.solved) if (jobId(job)) this.win(job);
    }
    this.retireLegacy(saved === undefined);
  }

  // Moves this campaign's positional records to their current keys and
  // deletes keys nothing reads any more. The old editor's keys stay: it
  // still reads them. A legacy key goes only once its content is stored anew.
  private retireLegacy(progressMigrated: boolean) {
    const storage = this.storage;
    if (!storage) return;
    const remove = (key: string) => { try { storage.removeItem(key); } catch { /* Try again next start. */ } };
    for (const key of RETIRED) remove(key);
    if (!this.legacy.size) return;
    for (const [key, pos] of this.legacyPositions) {
      const old = `${this.legacyPrefix}m:${pos}`, now = `${this.prefix}m:${key}`;
      let raw: string | null;
      try { raw = storage.getItem(old); } catch { continue; }
      if (raw == null) continue;
      // Copied as stored, so the board decodes exactly as it did from the old key.
      let present: string | null;
      try { present = storage.getItem(now); } catch { continue; }
      if (present != null || this.writeRaw(now, raw)) remove(old);
    }
    const legacyProgress = `${this.legacyPrefix}progress`;
    if (!progressMigrated) remove(legacyProgress);
    else if (this.read(legacyProgress) !== undefined && this.saveProgress()) remove(legacyProgress);
  }

  /** Whether a save has failed since this store opened. */
  get saveFailed() { return this.failed; }

  won(job: JobId) { return this.wins.has(keyOf(job)); }
  win(job: JobId) { this.wins.set(keyOf(job), job); }

  private sceneKey(shift: string, scene: string) { return `${this.prefix}scene:${shift}/${scene}`; }

  sawScene(shift: string, scene: string) {
    const key = this.sceneKey(shift, scene);
    return this.seen.has(key) || this.read(key) === true;
  }

  markScene(shift: string, scene: string) {
    const key = this.sceneKey(shift, scene);
    this.seen.add(key);
    this.write(key, true);
  }

  // Moves what was saved under a renamed job's or scene's former ids to its id
  // now: wins, the current job, boards with the blocks on them, and seen scenes.
  carry(outline: readonly ChapterOutline[]) {
    let moved = false;
    for (const { id: shift, levels, scenes = [] } of outline) {
      for (const { id, formerIds = [] } of scenes) for (const old of formerIds) {
        this.rekey(this.sceneKey(shift, old), this.sceneKey(shift, id));
      }
      const renames = new Map<string, string>();
      for (const { id, formerIds = [] } of levels) for (const old of formerIds) {
        renames.set(old, id).set(floorConstant(old), floorConstant(id));
        const from = keyOf([shift, old]);
        if (this.wins.delete(from)) { this.win([shift, id]); moved = true; }
        if (this.current && keyOf(this.current) === from) { this.current = [shift, id]; moved = true; }
        this.rekey(`${this.prefix}m:${from}`, `${this.prefix}m:${keyOf([shift, id])}`);
      }
      if (renames.size) for (const { id } of levels) this.renameOnBoard(`${this.prefix}m:${keyOf([shift, id])}`, renames);
    }
    if (moved) this.saveProgress();
  }

  private rekey(from: string, to: string) {
    const value = this.read(from);
    if (value === undefined || (this.read(to) === undefined && !this.write(to, value))) return;
    try { this.storage?.removeItem(from); } catch { /* Try again next start. */ }
  }

  private renameOnBoard(key: string, renames: Map<string, string>) {
    const saved = this.read(key);
    const machine = record(saved) && 'machine' in saved ? saved.machine : saved;
    if (!record(machine) || !Array.isArray(machine.nodes)) return;
    let changed = false;
    const rename = (item: Record<string, unknown>) => {
      const to = text(item.name) ? renames.get(item.name) : undefined;
      if (to !== undefined) { item.name = to; changed = true; }
    };
    rename(machine);
    for (const n of machine.nodes) if (record(n) && n.kind === 'const') rename(n);
    if (changed) this.write(key, saved);
  }

  visit(job: JobId) {
    this.current = job;
    this.saveProgress();
  }

  private saveProgress() {
    return this.write(`${this.prefix}progress`, { current: this.current, solved: [...this.wins.values()] });
  }

  loadBoard(job: JobId): Board | undefined {
    const key = keyOf(job);
    let saved = this.read(`${this.prefix}m:${key}`);
    // A positional board still here could not be copied at startup. Even a
    // corrupt new record takes precedence over it.
    const pos = this.legacyPositions.get(key);
    if (saved === undefined && pos !== undefined) saved = this.read(`${this.legacyPrefix}m:${pos}`);
    return decodeBoard(saved, job[1]);
  }

  saveBoard(job: JobId, board: Board) { this.write(`${this.prefix}m:${keyOf(job)}`, { ...board, layoutVersion: 6 }); }

  private read(key: string): unknown {
    try {
      const raw = this.storage?.getItem(key);
      return raw == null ? undefined : JSON.parse(raw);
    } catch { return null; }
  }

  private write(key: string, value: unknown) { return this.writeRaw(key, JSON.stringify(value)); }

  // Without storage nothing is saved, and nothing is expected to be.
  private writeRaw(key: string, raw: string): boolean {
    if (!this.storage) return false;
    try {
      this.storage.setItem(key, raw);
      return true;
    } catch {
      if (!this.failed) { this.failed = true; this.onSaveFailed?.(); }
      return false;
    }
  }
}
