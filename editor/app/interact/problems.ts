// The Problems panel: status and links to the affected parts of the board.
import { portKey, rootOf, samePort } from '../../graph.ts';
import { gameProblems, STATUS_TEXT } from '../problem-list.ts';
import type { Entry, ProblemList, Target } from '../problem-list.ts';
import { esc } from '../canvas/render.ts';
import type { Ctx } from '../view.ts';
import { CLOSED_START } from '../camera.ts';
import { workCamera } from '../canvas/framing.ts';
import { socketSelector } from './wire.ts';
import { clearArea } from './toolbar.ts';

const STATUS_CLASS = { unfinished: 'open', invalid: 'bad', layers: 'bad', unproved: 'open', solved: 'solved' } as const;

// Text with `code` spans.
const rich = (s: string) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');

function entryHTML(e: Entry, i: number, flat: boolean) {
  const button = (attrs: string, html: string) => `<button type="button" class="goto" ${attrs}>${html}</button>`;
  if (e.kind === 'error') return `<li>${e.target ? button(`data-entry="${i}"`, esc(e.text)) : esc(e.text)}</li>`;
  const links = e.sources.map((s, j) => {
    const link = button(`data-source="${i}:${j}"`, `<code>${esc(s.name)}</code>`);
    return e.required && !flat ? `${link} on layer ${s.layer}` : link;
  });
  const from = links.length ? `, from ${links.join(' or ')}${e.required || flat ? '' : ' on the layer above'}` : '';
  const alternative = e.blueprint ? ' or use Make blueprint' : '';
  return `<li class="gap">${button(`data-entry="${i}"`, rich(e.text))}${from}${alternative}</li>`;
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
      const node = s.node ?? root.id;
      wiring = `${node}|${portKey(s.outlet)}`;
      input = { node, port: s.outlet };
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
    view.wiring = wiring; view.preview = null;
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
  // Each wrong socket's or block's error, while it is in view: beside the tag or
  // block, clear of the block a socket is on and the floating panels.
  function moved() {
    const { scale, x, y } = view.camera;
    const frame = svg.getBoundingClientRect();
    const errors = list?.entries.flatMap((e) => e.kind === 'error' && e.beside ? [e] : []) ?? [];
    if (!errors.length) return;
    const clear = clearArea(svg);
    errors.forEach((e, i) => {
      const note = faults.children[i] as HTMLElement;
      const part = game.scene.byId.get(e.beside!.node);
      const { socket } = e.beside!;
      const plug = socket && part?.plugs.find((q) => q.socket && samePort(q.socket, socket));
      // A Match too small to show its arms says so itself.
      const tag = part?.cramped ? undefined : plug ? plug.pill ?? { ...plug.at, w: 0, h: 0 } : part;
      const left = tag ? frame.left + (tag.x - x) * scale : 0, right = tag ? left + tag.w * scale : 0;
      const middle = tag ? frame.top + (tag.y + tag.h / 2 - y) * scale : 0;
      note.hidden = !tag || right < frame.left || left > frame.right || middle < frame.top || middle > frame.bottom;
      if (note.hidden) return;
      note.style.maxWidth = '';
      const block = plug && part!.shape === 'block' ? part! : undefined;
      // Its other sockets' tags can stand past the block's own edges.
      const taken = block ? [block, ...block.plugs.flatMap((q) => q.pill ?? [])] : [];
      const from = Math.min(left, ...taken.map((r) => frame.left + (r.x - x) * scale));
      const to = Math.max(right, ...taken.map((r) => frame.left + (r.x + r.w - x) * scale));
      // The side with room for it, narrowed where it must be; over or under
      // the block where neither has.
      const least = frame.left + clear.left, most = frame.right - clear.right;
      const after = most - to - 10, before = from - 10 - least;
      const w = note.offsetWidth;
      const side = after >= w ? 'after' : before >= w ? 'before' : Math.max(after, before) < NARROWEST ? undefined : after > before ? 'after' : 'before';
      if (side && w > (side === 'after' ? after : before)) note.style.maxWidth = `${side === 'after' ? after : before}px`;
      const top = Math.min(middle, ...taken.map((r) => frame.top + (r.y - y) * scale));
      const bottom = Math.max(middle, ...taken.map((r) => frame.top + (r.y + r.h - y) * scale));
      note.style.left = `${side === 'after' ? to + 10 : side === 'before' ? from - 10 - note.offsetWidth : Math.max(least, Math.min(left, most - w))}px`;
      note.style.top = `${side ? middle - note.offsetHeight / 2 : top - note.offsetHeight - 8 >= frame.top + clear.top ? top - note.offsetHeight - 8 : bottom + 8}px`;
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
      if (unlisted) rows.splice(entries.filter((e) => e.kind === 'gap').length, 0, `<li class="gap">${unlisted} more sockets to wire</li>`);
      if (rows.length) html += `<ul class="errors">${rows.join('')}</ul>`;
      if (game.message) html += `<p class="refused">${esc(game.message)}</p>`;
      el.innerHTML = html;
      faults.innerHTML = entries.map((e) => e.kind === 'error' && e.beside ? `<p hidden>${esc(e.text)}</p>` : '').join('');
    },
  };
}
