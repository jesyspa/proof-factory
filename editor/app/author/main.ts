// The campaign editor's job screen: the tree of both campaigns in play order, a
// form for the selected job with live checks, and a bar with the working
// tree's state. Edits stay in the page until Save writes the shift file.
import { allBeats, anchorPlace } from '../../../campaign/schema.mjs';
import type { CampaignManifest, Chapter, Level } from '../../../campaign/schema.mjs';
import { checkShift } from '../../check.ts';
import type { BoardHost } from './board.ts';
import { boardComments, initComments, loadComments, setCommentElement, showComments, startComment, waiting } from './comments.ts';
import { $, el } from './dom.ts';
import { field, input, onEdit, toggle, words } from './fields.ts';
import { initReview, renderReview } from './review.ts';
import { sceneEditor } from './scene.ts';
import { addJob, addScene, deleteJob, deleteScene, identities, move, renameJob, renameScene, rows, setField, toggled } from './model.ts';
import type { Refusal, Row } from './model.ts';

// A shift file as loaded, with the page's edits.
interface Draft { file: string; dir: string; chapter: Chapter; version: string; saved: string; was: ReturnType<typeof identities> }
interface Selection { draft: Draft; row: Row | null }

// A shift is listed under the first campaign that has it.
const campaigns = [
  { dir: '', manifest: 'campaign.json', title: 'Main campaign' },
  { dir: '', manifest: 'classic.json', title: 'Classic campaign only' },
  { dir: 'cub-fp-2026/', manifest: 'cub-fp-2026/campaign.json', title: 'cub-fp-2026' },
];
// A shift's file is fetched when it is first opened.
interface Entry { file: string; dir: string; title: string; draft?: Draft }
const lists: { title: string; entries: Entry[] }[] = [];
const open = new Set<Draft>();
let selection: Selection | null = null;
// The job whose starting board is open in place of its form.
let boardOf: Level | null = null;
let dragged: { draft: Draft; row: Row } | null = null;

const saveButton = $('save') as HTMLButtonElement;
const say = (text: string) => { $('message').textContent = text; };
const dirty = (draft: Draft) => JSON.stringify(draft.chapter) !== draft.saved;

// A shift file, or one of its jobs or scenes, as comments name it.
const anchorFor = ({ file }: { file: string }, row: Row | null = null) => ({
  ...anchorPlace(file),
  ...(row?.kind === 'job' ? { job: row.id } : row?.kind === 'scene' ? { scene: row.id } : {}),
});
const count = (n: number) => n ? [el('em', {}, ` ${n}`)] : [];

async function load(file: string, dir: string): Promise<Draft> {
  const response = await fetch(`api/file/campaign/${file}`);
  if (!response.ok) throw new Error(`${file}: ${response.status}`);
  const chapter: Chapter = await response.json();
  return { file, dir, chapter, version: response.headers.get('etag')!, saved: JSON.stringify(chapter), was: identities(chapter) };
}

function renderTree() {
  $('tree').replaceChildren(...lists.flatMap(({ title, entries }) => [
    el('h2', {}, title),
    ...entries.flatMap((entry) => {
      const { draft } = entry;
      const shown = draft && open.has(draft);
      const current = (row: Row | null) => String(!!draft && selection?.draft === draft && key(selection.row) === key(row));
      const shift = el('button', { type: 'button', onclick: () => void toggleShift(entry) },
        `${shown ? '▾' : '▸'} ${draft?.chapter.title ?? entry.title}${draft && dirty(draft) ? ' •' : ''}`, ...count(waiting(anchorFor(entry))));
      shift.setAttribute('aria-current', current(null));
      return [shift, ...(shown ? rows(draft.chapter).map((row) => treeRow(draft, row, current(row))) : [])];
    }),
  ]));
}

// Opens and selects a shift; closes it when it is already selected.
async function toggleShift(entry: Entry) {
  const draft = entry.draft ??= await load(entry.file, entry.dir);
  if (open.has(draft) && selection?.draft === draft && !selection.row) open.delete(draft);
  else open.add(draft);
  select(draft, null);
}
const key = (row: Row | null) => row === null ? '' : row.kind === 'end' ? 'end' : `${row.kind}:${row.id}`;

function treeRow(draft: Draft, row: Row, current: string) {
  const text = row.kind === 'end' ? 'after the last level' : row.kind === 'scene' ? `▸ ${row.title}` : `${row.number}  ${row.title}`;
  const button = el('button', { type: 'button', className: `row ${row.kind}`, draggable: row.kind !== 'end' }, text);
  if (row.kind !== 'end') button.append(...count(waiting(anchorFor(draft, row))));
  button.setAttribute('aria-current', current);
  if (row.kind !== 'end') button.onclick = () => select(draft, row);
  button.ondragstart = (event) => { dragged = { draft, row }; event.dataTransfer!.setData('text/plain', text); };
  button.ondragover = (event) => event.preventDefault();
  button.ondrop = (event) => {
    event.preventDefault();
    if (!dragged) return;
    const refusal = dragged.draft !== draft ? { code: 'other-topic', text: 'Levels and scenes stay in their topic' } : move(draft.chapter, dragged.row, row);
    dragged = null;
    say(refusal?.text ?? '');
    if (!refusal) changed(draft);
  };
  return button;
}

function select(draft: Draft, row: Row | null) {
  selection = { draft, row };
  boardOf = null;
  say('');
  renderTree();
  renderForm();
}

let pending: ReturnType<typeof setTimeout> | undefined;
// Redraws the screen's own pictures, which follow its fields.
let repaint = () => {};
function changed(draft: Draft) {
  renderTree();
  saveButton.disabled = !dirty(draft);
  clearTimeout(pending);
  pending = setTimeout(() => { repaint(); renderChecks(); }, 300);
}
onEdit(() => changed(selection!.draft));

// After adding, deleting or renaming: why it was refused, or the row to show.
function restructured(refusal: Refusal | null, kind?: 'job' | 'scene', id?: string) {
  const { draft } = selection!;
  if (refusal !== null) {
    renderForm();
    say(refusal.text);
    return;
  }
  open.add(draft);
  changed(draft);
  select(draft, rows(draft.chapter).find((r) => r.kind === kind && r.id === id) ?? null);
}
const action = (text: string, onclick: () => void) => el('button', { type: 'button', onclick }, text);
// An id is renamed when the field is left, not as it is typed.
function idField(id: string, rename: (to: string) => void) {
  const control = document.createElement('input');
  Object.assign(control, { type: 'text', value: id, name: 'id', className: 'mono', onchange: () => rename(control.value.trim()) });
  control.setAttribute('aria-label', 'id');
  return field('id', control);
}
function newScene(chapter: Chapter, before: string) {
  const scene = addScene(chapter, before);
  if ('text' in scene) restructured(scene);
  else restructured(null, 'scene', scene.id);
}

const features = ['build', 'lambda', 'blueprint', 'match', 'self', 'pi', 'numerals', 'map', 'bind'] as const;

function jobForm(chapter: Chapter, job: Level): Node[] {
  const optional = (key: 'intro' | 'outro' | 'leanNote', name: string) =>
    input(name, job[key] ?? '', (v) => setField(job, key, v.trim() ? v : undefined), { long: true, key });
  const names = (key: 'noInfer' | 'highlights' | 'showNames') =>
    input(key, (job[key] ?? []).join(', '), (v) => {
      // A noInfer entry is a block and an index, so only commas separate them.
      const list = key === 'noInfer' ? v.split(',').map((s) => s.trim()).filter(Boolean) : words(v);
      setField(job, key, list.length ? list : undefined);
    }, { mono: true });
  const detached = typeof job.start === 'object';
  let isDetached = detached;
  let start = typeof job.start === 'object' ? job.start.detached : job.start ?? '';
  const setStart = () => setField(job, 'start', !start.trim() ? undefined : isDetached ? { detached: start } : start);
  const startRow = input('start', start, (v) => { start = v; setStart(); }, { mono: true });
  startRow.append(el('span'), toggle('detached', 'checkbox', detached, (v) => { isDetached = v; setStart(); }));
  return [
    idField(job.id, (to) => {
      const refusal = renameJob(chapter, job.id, to);
      restructured(refusal, 'job', to);
      if (!refusal) say('Renamed. Players lose their progress on the old id.');
    }),
    field('', el('span', { className: 'checks' },
      action('+ level after', () => restructured(null, 'job', addJob(chapter, job.id).id)),
      action('+ scene before', () => newScene(chapter, job.id)),
      action('Delete level', () => restructured(deleteJob(chapter, job.id))))),
    input('title', job.title, (v) => { job.title = v; }),
    field('kind', el('span', { className: 'checks' },
      ...(['theorem', 'def'] as const).map((kind) => toggle(kind, 'radio', job.kind === kind, () => { job.kind = kind; })),
      toggle('star', 'checkbox', !!job.star, (v) => setField(job, 'star', v || undefined)),
      toggle('hide blocks', 'checkbox', !!job.hideBlocks, (v) => setField(job, 'hideBlocks', v || undefined)),
      toggle('name note', 'checkbox', !!job.nameNote, (v) => setField(job, 'nameNote', v || undefined))), 'kind'),
    input('statement', job.statement, (v) => { job.statement = v; }, { long: true, mono: true }),
    field('allows', el('span', { className: 'checks' },
      ...features.map((name) => toggle(name, 'checkbox', !!job.allows[name], (v) => { job.allows[name] = v; }))), 'allows'),
    input('constants', job.allows.constants.join(', '), (v) => { job.allows.constants = words(v); }, { mono: true, key: 'allows.constants' }),
    optional('intro', 'intro'),
    input('solution', job.solution, (v) => { job.solution = v; }, { long: true, mono: true }),
    startRow,
    optional('outro', 'outro'),
    optional('leanNote', 'lean note'),
    names('noInfer'),
    names('showNames'),
    names('highlights'),
    ...(job.startingBlocks ? [field('blocks', el('span', {}, `${job.startingBlocks.length} starting blocks`))] : []),
    field('board', el('span', {}, action('Edit starting board', () => { boardOf = job; renderForm(); }))),
  ];
}

// The board runs in a frame, on the game's own page, and writes to the draft.
function boardScreen(draft: Draft, job: Level, row: Row): Node[] {
  const host: BoardHost = {
    chapter: draft.chapter,
    job: job.id,
    write(start) {
      for (const key of ['startingBlocks', 'start'] as const) setField(job, key, start[key]);
      changed(draft);
    },
    highlight(name) {
      setField(job, 'highlights', toggled(job.highlights, name));
      changed(draft);
    },
    pins: () => boardComments(anchorFor(draft, row)),
    comment: setCommentElement,
  };
  Object.assign(window, { boardHost: host });
  return [
    el('p', {}, action('‹ Fields', () => { boardOf = null; renderForm(); }), ` ${job.title} · board`),
    el('iframe', { src: 'board.html', title: 'Starting board' }),
  ];
}

function renderForm() {
  const { draft, row } = selection!;
  const { chapter } = draft;
  let controls: Node[];
  repaint = () => {};
  let beat: string | undefined;
  const onBoard = boardOf;
  if (row?.kind === 'job') controls = onBoard ? boardScreen(draft, onBoard, row) : jobForm(chapter, chapter.levels.find((l) => l.id === row.id)!);
  else if (row?.kind === 'scene') {
    const scene = chapter.scenes!.find((s) => s.id === row.id)!;
    const editor = sceneEditor(chapter, scene, (beat) => showComments({ ...anchorFor(draft, row), beat }, allBeats(scene)), renderForm);
    repaint = editor.repaint;
    controls = [
      idField(scene.id, (to) => restructured(renameScene(chapter, scene.id, to), 'scene', to)),
      field('', el('span', {}, action('Delete scene', () => { deleteScene(chapter, scene.id); restructured(null); }))),
      ...editor.nodes,
    ];
    beat = editor.beat;
  } else {
    controls = [
      field('file', el('span', { className: 'mono' }, `campaign/${draft.file}`)),
      input('title', chapter.title, (v) => { chapter.title = v; }),
      input('intro', chapter.intro, (v) => { chapter.intro = v; }, { long: true }),
      field('', el('span', { className: 'checks' },
        action('+ level', () => restructured(null, 'job', addJob(chapter).id)),
        action('+ scene at the end', () => newScene(chapter, 'end')))),
    ];
  }
  $('form').classList.toggle('board', !!onBoard);
  $('form').replaceChildren(...controls, field('checks', el('div', { id: 'checks' })));
  showComments({ ...anchorFor(draft, row), ...(beat === undefined ? {} : { beat }) },
    row?.kind === 'scene' ? allBeats(chapter.scenes!.find((s) => s.id === row.id)!) : []);
  saveButton.disabled = !dirty(draft);
  clearTimeout(pending);
  pending = setTimeout(renderChecks);
}

function renderChecks() {
  const out = document.getElementById('checks');
  if (!out || !selection) return;
  const { draft, row } = selection;
  const job = row?.kind === 'job' ? row.id : undefined;
  const line = (ok: boolean, text: string, check?: string) => {
    const node = el('p', { className: ok ? 'ok' : 'bad' }, `${ok ? '✓' : '✗'} ${text}`);
    if (check) node.dataset.check = check;
    return node;
  };
  try {
    // Type-checking one job keeps typing responsive; Save checks them all.
    const problems = checkShift(draft.chapter, draft.file, { vocabulary: draft.dir === '', job: job ?? '' });
    const scene = row?.kind === 'scene' ? row.id : undefined;
    const mine = problems.filter((p) => job ? p.job === job : scene === undefined || p.scene === scene);
    out.replaceChildren(line(true, 'elaborates'),
      ...(job && !mine.some((p) => p.field === 'solution') ? [line(true, 'solution completes the level', 'solution')] : []),
      ...mine.map((p) => line(false, `${job ? '' : `${p.job ?? p.scene ?? 'shift'} `}${p.field}: ${p.message}`)));
  } catch (error) {
    out.replaceChildren(line(false, (error as Error).message));
  }
}

async function save() {
  const draft = selection?.draft;
  if (!draft || !dirty(draft)) return;
  const sent = JSON.stringify(draft.chapter);
  const now = identities(draft.chapter);
  const body = { chapter: draft.chapter, was: draft.was(), discard: [] as string[] };
  const put = () => fetch(`api/file/campaign/${draft.file}`, {
    method: 'PUT', headers: { 'content-type': 'application/json', 'if-match': draft.version }, body: JSON.stringify(body),
  });
  let response = await put();
  if (response.status === 409) {
    const { error, orphans } = await response.json();
    if (!confirm(`${error}\n\nSave and discard these comments?`)) { say('Not saved'); return; }
    body.discard = orphans;
    response = await put();
  }
  if (!response.ok) { say(`Not saved: ${(await response.json()).error}`); return; }
  draft.was = now;
  draft.version = response.headers.get('etag')!;
  draft.saved = sent;
  changed(draft);
  say(`Saved campaign/${draft.file}`);
  await Promise.all([status(), loadComments()]);
}

async function status() {
  const { tree } = await (await fetch('api/status')).json();
  $('tree-state').textContent = tree
    ? `${tree.branch} · ${tree.changed} uncommitted · ${tree.ahead} ahead, ${tree.behind} behind origin/main` : 'not a git tree';
}

saveButton.onclick = save;
addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === 's') { event.preventDefault(); void save(); return; }
  const typing = (event.target as Element).matches('textarea, input[type=text]');
  if (event.key === 'Escape' && typing) (event.target as HTMLElement).blur();
  else if (event.key === 'c' && !typing && !event.ctrlKey && !event.metaKey) { event.preventDefault(); startComment(); }
});
addEventListener('beforeunload', (event) => {
  if (lists.some((l) => l.entries.some(({ draft }) => draft && dirty(draft)))) event.preventDefault();
});
addEventListener('focus', () => { void status(); void loadComments(); });
initComments(() => {
  renderTree();
  renderReview();
  (document.querySelector('iframe')?.contentWindow as { redrawPins?: () => void } | undefined)?.redrawPins?.();
});
// A comment's job or scene on the editing screen.
initReview(async ({ campaign, file, job, scene }) => {
  const path = `${campaign === 'main' ? '' : `${campaign}/`}${file}`;
  const entry = lists.flatMap((l) => l.entries).find((e) => e.file === path);
  if (!entry) return;
  const draft = entry.draft ??= await load(entry.file, entry.dir);
  open.add(draft);
  select(draft, rows(draft.chapter).find((r) => r.kind !== 'end' && r.id === (job ?? scene)) ?? null);
});

for (const { dir, manifest: name, title } of campaigns) {
  const manifest: CampaignManifest = await (await fetch(`/campaign/${name}`)).json();
  const listed = new Set(lists.flatMap((l) => l.entries.map((e) => e.file)));
  lists.push({ title, entries: manifest.chapters.map((file, i) => ({ file: `${dir}${file}`, dir, title: manifest.outline[i].title }))
    .filter((e) => !listed.has(e.file)) });
}
const first = lists[0].entries[0];
const draft = first.draft = await load(first.file, first.dir);
open.add(draft);
select(draft, rows(draft.chapter).find((r) => r.kind === 'job')!);
await Promise.all([status(), loadComments()]);
