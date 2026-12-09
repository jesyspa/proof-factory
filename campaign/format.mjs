// @ts-check
// Writes a shift file in the house style: two-space indent; one key per line
// for the shift, its jobs, scenes and beats; any other array or object on one
// line when it fits 120 columns. A job's `allows` is always one line. Keys keep
// the order the value has, so an unchanged job produces no diff.

const WIDTH = 120;
// The containers that are always broken over lines, and those that never are.
const open = /^(|levels(\.#)?|library(\.#)?|scenes(\.#(\.(beats|short))?)?|types)$/;
const closed = /^levels\.#\.allows$/;

/** @param {unknown} value @returns {string} */
function inline(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(inline).join(', ')}]`;
  const entries = Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => `${JSON.stringify(k)}: ${inline(v)}`);
  return entries.length ? `{ ${entries.join(', ')} }` : '{}';
}

/** @param {unknown} value @param {string} path @param {number} indent @param {number} column @returns {string} */
function format(value, path, indent, column) {
  const line = inline(value);
  if (value === null || typeof value !== 'object' || closed.test(path) || (!open.test(path) && column + line.length <= WIDTH)) return line;
  const array = Array.isArray(value);
  const pad = ' '.repeat(indent + 2);
  const items = Object.entries(value).filter(([, v]) => v !== undefined).map(([key, v]) => {
    const head = array ? '' : `${JSON.stringify(key)}: `;
    const at = path ? `${path}.${array ? '#' : key}` : key;
    // The comma after the item counts toward the width.
    return `${pad}${head}${format(v, at, indent + 2, pad.length + head.length + 1)}`;
  });
  return `${array ? '[' : '{'}\n${items.join(',\n')}\n${' '.repeat(indent)}${array ? ']' : '}'}`;
}

/** The text of a shift file. @param {unknown} chapter */
export const formatChapter = (chapter) => `${format(chapter, '', 0, 0)}\n`;
