// The review screen: every comment in one queue grouped by state, and for a
// resolved one the change it would land, with Accept, Reply and Discard.
import type { Anchor, Comment, State } from '../../../campaign/comments.mjs';
import { allComments, loadComments, said } from './comments.ts';
import { $, el, postJson, scheme } from './dom.ts';

interface Change {
  sha: string; commits: string[]; patch: string; before: string | null; after: string | null;
  files: { path: string; changes: { at: string; before: string | null; after: string | null }[] }[];
}

const groups: [State, string][] = [['resolved', 'To review'], ['claimed', 'Agent working'], ['queued', 'Queued'], ['open', 'Open'], ['accepted', 'Accepted'], ['discarded', 'Discarded']];
let selected: string | null = null;
// The change on screen, once loaded; Accept names its commit.
let shown: { id: string; change: Change } | null = null;
let openJob: (anchor: Anchor) => void;

const where = ({ campaign, file, job, scene, field }: Anchor) =>
  [campaign === 'main' ? file : `${campaign}/${file}`, job ?? (scene && `scene ${scene}`), field].filter(Boolean).join(' · ');
const say = (text: string) => { $('message').textContent = text; };
const current = () => allComments().find((c) => c.id === selected);

export function renderReview() {
  $('show-review').textContent = `Review ${allComments().filter((c) => c.state === 'resolved').length}`;
  if ($('review').hidden) return;
  $('queue').replaceChildren(...groups.flatMap(([state, title]) => {
    const items = allComments().filter((c) => c.state === state);
    return items.length ? [el('h2', {}, `${title} ${items.length}`), ...items.map((c) => {
      const button = el('button', { type: 'button', onclick: () => select(c.id) }, where(c.anchor));
      button.setAttribute('aria-current', String(c.id === selected));
      return button;
    })] : [];
  }));
}

function diff(change: Change) {
  const side = (className: string, text: string | null) => el('pre', { className }, text ?? '(nothing)');
  const image = (title: string, svg: string | null) => svg
    ? [el('figure', {}, el('figcaption', {}, title), el('img', { src: `data:image/svg+xml,${encodeURIComponent(svg)}`, alt: `board ${title}` }))] : [];
  return [
    el('p', { className: 'mono' }, change.commits.join('\n') || 'Already on origin/main.'),
    ...change.files.flatMap(({ path, changes }) => [el('h3', {}, path),
      ...changes.flatMap((c) => [el('h4', {}, c.at), side('removed', c.before), side('added', c.after)])]),
    ...(change.patch ? [el('h3', {}, 'Other files'), el('pre', {}, change.patch)] : []),
    el('div', { className: 'renders' }, ...image('before', change.before), ...image('after', change.after)),
  ];
}

async function select(id: string) {
  selected = id;
  shown = null;
  renderReview();
  const comment = current();
  if (!comment) { $('item').replaceChildren(); return; }
  const change = el('div');
  const reply = el('textarea', { rows: 3, id: 'reply-text' });
  reply.setAttribute('aria-label', 'Reply');
  const button = (text: string, onclick: () => void, id: string) => el('button', { type: 'button', id, onclick }, text);
  const closed = comment.state === 'accepted' || comment.state === 'discarded';
  $('item').replaceChildren(
    el('h2', {}, where(comment.anchor)), ...said(comment), reply,
    ...(comment.state === 'resolved' ? [button('Accept', () => void accept(), 'accept')] : []),
    button(comment.state === 'resolved' ? 'Reply and reopen' : 'Reply', () => void answer(comment, 'reply', { text: reply.value }), 'reply'),
    button('Open job', () => openJob(comment.anchor), 'open-job'),
    ...(closed ? [] : [button('Discard', () => void answer(comment, 'discard', {}), 'discard')]),
    change);
  if (comment.state !== 'resolved') return;
  const response = await fetch(`api/comments/${id}/review?scheme=${scheme()}`);
  const body = await response.json();
  if (selected !== id) return;
  if (!response.ok) { change.textContent = body.error; return; }
  shown = { id, change: body };
  change.replaceChildren(...diff(body));
}

async function answer(comment: Comment, action: 'reply' | 'discard', body: object) {
  try { await postJson(`api/comments/${comment.id}/${action}`, body); } catch (error) { say((error as Error).message); return; }
  await loadComments();
  await select(comment.id);
}

async function accept() {
  // Only what has been shown can be landed.
  if (!shown || shown.id !== selected) return;
  const { id, change } = shown;
  shown = null;
  ($('accept') as HTMLButtonElement).disabled = true;
  say('Rebasing, testing and pushing…');
  try {
    const result = await (await postJson(`api/comments/${id}/accept`, { sha: change.sha })).json();
    say(result.accepted ? `Landed ${change.sha.slice(0, 7)} on origin/main` : `Sent back: ${result.reason}`);
  } catch (error) {
    say((error as Error).message);
  }
  await loadComments();
  await select(id);
}

export function initReview(open: (anchor: Anchor) => void) {
  openJob = (anchor) => { toggle(false); open(anchor); };
  const toggle = (on: boolean) => {
    $('review').hidden = !on;
    $('editor').hidden = on;
    renderReview();
    if (on) void select(selected ?? allComments().find((c) => c.state === 'resolved')?.id ?? allComments()[0]?.id);
  };
  $('show-review').onclick = () => toggle(!!$('review').hidden);
  addEventListener('keydown', (event) => {
    if ($('review').hidden || event.ctrlKey || event.metaKey || (event.target as Element).matches('textarea, input')) return;
    const id = { a: 'accept', r: 'reply', o: 'open-job' }[event.key];
    if (!id) return;
    event.preventDefault();
    if (id === 'reply' && !($('reply-text') as HTMLTextAreaElement | null)?.value) $('reply-text')?.focus();
    else document.getElementById(id)?.click();
  });
}
