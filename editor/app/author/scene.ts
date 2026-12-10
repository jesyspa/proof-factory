// The scene screen: the selected beat in the player's 16:9 frame, the beats as
// a filmstrip, and the beat's fields. Clicking something on the preview's board
// toggles it in `focus`.
import { parseChapter } from '../../../campaign/schema.mjs';
import type { Beat, Chapter, Scene, SceneBoard } from '../../../campaign/schema.mjs';
import { Shift } from '../../level.ts';
import { PALETTES } from '../canvas/theme.ts';
import { prose } from '../interact/dialog.ts';
import { bubbleRoom } from '../scenes/bubble.ts';
import { drawBoard, sceneLayout, stageBoard } from '../scenes/draw.ts';
import type { BoardDrawing } from '../scenes/draw.ts';
import { edit, field, input, toggle, words } from './fields.ts';
import { el, scheme } from './dom.ts';
import { setKey, toggled } from './model.ts';

const sceneOrder = ['id', 'before', 'title', 'card', 'introduces', 'beats', 'short'];
const beatOrder = ['id', 'text', 'board', 'bubble'];
const boardOrder = ['statement', 'term', 'focus', 'play', 'spelledOut', 'values', 'upper'];

// Random, so that a deleted beat's id does not come back under its comments.
const newBeatId = () => `b${Math.random().toString(36).slice(2, 7)}`;

// The beat on screen, kept while the same scene is redrawn.
let current = 0;
let of: Scene | undefined;
// Whether the short version is the one being edited.
let editingShort = false;

export function sceneEditor(chapter: Chapter, scene: Scene, pickBeat: (beat: string) => void, rebuild: () => void) {
  if (of !== scene || !scene.short) editingShort = false;
  const beats = () => editingShort ? scene.short! : scene.beats;
  current = of === scene ? Math.min(current, beats().length - 1) : 0;
  of = scene;
  const frame = el('div', { className: 'scene-frame' });
  const strip = el('div', { className: 'filmstrip' });
  const form = el('div');
  const beat = (): Beat => beats()[current];
  const select = (i: number) => { current = i; paint(); fill(); pickBeat(beat().id); };
  // A change of which beats there are, or their order, which the tree and checks follow.
  const reorder = (from: number, to: number) => {
    beats().splice(to, 0, ...beats().splice(from, 1));
    edit();
    select(to);
  };

  function drawings(): (BoardDrawing | Error | null)[] {
    let shift: Shift;
    try { shift = new Shift(parseChapter(chapter, chapter.id)); } catch (error) { return beats().map(() => error as Error); }
    const anchor = shift.anchor(scene.before), room = bubbleRoom(beats());
    let layout: ReturnType<typeof sceneLayout> | undefined;
    // A beat that fails to draw shows its own error below.
    try { layout = sceneLayout(shift, anchor, beats(), scene.card); } catch { /* as above */ }
    return beats().map(({ bubble }, i) => {
      const placed = layout?.beats[i], board = placed?.board ?? stageBoard(beats(), i, scene.card);
      if (!board) return null;
      try {
        const drawing = drawBoard(shift, anchor, board, PALETTES[scheme()], { bubble, room });
        return placed ? { ...drawing, viewBox: placed.viewBox } : drawing;
      } catch (error) { return error as Error; }
    });
  }

  // Each drawing clips by id, so each copy on the page needs its own.
  const svg = (drawing: BoardDrawing, id: string) =>
    `<svg class="scene-board" viewBox="${drawing.viewBox}" xmlns="http://www.w3.org/2000/svg">${drawing.markup.replaceAll('scene-frame', id)}${drawing.bubble}</svg>`;

  function paint() {
    const drawn = drawings();
    const shown = drawn[current];
    const stage = el('div', { className: 'stage' });
    if (shown instanceof Error) stage.append(el('p', { className: 'bad' }, shown.message));
    else if (shown) {
      stage.innerHTML = svg(shown, 'preview-clip');
      if (beat().board) stage.onclick = (event) => {
        for (let at = event.target as Element | null; at && at !== stage; at = at.parentElement) {
          for (const kind of ['outlet', 'socket', 'node', 'wire']) {
            const name = shown.names.get(`${kind}:${at.getAttribute(`data-${kind}`)}`);
            if (name === undefined) continue;
            const board = beat().board!;
            setKey(board, 'focus', toggled(board.focus, name), boardOrder);
            edit();
            fill();
            return;
          }
        }
      };
    } else if (scene.card && current === 0) stage.append(el('h2', {}, chapter.title));
    const caption = el('div', { className: 'caption' });
    caption.innerHTML = prose(beat().text);
    frame.classList.toggle('boardless', !shown && !(scene.card && current === 0));
    frame.replaceChildren(stage, caption);

    strip.replaceChildren(...beats().map((b, i) => {
      const thumb = el('button', { type: 'button', draggable: true, onclick: () => select(i) });
      const drawing = drawn[i];
      if (drawing && !(drawing instanceof Error)) thumb.innerHTML = svg(drawing, `thumb-clip-${i}`);
      thumb.append(el('span', {}, `${i + 1} · ${b.text}`));
      thumb.setAttribute('aria-current', String(i === current));
      thumb.ondragstart = (event) => event.dataTransfer!.setData('text/beat', String(i));
      thumb.ondragover = (event) => event.preventDefault();
      thumb.ondrop = (event) => {
        event.preventDefault();
        const from = event.dataTransfer!.getData('text/beat');
        if (from !== '') reorder(Number(from), i);
      };
      return thumb;
    }), el('button', {
      type: 'button', onclick: () => {
        // A new beat starts from the board of the one it follows.
        const { board } = beat();
        beats().splice(current + 1, 0, { id: newBeatId(), text: 'New beat.', ...(board ? { board: structuredClone(board) } : {}) });
        edit();
        select(current + 1);
      },
    }, '+ beat'));
  }

  function boardFields(board: SceneBoard) {
    const detached = typeof board.term !== 'string';
    let isDetached = detached;
    let term = typeof board.term === 'string' ? board.term : board.term.detached;
    const setTerm = () => { board.term = isDetached ? { detached: term } : term; };
    const focus = input('focus', (board.focus ?? []).join(', '), (v) => {
      setKey(board, 'focus', words(v).length ? words(v) : undefined, boardOrder);
    }, { mono: true, key: 'board.focus' });
    return [
      input('statement', board.statement, (v) => { board.statement = v; }, { long: true, mono: true, key: 'board.statement' }),
      input('term', term, (v) => { term = v; setTerm(); }, { long: true, mono: true, key: 'board.term' }),
      field('', toggle('detached', 'checkbox', detached, (v) => { isDetached = v; setTerm(); })),
      focus,
      field('spelledOut', el('span', { className: 'checks' },
        toggle('spelled out', 'checkbox', !!board.spelledOut, () => setKey(board, 'spelledOut', board.spelledOut ? undefined : true, boardOrder), 'spelledOut')), 'board.spelledOut'),
      field('upper', el('span', { className: 'checks' },
        toggle('show upper layers', 'checkbox', !!board.upper, () => setKey(board, 'upper', board.upper ? undefined : true, boardOrder), 'upper')), 'board.upper'),
      field('play', el('span', { className: 'checks' }, ...([undefined, 'deliver', 'run', 'seal'] as const).map((play) =>
        toggle(play ?? 'none', 'radio', board.play === play, () => setKey(board, 'play', play, boardOrder), 'play'))), 'board.play'),
    ];
  }

  function fill() {
    const b = beat(), bubble = b.bubble;
    form.replaceChildren(
      field('beat', el('span', {}, `${current + 1} of ${beats().length} `, el('button', {
        type: 'button', disabled: beats().length === 1,
        onclick: () => { beats().splice(current, 1); edit(); select(Math.max(0, current - 1)); },
      }, 'Delete beat'))),
      input('text', b.text, (v) => { b.text = v; }, { long: true }),
      field('board', toggle('has a board', 'checkbox', !!b.board, (v) => {
        setKey(b, 'board', v ? { statement: '(p : Prop) (hp : p) : p', term: 'hp' } : undefined, beatOrder);
        fill();
      }), 'board'),
      ...(b.board ? boardFields(b.board) : []),
      ...(bubble || stageBoard(beats(), current) ? [field('bubble', toggle('has a bubble', 'checkbox', !!bubble, (v) => {
        setKey(b, 'bubble', v ? { text: 'Output', ports: ['output'] } : undefined, beatOrder);
        fill();
      }), 'bubble')] : []),
      ...(bubble ? [
        input('bubble text', bubble.text, (v) => { bubble.text = v; }, { key: 'bubble.text' }),
        input('bubble ports', bubble.ports.join(', '), (v) => { bubble.ports = words(v); }, { mono: true, key: 'bubble.ports' }),
      ] : []));
  }

  const before = el('select', { onchange: () => { scene.before = before.value; edit(); rebuild(); } },
    ...[...chapter.levels.map((job) => ({ id: job.id, title: job.title })), { id: 'end', title: 'after the last level' }]
      .map(({ id, title }) => el('option', { value: id, selected: id === scene.before }, title)));
  paint();
  fill();
  return {
    repaint: paint,
    beat: beat().id,
    nodes: [
      el('div', { className: 'scene-bar' },
        'before ', before, ' ',
        el('button', {
          type: 'button', onclick: () => {
            sessionStorage.setItem('play', JSON.stringify({ chapter, scene: scene.id }));
            open('play.html');
          },
        }, 'Play scene')),
      ...(scene.short ? [el('div', { className: 'scene-bar' }, 'version ', ...([false, true] as const).map((short) =>
        toggle(short ? 'short' : 'full', 'radio', editingShort === short, () => { editingShort = short; current = 0; rebuild(); }, 'version')))] : []),
      frame, strip,
      input('title', scene.title ?? '', (v) => setKey(scene, 'title', v.trim() ? v : undefined, sceneOrder)),
      field('card', toggle('title card first', 'checkbox', !!scene.card, (v) => setKey(scene, 'card', v || undefined, sceneOrder)), 'card'),
      field('introduces', el('span', { className: 'checks' },
        el('input', {
          type: 'text', value: scene.introduces ?? '', size: 16, placeholder: 'none',
          onchange: (event: Event) => {
            const key = (event.target as HTMLInputElement).value.trim();
            setKey(scene, 'introduces', key || undefined, sceneOrder);
            // A key without a short version does nothing, and a short version without a key is invalid.
            if (key && !scene.short) setKey(scene, 'short', structuredClone(scene.beats).map((b) => ({ ...b, id: newBeatId() })), sceneOrder);
            if (!key) { setKey(scene, 'short', undefined, sceneOrder); editingShort = false; }
            edit();
            rebuild();
          },
        })), 'introduces'),
      form,
    ],
  };
}
