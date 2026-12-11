import { needsClosure } from '../../../campaign/needs.mjs';
import type { ControlFeature } from '../../../campaign/control-features.mjs';
import type { ChapterOutline } from '../../../campaign/schema.mjs';

type Row = [feature: ControlFeature, action: string, mouse: string, key: string];

export const controlGroups: [heading: string, rows: Row[]][] = [
  ['Pipes', [
    ['pipe', 'Pipe', 'Drag port to port, or click both', 'Enter on each port'],
    ['pipe', 'Cancel', 'Right-click', 'Esc'],
  ]],
  ['Blocks', [
    ['blocks', 'Place block', 'Click it, then the board; or drag it in', '1–9, 0 or P for list, then Enter (places under the pointer)'],
    ['blocks', 'Keep placing', 'Shift-click', 'Shift+Enter'],
    ['blocks', 'Set hotkey slot', 'Drag a block onto the bar', ''],
    ['blocks', 'Clear hotkey slot', 'Drag it off the bar', ''],
    ['parts', 'Move block', 'Drag', ''],
    ['parts', 'Delete', 'Hover or select, then Delete', 'Del'],
  ]],
  ['Zones and functions', [
    ['size-part', 'Size a part', 'Drag on the board to place; drag an edge later', 'Arrows on corner'],
    ['rename-input', 'Edit input', 'Double-click its output', 'F2'],
    ['add-input', 'Add input', '+ on the zone', 'I'],
    ['build', 'Use function', 'Hover or select an output, then Use function', 'A'],
    ['step-count', 'Change number or Build', 'Hover or select, then − or +', '[, ]'],
    ['blueprint', 'Make blueprint', 'Hover or select, then Make blueprint; Turn back undoes it', 'B'],
  ]],
  ['View', [
    ['view', 'Pan', 'Drag empty space', ''],
    ['view', 'Zoom', 'Wheel', '+, −'],
    ['view', 'Fit the board', '', 'F'],
    ['layers', 'Show layers', 'Drag the left arrow for the lowest layer, the right for the highest', '↑ or ↓ on a handle'],
    ['layers', 'Move a block between layers', 'Hover or select, then Raise or Lower', 'PgUp, PgDn'],
    ['view', 'Light or dark', 'Menu', 'T'],
  ]],
  ['Undo and hints', [
    ['undo', 'Undo, redo', 'Undo, Redo', 'Ctrl+Z, Ctrl+Y'],
    ['hint', 'Hint', 'Show hint', ''],
  ]],
];

type Status = 'met' | 'new' | 'unmet';

export function helpControls(topics: readonly ChapterOutline[], c: number, i: number, hint = true) {
  const needs = needsClosure(topics, c);
  const earlier = new Set(topics.filter(({ id }) => needs.has(id)).flatMap(({ controls }) => Object.keys(controls ?? {})));
  const status = (feature: ControlFeature): Status => {
    if (feature === 'hint' && !hint) return 'unmet';
    if (earlier.has(feature)) return 'met';
    const first = topics[c].controls?.[feature];
    // Where the campaign begins every control is new, so marking them all would say nothing.
    const opening = i === 0 && needs.size === 0;
    return first === undefined || first > i ? 'unmet' : first === i && !opening ? 'new' : 'met';
  };
  return controlGroups.map(([heading, rows]) => ({ heading, rows: rows.map(row => ({ row, status: status(row[0]) })) }));
}

export const allControls = () => controlGroups.map(([heading, rows]) => ({ heading, rows: rows.map(row => ({ row, status: 'met' as const })) }));

export function controlsTable(groups: ReturnType<typeof helpControls>) {
  return `<div class="controls-scroll" role="region" aria-label="Control list" tabindex="0"><table class="controls"><thead><tr><th scope="col">Action</th><th scope="col">Mouse</th><th scope="col">Key</th></tr></thead>${
    groups.map(({ heading, rows }) => `<tbody${rows.every(({ status }) => status === 'unmet') ? ' data-unmet' : ''}>
      <tr class="controls-group"><th scope="rowgroup" colspan="3">${heading}</th></tr>${
        rows.map(({ row: [, action, mouse, key], status }) => `<tr${status === 'unmet' ? ' data-unmet' : ''}><th scope="row">${action}${
          status === 'new' ? ' <span class="control-new">New</span>' : ''}</th><td>${mouse}</td><td>${key}</td></tr>`).join('')
      }</tbody>`).join('')}</table></div>`;
}
