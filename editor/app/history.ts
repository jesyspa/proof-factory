// Undo and redo over snapshots. Each edit pushes one snapshot, so one action
// is one undo step.
export class History<T> {
  private past: string[] = [];
  private future: string[] = [];
  private now: string;
  private limit: number;
  constructor(initial: T, limit = 200) { this.now = JSON.stringify(initial); this.limit = limit; }

  push(snapshot: T) {
    const s = JSON.stringify(snapshot);
    if (s === this.now) return;
    this.past.push(this.now);
    if (this.past.length > this.limit) this.past.shift();
    this.now = s;
    this.future = [];
  }
  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
  undo(): T | undefined {
    const s = this.past.pop();
    if (s === undefined) return undefined;
    this.future.push(this.now);
    this.now = s;
    return JSON.parse(s) as T;
  }
  redo(): T | undefined {
    const s = this.future.pop();
    if (s === undefined) return undefined;
    this.past.push(this.now);
    this.now = s;
    return JSON.parse(s) as T;
  }
  reset(initial: T) { this.past = []; this.future = []; this.now = JSON.stringify(initial); }
}
