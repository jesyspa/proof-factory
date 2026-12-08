// The hotkey bar: ten slots on the keys 1–9 and 0, each holding a block from
// the construction list. A slot keeps its block across jobs; a job without
// that block shows the slot empty. The slots the player never set take the
// job's other blocks from the left; one the player cleared stays empty, and
// its block ('!' and its key) is not put elsewhere.
export const SLOT_KEYS = '1234567890';
export type Saved = (string | null)[];

export const emptyBar = (): Saved => Array.from(SLOT_KEYS, () => null);

export function readBar(text: string | null): Saved {
  try {
    const saved = JSON.parse(text ?? '');
    if (Array.isArray(saved) && saved.length === SLOT_KEYS.length && saved.every((k) => k === null || typeof k === 'string')) return saved;
  } catch { /* A missing or damaged bar starts afresh. */ }
  return emptyBar();
}

// The item key each slot shows in a job offering `available`, listed in the
// order in which they fill free slots.
export function shownSlots(saved: Saved, available: readonly string[]): (string | undefined)[] {
  const offered = new Set(available);
  const taken = new Set(saved.map((k) => k?.replace(/^!/, '')));
  const free = available.filter((k) => !taken.has(k));
  return saved.map((k) => k === null ? free.shift() : offered.has(k) ? k : undefined);
}

export type BarEdit = { put: string; at: number } | { swap: [number, number] } | { clear: number };

// The bar after an edit. What the job shows is fixed in place, so defaults
// do not move under the player; blocks this job lacks keep their slots.
export function editBar(saved: Saved, shown: (string | undefined)[], edit: BarEdit): Saved {
  const next = saved.map((k, i) => shown[i] ?? k);
  if ('put' in edit) {
    next.forEach((k, i) => { if (k === edit.put || k === `!${edit.put}`) next[i] = '!'; });
    next[edit.at] = edit.put;
  } else if ('swap' in edit) {
    const [a, b] = edit.swap;
    [next[a], next[b]] = [next[b], next[a]];
  } else next[edit.clear] = `!${next[edit.clear] ?? ''}`;
  return next;
}
