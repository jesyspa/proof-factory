// The hotkey bar: ten slots on the keys 1–9 and 0, each holding a block from
// the construction list. A slot keeps its block across jobs; a job without
// that block shows the slot empty. A slot the player never set holds the tool
// that has that digit by default, if the job offers it; one the player
// cleared ('') stays empty. Empty slots show only while a block is dragged
// near the bar, so a filled slot's key need not match its place.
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

// The item key each slot shows in a job offering `available`.
export function shownSlots(saved: Saved, available: ReadonlySet<string>, defaults: Readonly<Record<string, string>>): (string | undefined)[] {
  const byDigit = new Map(Object.entries(defaults).map(([key, digit]) => [digit, key]));
  const placed = new Set(saved.filter((k): k is string => !!k && available.has(k)));
  return saved.map((k, i) => {
    if (k) return available.has(k) ? k : undefined;
    if (k === '') return undefined;
    const tool = byDigit.get(SLOT_KEYS[i]);
    return tool && available.has(tool) && !placed.has(tool) ? tool : undefined;
  });
}

export type BarEdit = { put: string; at: number } | { swap: [number, number] } | { clear: number };

// The bar after an edit. What the job shows is fixed in place, so defaults
// do not move under the player; blocks this job lacks keep their slots.
export function editBar(saved: Saved, shown: (string | undefined)[], edit: BarEdit): Saved {
  const next = saved.map((k, i) => shown[i] ?? k);
  if ('put' in edit) {
    next.forEach((k, i) => { if (k === edit.put) next[i] = ''; });
    next[edit.at] = edit.put;
  } else if ('swap' in edit) {
    const [a, b] = edit.swap;
    [next[a], next[b]] = [next[b], next[a]];
  } else next[edit.clear] = '';
  return next;
}
