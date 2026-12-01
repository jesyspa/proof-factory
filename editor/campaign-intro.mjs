import { analyzeWorkspace } from './analyze.mjs';
import { addDock, addFloor, addWire, emptyWorkspace, placeNode, rootOf } from './model.mjs';
import { buildScene } from './scene.mjs';
import { drawScene } from './themes/svg.mjs';

export function machineExample(theme) {
  const workspace = emptyWorkspace();
  const floor = addFloor(workspace, 'addOne');
  const root = rootOf(floor);
  Object.assign(root, { w: 310, h: 214, resultX: 125 });
  const n = addDock(floor, root.id, 'n', 125);
  const place = (name, x, y, level) => placeNode(floor, { kind: 'const', name }, x, y, level, root.id);
  const connect = (from, outlet, to, socket) => addWire(floor, { node: from.id, port: outlet }, { node: to.id, port: socket });
  const nat = place('Nat', 44, 110, 1);
  connect(nat, 'out', root, `type:${n.id}`);
  connect(nat, 'out', root, 'resultType');
  const succ = place('Nat.succ', 84, 132, 0);
  connect(root, `dock:${n.id}`, succ, 'arg:0');
  const delivery = connect(succ, 'out', root, 'result');

  const analysis = analyzeWorkspace(workspace).floors[0];
  const view = { focus: 0, expanded: false, scale: 1, open: new Set([succ.id]) };
  const scene = buildScene(floor, analysis, view, null, theme.metrics);
  // Use the board's drawing, without interactive targets or a second grid ID.
  const items = scene.items.filter((item) => item.vis === 'vivid').map((item) => ({
    ...item, fullLabel: undefined, resizable: false,
  }));
  const input = items.find((item) => item.type === 'dock').rect;
  const block = items.find((item) => item.type === 'block' && item.id === succ.id).rect;
  const wire = items.find((item) => item.type === 'wire' && item.id === delivery.id).points;
  const output = items.find((item) => item.type === 'socket' && item.key === `${root.id}|result`);
  const labelX = root.x + root.w - 94;
  const label = (name, x, y) => `<path d="M${x + 5} ${y}H${labelX - 7}"/><text x="${labelX}" y="${y + 4}">${name}</text>`;
  const [a, b] = wire.slice(0, -1).map((p, i) => [p, wire[i + 1]])
    .reduce((longest, segment) => segment[1].y - segment[0].y > longest[1].y - longest[0].y ? segment : longest);
  const { x, y, w, h } = scene.frame;
  return `<figure class="machine-example"><svg viewBox="${x} ${y} ${w} ${h}" role="img" aria-label="The addOne machine: a wire carries input n of type Nat into the Nat.succ block. Another carries the result to the output, also of type Nat.">
    ${drawScene({ ...scene, items }, { ...theme, background: undefined }, { stageLinks: false })}
    <g class="callouts" aria-hidden="true">${label('Input n', input.x + input.w, input.y + input.h / 2)}
      ${label('Block', block.x + block.w, block.y + block.h / 2)}
      ${label('Wire', a.x, (a.y + b.y) / 2)}
      ${label('Output', output.x + output.w / 2, output.y)}</g>
    </svg><figcaption>This machine adds one to <code>n</code>.</figcaption></figure>`;
}
