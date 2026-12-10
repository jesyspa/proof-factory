import { isZone, parentZone } from '../graph.ts';
import type { Machine, Node, NodeId, Outlet, Socket, Wire, ZonePort } from '../graph.ts';
import { blankPresentation } from './board.ts';
import type { Board, Rect } from './board.ts';
import { MAX_LAYER } from './layers.ts';
import type { ChosenLayers } from './layers.ts';

export type JobId = readonly [topic: string, level: string];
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
    case 'const': return text(v.name) && (v.applyCount === undefined || natural(v.applyCount));
    case 'sort': return natural(v.level);
    case 'build': return v.applyCount === undefined || natural(v.applyCount);
    case 'match': case 'arrow': case 'self': return true;
    default: return false;
  }
};
const wire = (v: unknown): v is Wire => record(v) && text(v.id) && flag(v.locked) &&
  record(v.from) && text(v.from.node) && outlet(v.from.port) && record(v.to) && text(v.to.node) && socket(v.to.port);

const box = (v: unknown): v is Rect => record(v) && [v.x, v.y, v.w, v.h].every(n => typeof n === 'number' && Number.isFinite(n)) &&
  (v.w as number) >= 0 && (v.h as number) >= 0;
const boxes = (v: unknown): v is Record<string, Rect> => record(v) && Object.values(v).every(box);
const islands = (v: unknown): v is Record<string, Rect[]> => record(v) && Object.values(v).every(a => Array.isArray(a) && a.every(box));
const marks = (v: unknown): v is Record<string, true> => record(v) && Object.values(v).every(on => on === true);
const layers = (v: unknown): v is ChosenLayers => record(v) && Object.values(v).every(d => natural(d) && d <= MAX_LAYER);

function storedMachine(v: unknown, level: string): v is Machine {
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

export const LAYOUT_VERSION = 6;

// A board saved in another layout version is not read.
export function decodeBoard(saved: unknown, level: string): Board | undefined {
  if (!record(saved) || saved.layoutVersion !== LAYOUT_VERSION) return undefined;
  const { machine, presentation: stored } = saved;
  if (!storedMachine(machine, level) || !record(stored)) return undefined;
  const chosen = stored.layers ?? {};
  if (!layers(chosen)) return undefined;
  const presentation = blankPresentation();
  presentation.layers = chosen;
  const { boxes: b = {}, floors = {}, islands: i = {}, moved = {}, floorInputs } = stored;
  if (!boxes(b) || !boxes(floors) || !islands(i) || !marks(moved)) return undefined;
  Object.assign(presentation, { boxes: b, floors, islands: i, moved });
  if (record(floorInputs) && Array.isArray(floorInputs.order) && floorInputs.order.every(text) &&
    typeof floorInputs.width === 'number' && Number.isFinite(floorInputs.width) && floorInputs.width > 0) {
    presentation.floorInputs = { order: floorInputs.order, width: floorInputs.width };
    for (const key of ['approaches', 'beyond'] as const) {
      const limits = floorInputs[key];
      if (record(limits) && Object.values(limits).every(x => typeof x === 'number' && Number.isFinite(x))) {
        presentation.floorInputs[key] = limits as Record<string, number>;
      }
    }
  }
  return { machine, presentation };
}

export class SaveStore {
  current?: JobId;
  private wins = new Map<string, JobId>();
  private variants = new Map<string, 'full' | 'short'>();
  private intros = new Set<string>();
  private unknownNoted?: string;
  private drawHinted = false;
  private storage: Storage | null;
  private prefix: string;
  private failed = false;
  // Called the first time a save fails, when storage is full or refuses writes.
  onSaveFailed?: () => void;

  constructor(storage: Storage | null, campaign: string) {
    this.storage = storage;
    this.prefix = `proving-with-pipes-next:v2:${JSON.stringify([campaign])}:`;

    const saved = this.read(`${this.prefix}progress`);
    if (record(saved)) {
      if (jobId(saved.current)) this.current = saved.current;
      if (Array.isArray(saved.solved)) for (const job of saved.solved) if (jobId(job)) this.win(job);
    }
  }

  /** Whether a save has failed since this store opened. */
  get saveFailed() { return this.failed; }

  won(job: JobId) { return this.wins.has(keyOf(job)); }
  win(job: JobId) { this.wins.set(keyOf(job), job); }

  private sceneKey(shift: string, scene: string) { return `${this.prefix}scene:${shift}/${scene}`; }

  /** Which version of the scene the player was shown, if they have seen it. */
  sceneVariant(shift: string, scene: string): 'full' | 'short' | undefined {
    const key = this.sceneKey(shift, scene);
    const saved = this.variants.get(key) ?? this.read(key);
    return saved === 'short' ? 'short' : saved === true || saved === 'full' ? 'full' : undefined;
  }

  sawScene(shift: string, scene: string) { return this.sceneVariant(shift, scene) !== undefined; }

  /** Records the version shown. A scene that `introduces` something also records that the player has seen it. */
  markScene(shift: string, scene: string, variant: 'full' | 'short' = 'full', introduces?: string) {
    const key = this.sceneKey(shift, scene);
    this.variants.set(key, variant);
    this.write(key, variant === 'short' ? 'short' : true);
    if (introduces !== undefined) {
      this.intros.add(introduces);
      this.write(this.introKey(introduces), true);
    }
  }

  private introKey(introduces: string) { return `${this.prefix}introduced:${introduces}`; }

  /** Whether the player has played a scene that introduces `introduces`, in any shift. */
  sawIntro(introduces: string) {
    return this.intros.has(introduces) || this.read(this.introKey(introduces)) === true;
  }

  private get unknownKey() { return `${this.prefix}note:unknown`; }

  /** Whether the note on `?` may show on `job`: it has shown on no other job. */
  unknownNoteFits(job: JobId) {
    const first = this.unknownNoted ?? this.read(this.unknownKey);
    return !text(first) || first === keyOf(job);
  }

  /** Records that the note on `?` showed on `job`, unless it showed on one before. */
  markUnknownNote(job: JobId) {
    if (this.unknownNoted !== undefined || text(this.read(this.unknownKey))) return;
    this.unknownNoted = keyOf(job);
    this.write(this.unknownKey, this.unknownNoted);
  }

  private nameKey(job: JobId) { return `${this.prefix}note:name:${keyOf(job)}`; }
  private namesClosed = new Set<string>();

  /** Whether `job`'s note on input names has yet to be closed. */
  nameNoteOpen(job: JobId) { return !this.namesClosed.has(keyOf(job)) && this.read(this.nameKey(job)) !== true; }

  closeNameNote(job: JobId) {
    this.namesClosed.add(keyOf(job));
    this.write(this.nameKey(job), true);
  }

  /** Whether to say how a part is drawn: true once, then never again. */
  takeDrawHint() {
    const key = `${this.prefix}note:draw`;
    if (this.drawHinted || this.read(key) === true) return false;
    this.drawHinted = true;
    this.write(key, true);
    return true;
  }

  visit(job: JobId) {
    this.current = job;
    this.saveProgress();
  }

  private saveProgress() {
    this.write(`${this.prefix}progress`, { current: this.current, solved: [...this.wins.values()] });
  }

  loadBoard(job: JobId): Board | undefined {
    return decodeBoard(this.read(`${this.prefix}m:${keyOf(job)}`), job[1]);
  }

  saveBoard(job: JobId, board: Board) { this.write(`${this.prefix}m:${keyOf(job)}`, { ...board, layoutVersion: LAYOUT_VERSION }); }

  private read(key: string): unknown {
    try {
      const raw = this.storage?.getItem(key);
      return raw == null ? undefined : JSON.parse(raw);
    } catch { return null; }
  }

  // Without storage nothing is saved, and nothing is expected to be.
  private write(key: string, value: unknown) {
    if (!this.storage) return;
    try {
      this.storage.setItem(key, JSON.stringify(value));
    } catch {
      if (!this.failed) { this.failed = true; this.onSaveFailed?.(); }
    }
  }
}
