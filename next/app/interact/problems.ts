// The Problems panel: the status line and the problems, each a button that
// selects its block or wire and focuses its deck.
import { portKey, rootOf, samePort } from '../../graph.ts';
import { gameProblems, STATUS_TEXT } from '../problem-list.ts';
import type { Entry, ProblemList, Target } from '../problem-list.ts';
import { esc } from '../render/text.ts';
import type { Ctx } from '../view.ts';

const STATUS_CLASS = { unfinished: 'open', invalid: 'bad', decks: 'bad', unproved: 'open', solved: 'solved' } as const;

// Text with `code` spans.
const rich = (s: string) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');

function entryHTML(e: Entry, i: number) {
  const button = (attrs: string, html: string) => `<button type="button" class="goto" ${attrs}>${html}</button>`;
  if (e.kind === 'error') return `<li>${e.target ? button(`data-entry="${i}"`, esc(e.text)) : esc(e.text)}</li>`;
  const links = e.sources.map((s, j) => {
    const link = button(`data-source="${i}:${j}"`, `<code>${esc(s.name)}</code>`);
    return e.required ? `${link} on deck ${s.deck}` : link;
  });
  const from = links.length ? `, from ${links.join(' or ')}${e.required ? '' : ' on the deck above'}` : '';
  const alternative = e.blueprint ? ' or use To blueprint' : '';
  return `<li class="gap">${button(`data-entry="${i}"`, rich(e.text))}${from}${alternative}</li>`;
}

export function setupProblems(ctx: Ctx, el: HTMLElement, definitionFeedback = false) {
  const { game, view, svg } = ctx;
  let list: ProblemList | null = null;

  // Keeps `p` on screen, centring the camera on it when it is outside.
  function show(p: { x: number; y: number } | undefined) {
    if (!p) return;
    const { scale, x, y } = view.camera;
    const w = svg.clientWidth / scale, h = svg.clientHeight / scale;
    if (p.x >= x && p.x <= x + w && p.y >= y && p.y <= y + h) return;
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
      const row = [...v.rows, ...v.right].find((r) => r.socket && samePort(r.socket, t.socket));
      if (row) return row.at;
    }
    return { x: v.x + v.w / 2, y: v.y + Math.min(v.h / 2, 120) };
  }
  function go(t: Target) {
    view.selected = t.kind === 'wire' ? { kind: 'wire', id: t.wire } : { kind: 'node', id: t.node };
    view.wiring = null; view.preview = null;
    if (view.focus !== null) view.focus = t.deck;
    show(where(t));
  }

  el.onclick = (event) => {
    const b = (event.target as Element).closest<HTMLElement>('button');
    if (!b || !list) return;
    const { entry, source } = b.dataset;
    if (entry !== undefined) {
      const target = list.entries[Number(entry)]?.target;
      if (!target) return;
      go(target);
    } else if (source !== undefined) {
      // Picks the input, so pressing the socket wires it.
      const [i, j] = source.split(':').map(Number);
      const e = list.entries[i];
      const s = e?.kind === 'gap' ? e.sources[j] : undefined;
      const root = rootOf(game.machine);
      if (!s || !root || e.kind !== 'gap') return;
      go(e.target);
      view.selected = null;
      view.wiring = `${root.id}|${portKey(s.outlet)}`;
    } else return;
    ctx.refresh();
  };

  return {
    current: () => list,
    refresh() {
      list = gameProblems(game);
      const { status, entries, unlisted } = list;
      const hasBehavior = definitionFeedback && game.job.kind === 'def' && status === 'unproved';
      el.hidden = hasBehavior && !entries.length && !game.message;
      let html = '<h2>Problems</h2>';
      if (status !== 'invalid' && !hasBehavior) html += `<div class="${STATUS_CLASS[status]}" role="status">${esc(STATUS_TEXT[status])}</div>`;
      const rows = entries.map(entryHTML);
      if (unlisted) rows.splice(entries.filter((e) => e.kind === 'gap').length, 0, `<li class="gap">${unlisted} more sockets to wire</li>`);
      if (rows.length) html += `<ul class="errors">${rows.join('')}</ul>`;
      if (game.message) html += `<p class="refused">${esc(game.message)}</p>`;
      el.innerHTML = html;
    },
  };
}
