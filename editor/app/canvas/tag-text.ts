// Compact a printed type without taking the heads off an equation or arrow.
// Try low-precedence operators first, and only outside brackets.
const infixes = ['↔', '→', '∨', '⊕', '∧', '×', '=', '≤', '<', '+', '::', '*'];

function breaks(chars: string[]) {
  const spaces: number[] = [];
  let depth = 0, quoted = false;
  for (const [i, c] of chars.entries()) {
    if (c === '"') quoted = !quoted;
    if (quoted) continue;
    if ('([{⟨«'.includes(c)) depth++;
    if (')]}⟩»'.includes(c)) depth--;
    if (depth === 0 && c === ' ') spaces.push(i);
  }
  return spaces;
}

function head(chars: string[], limit: number): string {
  if (chars.length <= limit) return chars.join('');
  const all = breaks(chars);
  const space = all.findLast(i => i <= limit - 2);
  // Arguments that are plain atoms tell cases apart (`f false false` against `f true true`), so cut
  // the function's name before them when it can keep a few letters.
  if (space !== undefined && all.length > 0 && !chars.slice(all[0]).some(c => '([{⟨«'.includes(c))) {
    const keep = limit - 1 - (chars.length - all[0]);
    const args = chars.slice(all[0]).join('');
    if (keep >= 4) return chars.slice(0, keep).join('') + '…' + args;
    if ([...args].length < limit) return '…' + args;
  }
  // Prefer dropping whole arguments. An identifier can also exceed the budget.
  return space === undefined ? chars.slice(0, limit - 1).join('') + '…' : chars.slice(0, space).join('') + ' …';
}

export function compactTagText(text: string, limit: number): string {
  if (limit < 1) return '';
  const chars = [...text];
  if (chars.length <= limit) return text;
  const spaces = breaks(chars);
  const colon = spaces.find(i => chars[i + 1] === ':' && chars[i + 2] === ' ');
  if (colon !== undefined && limit >= 12) {
    const name = head(chars.slice(0, colon), Math.max(Math.floor(limit / 3), Math.min(colon, limit - 11)));
    return `${name} : ${compactTagText(chars.slice(colon + 3).join(''), limit - [...name].length - 3)}`;
  }
  for (const op of infixes) {
    const join = ` ${op} `;
    const i = spaces.find(i => chars.slice(i, i + join.length).join('') === join);
    if (i === undefined || limit - join.length < 8) continue;
    const left = chars.slice(0, i), right = chars.slice(i + join.length);
    const budget = limit - join.length;
    const leftLimit = Math.min(left.length, Math.max(Math.floor(budget / 2), budget - right.length));
    return head(left, leftLimit) + join + head(right, budget - leftLimit);
  }
  return head(chars, limit);
}
