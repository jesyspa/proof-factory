// The Problems panel: status and links to the affected parts of the board.
import { portKey, rootOf, samePort } from '../../graph.ts';
import { gameProblems, STATUS_TEXT } from '../problem-list.ts';
import type { Entry, ProblemList, Target } from '../problem-list.ts';
import { esc } from '../canvas/render.ts';
import type { Ctx } from '../view.ts';
import { CLOSED_START } from '../camera.ts';
import { workCamera } from '../canvas/framing.ts';
import { plugKey, socketSelector } from './wire.ts';
import { clearArea } from './toolbar.ts';

const STATUS_CLASS = { unfinished: 'open', invalid: 'bad', layers: 'bad', unproved: 'open', solved: 'solved' } as const;

// Text with `code` spans.
const rich = (s: string) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');
// A number stays on the line of what it is given to, as in `Q 3`.
const joined = (s: string) => s.replace(/ (\d+)\b/g, '\u00a0$1');

function entryHTML(e: Entry, i: number, flat: boolean) {
  const button = (attrs: string, html: string) => `<button type="button" class="goto" ${attrs}>${html}</button>`;
  if (e.kind === 'error') return `<li>${e.target ? button(`data-entry="${i}"`, esc(joined(e.text))) : esc(joined(e.text))}</li>`;
  // A layer shared by all the sources is said once.
  const layers = new Set(e.sources.map((s) => s.layer));
  const placed = e.required && !flat;
  const links = e.sources.map((s, j) => {
    const link = button(`data-source="${i}:${j}"`, `<code>${esc(s.name)}</code>`);
    return placed && layers.size > 1 ? `${link} on layer ${s.layer}` : link;
  });
  const where = placed ? layers.size === 1 ? ` on layer ${e.sources[0].layer}` : '' : flat ? '' : ' on the layer above';
  const from = links.length ? `, from ${links.join(' or ')}${where}` : '';
  const alternative = e.blueprint ? ' or use Make blueprint' : '';
  // The comma stays on the link's last line.
  return `<li class="gap">${button(`data-entry="${i}"`, `${rich(e.text)}${from && ','}`)}${from.slice(1)}${alternative}</li>`;
}

export function setupProblems(ctx: Ctx, box: HTMLDetailsElement, faults: HTMLElement, definitionFeedback = false) {
  const el = box.querySelector<HTMLElement>('#check')!;
  const count = box.querySelector<HTMLElement>('.count')!;
  const { game, view, svg } = ctx;
  let list: ProblemList | null = null;

  // Keeps `p` on screen, centring the camera on it when it is outside.
  function show(p: { x: number; y: number } | undefined) {
    if (!p) return;
    const { scale, x, y } = view.camera;
    const w = svg.clientWidth / scale, h = svg.clientHeight / scale;
    const margin = 24 / scale;
    if (p.x >= x + margin && p.x <= x + w - margin && p.y >= y + margin && p.y <= y + h - margin) return;
    view.camera = { scale, x: p.x - w / 2, y: p.y - h / 2 };
  }
  function where(t: Target) {
    if (t.kind === 'wire') {
      const path = game.scene.wires.find((w) => w.wire.id === t.wire)?.path;
      return path?.[Math.floor(path.length / 2)];
    }
    const v = game.scene.byId.get(t.node);
    if (!v) return undefined;
    if (t.kind === 'socket') {
      const row = v.plugs.find((r) => r.socket && samePort(r.socket, t.socket));
      if (row) return row.at;
    }
    return { x: v.x + v.w / 2, y: v.y + Math.min(v.h / 2, 120) };
  }

  el.onclick = (event) => {
    const b = (event.target as Element).closest<HTMLElement>('button');
    if (!b || !list) return;
    const { entry, source } = b.dataset;
    let target: Target | undefined;
    let wiring: string | null = null;
    let input: Parameters<typeof game.revealTargets>[number] | undefined;
    if (entry !== undefined) {
      target = list.entries[Number(entry)]?.target;
    } else if (source !== undefined) {
      // Picks the input, so pressing the socket wires it.
      const [i, j] = source.split(':').map(Number);
      const e = list.entries[i];
      const s = e?.kind === 'gap' ? e.sources[j] : undefined;
      const root = rootOf(game.machine);
      if (!s || !root || e.kind !== 'gap') return;
      target = e.target;
      wiring = `${root.id}|${portKey(s.outlet)}`;
      input = { node: root.id, port: s.outlet };
    }
    if (!target) return;
    if (target.kind === 'wire') {
      const wire = game.machine.wires.find(w => w.id === target.wire);
      if (wire) game.revealTargets(wire.from, wire.to);
    } else {
      game.revealTargets({ node: target.node, port: target.kind === 'socket' ? target.socket : undefined }, ...(input ? [input] : []));
    }
    view.selected = wiring ? null : target.kind === 'wire' ? { kind: 'wire', id: target.wire }
      : target.kind === 'socket' ? { kind: 'socket', id: target.node, socket: target.socket } : { kind: 'node', id: target.node };
    // A socket is also picked up as a click picks it, so a block chosen next feeds it.
    view.wiring = wiring ?? (target.kind === 'socket' ? plugKey({ kind: 'socket', node: target.node, key: portKey(target.socket) }) : null);
    view.preview = null;
    view.placing = null; view.feeding = null;
    view.carry = { raise: 0, at: null };
    const point = where(target);
    const room = target.kind !== 'wire' && game.scene.byId.get(target.node);
    if (room && point && view.camera.scale < CLOSED_START) {
      view.camera = workCamera(room, point, svg.clientWidth, svg.clientHeight);
    } else show(point);
    ctx.draw();
    if (target.kind === 'socket') {
      (svg.querySelector<SVGElement>(socketSelector(target.node, target.socket)) ?? svg).focus({ preventScroll: true });
    }
  };

  const NARROWEST = 150;
  type Box = { left: number; top: number; right: number; bottom: number };
  const covered = (a: Box, b: Box) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
    * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  // Each wrong socket's or block's error, while it is in view: beside the tag or
  // block, clear of the block a socket is on and the floating panels, and
  // covering as little as it can of the other notes, blocks and wires.
  function moved() {
    const { scale, x, y } = view.camera;
    const frame = svg.getBoundingClientRect();
    const errors = list?.entries.flatMap((e) => e.kind === 'error' && e.beside ? [e] : []) ?? [];
    if (!errors.length) return;
    const clear = clearArea(svg);
    const screen = (r: { x: number; y: number; w: number; h: number }): Box => {
      const left = frame.left + (r.x - x) * scale, top = frame.top + (r.y - y) * scale;
      return { left, top, right: left + r.w * scale, bottom: top + r.h * scale };
    };
    // The note on `?` stays in sight too.
    const label = svg.querySelector('.unknown-label')?.getBoundingClientRect();
    // The blocks, and every tag and its socket, a zone's among them.
    const blocks = [...game.scene.byId.values()]
      .flatMap((v) => [...v.shape === 'block' ? [v] : [], ...v.plugs.flatMap((q) =>
        [...q.pill ? [q.pill] : [], { x: q.at.x - 6, y: q.at.y - 6, w: 12, h: 12 }])]).map(screen);
    const notes: Box[] = label ? [label] : [];
    // A note that hides the faulty wire hides what it is about.
    const segments = (wires: typeof game.scene.wires) => wires.flatMap((w) => w.path.slice(1).map((b, i) => {
      const a = w.path[i];
      const r = screen({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
      return { left: r.left - 4, top: r.top - 4, right: r.right + 4, bottom: r.bottom + 4 };
    }));
    const bad = segments(game.scene.wires.filter((w) => w.info.error));
    const wires = segments(game.scene.wires.filter((w) => !w.info.error));
    errors.forEach((e, i) => {
      const note = faults.children[i] as HTMLElement;
      const part = game.scene.byId.get(e.beside!.node);
      const { socket } = e.beside!;
      const plug = socket && part?.plugs.find((q) => q.socket && samePort(q.socket, socket));
      // A Match too small to show its arms says so itself.
      const tag = part?.cramped ? undefined : plug ? plug.pill ?? { ...plug.at, w: 0, h: 0 } : part;
      const at = tag && screen(tag);
      const middle = at ? (at.top + at.bottom) / 2 : 0;
      note.hidden = !at || at.right < frame.left || at.left > frame.right || middle < frame.top || middle > frame.bottom;
      if (note.hidden) return;
      note.style.maxWidth = '';
      const block = plug && part!.shape === 'block' ? part! : undefined;
      // Its other sockets' tags can stand past the block's own edges.
      const taken = [at!, ...(block ? [block, ...block.plugs.flatMap((q) => q.pill ?? [])].map(screen) : [])];
      const from = Math.min(...taken.map((r) => r.left)), to = Math.max(...taken.map((r) => r.right));
      const over = Math.min(middle, ...taken.map((r) => r.top)), under = Math.max(middle, ...taken.map((r) => r.bottom));
      // The sides with room for it, narrowed where they must be, then over and
      // under the block.
      const least = frame.left + clear.left, most = frame.right - clear.right;
      const size = (width: number) => {
        note.style.maxWidth = width ? `${width}px` : '';
        return { w: note.offsetWidth, h: note.offsetHeight, width };
      };
      const full = size(0);
      const places = [most - to - 10, from - 10 - least].flatMap((room, before) => {
        if (room < Math.min(full.w, NARROWEST)) return [];
        const s = room < full.w ? size(room) : full;
        const left = before ? from - 10 - s.w : to + 10;
        return [middle - s.h / 2, over - s.h, under].map((top) => ({ ...s, left, top }));
      });
      const inside = (left: number) => Math.max(least, Math.min(left, most - full.w));
      const left = inside(at!.left);
      const above = { ...full, left, top: over - full.h - 8 }, below = { ...full, left, top: under + 8 };
      places.push(...(above.top >= frame.top + clear.top ? [above, below] : [below, above]));
      // Further off, or to either side, where the floor is free.
      for (const x of [left, inside(at!.right - full.w), inside(from - full.w / 2), inside(to - full.w / 2)]) {
        for (const away of [0, full.h + 8]) {
          places.push({ ...full, left: x, top: above.top - away }, { ...full, left: x, top: below.top + away });
        }
      }
      // Another arm of a Match is another case: a note there reads as its own.
      const others = [...game.scene.byId.values()].filter((v) => v.kind === 'arm' && v.id !== part!.holder && v.id !== part!.id).map(screen);
      const cost = (p: typeof above) => {
        const r = { left: p.left, top: p.top, right: p.left + p.w, bottom: p.top + p.h };
        const outside = p.w * p.h - covered(r, { left: least, top: frame.top + clear.top, right: most, bottom: frame.bottom - clear.bottom });
        const far = Math.hypot(Math.max(0, r.left - at!.right, at!.left - r.right), Math.max(0, r.top - at!.bottom, at!.top - r.bottom));
        return outside * 4 + [...notes, ...bad].reduce((sum, n) => sum + covered(r, n) * 4, 0) + blocks.reduce((sum, b) => sum + covered(r, b), 0)
          + wires.reduce((sum, w) => sum + covered(r, w) / 2, 0) + others.reduce((sum, a) => sum + covered(r, a) / 4, 0) + far * 2;
      };
      const best = places.reduce((a, b) => (cost(b) < cost(a) ? b : a));
      note.style.maxWidth = best.width ? `${best.width}px` : '';
      note.style.left = `${best.left}px`;
      note.style.top = `${best.top}px`;
      notes.push({ left: best.left, top: best.top, right: best.left + best.w, bottom: best.top + best.h });
    });
  }

  return {
    current: () => list,
    moved,
    refresh() {
      list = gameProblems(game);
      const { status, entries, unlisted } = list;
      const hasBehavior = definitionFeedback && game.job.kind === 'def' && status === 'unproved';
      box.hidden = hasBehavior && !entries.length && !game.message;
      const total = entries.length + (unlisted ?? 0);
      count.textContent = total ? String(total) : status === 'solved' ? '✓' : '';
      let html = '';
      if (status !== 'invalid' && !hasBehavior) html += `<div class="${STATUS_CLASS[status]}" role="status">${esc(STATUS_TEXT[status])}</div>`;
      const rows = entries.map((e, i) => entryHTML(e, i, game.flat));
      if (unlisted) rows.splice(entries.filter((e) => e.kind === 'gap').length, 0, `<li class="gap">${unlisted} more ${unlisted === 1 ? 'socket' : 'sockets'} to wire</li>`);
      if (rows.length) html += `<ul class="errors">${rows.join('')}</ul>`;
      if (game.message) html += `<p class="refused">${rich(game.message)}</p>`;
      el.innerHTML = html;
      faults.innerHTML = entries.map((e) => e.kind === 'error' && e.beside ? `<p hidden>${esc(joined(e.text))}</p>` : '').join('');
    },
  };
}
