// The comment pane: the thread on the selected job, scene or shift, a box for a
// new comment on it or one of its fields, and Send to agent.
import type { Anchor, Comment } from '../../../campaign/comments.mjs';
import { elementName } from '../../start-term.ts';
import type { Element } from '../../start-term.ts';
import { $, el, postJson } from './dom.ts';

let comments: Comment[] = [];
// What is selected, and the field a new comment is about.
let target: Anchor | null = null;
let redraw = () => {};
// The selected scene's beats, which number a comment's beat by where it is now.
let beats: { id: string }[] = [];
// Open comments the operator has ticked or unticked.
const ticked = new Map<string, boolean>();

const about = (c: Comment, a: Anchor) => c.anchor.campaign === a.campaign && c.anchor.file === a.file
  && (a.job === undefined || c.anchor.job === a.job) && (a.scene === undefined || c.anchor.scene === a.scene);
const closed = (c: Comment) => c.state === 'landed' || c.state === 'discarded';

// How many comments on the anchor still want something.
export const waiting = (anchor: Anchor) => comments.filter((c) => !closed(c) && about(c, anchor)).length;

export const allComments = () => comments;

// A comment's text, replies and resolution.
export const said = (c: Comment) => [
  el('p', {}, c.text),
  ...c.replies.map((r) => el('p', {}, `${r.author}: ${r.text}`)),
  ...(c.resolution ? [el('p', {}, `${c.resolution.by} resolved in ${c.resolution.commit.slice(0, 7)}: ${c.resolution.note}`)] : []),
  ...(c.resolution?.landed ? [el('p', {}, `Landed in ${c.resolution.landed.slice(0, 7)}`)] : []),
];

const box = () => $('comment-text') as HTMLTextAreaElement;

export function showComments(anchor: Anchor, shown: { id: string }[] = []) {
  beats = shown;
  if (target && JSON.stringify({ ...target, field: undefined, element: undefined }) !== JSON.stringify(anchor)) box().value = '';
  target = anchor;
  render();
}

export function setCommentField(field: string | undefined) {
  if (!target) return;
  target = { ...target, field, element: undefined };
  render();
}

// A new comment is about this element of the job's board.
export function setCommentElement(element: Element) {
  if (!target) return;
  target = { ...target, field: undefined, element };
  render();
  window.focus();
  startComment();
}

// A job's comments on board elements that still want something, in the pane's order.
export const boardComments = (anchor: Anchor) => comments.filter((c) => c.anchor.element && !closed(c) && about(c, anchor))
  .map((c) => ({ element: c.anchor.element as Element, text: c.text }));

export function startComment() { box().focus(); }

function thread(c: Comment) {
  const pick = c.state === 'open' ? Object.assign(document.createElement('input'), {
    type: 'checkbox', checked: ticked.get(c.id) ?? c.author === 'operator',
    onchange: () => { ticked.set(c.id, pick!.checked); render(); },
  }) : null;
  const where = [target!.job ?? target!.scene ? '' : c.anchor.job ?? c.anchor.scene ?? 'shift',
    c.anchor.beat === undefined ? '' : `beat ${beats.findIndex((b) => b.id === c.anchor.beat) + 1 || c.anchor.beat}`, c.anchor.field ?? '',
    c.anchor.element ? elementName(c.anchor.element as Element) : ''].filter(Boolean).join(' · ');
  return el('article', { className: c.state },
    el('header', {}, ...(pick ? [pick, ' '] : []), `${c.author} · ${new Date(c.at).toLocaleString()} · ${c.state}`),
    ...(where ? [el('small', {}, where)] : []),
    ...said(c));
}

function render() {
  if (!target) return;
  const mine = comments.filter((c) => about(c, target!) && !closed(c));
  $('threads').replaceChildren(...(mine.length ? mine.map(thread) : [el('p', {}, 'No comments.')]));
  box().placeholder = `Comment on ${target.element ? elementName(target.element as Element) : target.field ?? target.job ?? target.scene ?? 'the shift'}…`;
  const chosen = mine.filter((c) => c.state === 'open' && (ticked.get(c.id) ?? c.author === 'operator'));
  const send = $('send') as HTMLButtonElement;
  send.textContent = `Send to agent (${chosen.length})`;
  send.disabled = !chosen.length;
  send.onclick = () => act(() => postJson('api/comments/queue', { ids: chosen.map((c) => c.id) }));
}

async function act(request: () => Promise<unknown>) {
  try { await request(); } catch (error) { $('message').textContent = (error as Error).message; }
  await loadComments();
}

// Agents write to the log too, so this runs again whenever the page is focused.
export async function loadComments() {
  comments = await (await fetch('api/comments')).json();
  render();
  redraw();
}

export function initComments(changed: () => void) {
  redraw = changed;
  $('add-comment').onclick = () => {
    const text = box().value.trim();
    if (text && target) void act(async () => { await postJson('api/comments', { anchor: target, text }); box().value = ''; });
  };
}
