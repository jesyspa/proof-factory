// The full-screen player: one beat at a time, a caption under a board.
import type { Scene } from '../../../campaign/schema.mjs';
import type { Shift } from '../../level.ts';
import type { Rect } from '../board.ts';
import { sameFloor } from '../canvas/framing.ts';
import type { BoardPose, SceneLanding } from '../canvas/framing.ts';
import { esc } from '../canvas/render.ts';
import type { Palette } from '../canvas/theme.ts';
import { prose } from '../interact/dialog.ts';
import { bubbleRoom } from './bubble.ts';
import { drawBoard, stageBoard, stageSize } from './draw.ts';

export function setupScenes(dialog: HTMLDialogElement, palette: () => Palette) {
  dialog.innerHTML = `<div class="scene-stage" inert></div><div class="scene-caption prose" aria-live="polite"></div>
    <div class="scene-controls"><span class="scene-dots" aria-hidden="true"></span>
      <button type="button" data-step="back">Back</button><button type="button" data-step="skip">Skip</button>
      <button type="button" data-step="next" class="primary"></button></div>`;
  const stage = dialog.querySelector<HTMLElement>('.scene-stage')!;
  const caption = dialog.querySelector<HTMLElement>('.scene-caption')!;
  const dots = dialog.querySelector<HTMLElement>('.scene-dots')!;
  const button = (step: string) => dialog.querySelector<HTMLButtonElement>(`[data-step="${step}"]`)!;
  let playing: { shift: Shift; number: number; scene: Scene; beat: number; last: string; tall: boolean; size: { w: number; h: number }; done(from?: BoardPose): void } | undefined;
  let floor: Rect | undefined;

  function show() {
    const { shift, number, scene, beat, last } = playing!;
    const { text, bubble } = scene.beats[beat];
    const board = stageBoard(scene.beats, beat, scene.card), card = scene.card && beat === 0;
    // With nothing for the stage, the text takes it.
    dialog.classList.toggle('boardless', !board && !card);
    // One beat with a tall board puts the text beside them all, so it stays put.
    dialog.classList.toggle('tall', !!(board || card) && playing!.tall);
    stage.classList.toggle('titled', !!card);
    stage.innerHTML = card ? `<div class="scene-card"><p>Topic</p><h2>${esc(shift.chapter.title)}</h2></div>` : '';
    floor = undefined;
    if (board) {
      const drawing = drawBoard(shift, shift.anchor(scene.before), board, palette(), { bubble, room: bubbleRoom(scene.beats), stage: playing!.size });
      floor = drawing.floor;
      stage.insertAdjacentHTML('beforeend', `<svg class="scene-board" viewBox="${drawing.viewBox}" xmlns="http://www.w3.org/2000/svg">${drawing.markup}${drawing.animation}${drawing.bubble}</svg>`);
    }
    // Every caption of the scene takes the same place, the current one shown,
    // so the caption area is the height of the longest and the board keeps its scale.
    caption.innerHTML = scene.beats.map((b, i) => i === beat ? `<div class="scene-line">${prose(text)}</div>`
      : `<div class="scene-line" aria-hidden="true">${prose(b.text)}</div>`).join('');
    dots.innerHTML = scene.beats.map((_, i) => `<i${i === beat ? ' class="current"' : ''}></i>`).join('');
    button('back').disabled = beat === 0;
    button('next').textContent = beat === scene.beats.length - 1 ? last : 'Next';
  }

  function finish() {
    const current = playing;
    if (!current) return;
    const svg = dialog.open ? stage.querySelector<SVGSVGElement>('svg') : null;
    const screen = svg?.getScreenCTM();
    let from: BoardPose | undefined;
    if (floor && svg && screen && screen.a > 0) {
      const center = svg.createSVGPoint();
      center.x = floor.x + floor.w / 2;
      center.y = floor.y + floor.h / 2;
      from = { floor, center: center.matrixTransform(screen), scale: screen.a };
    }
    playing = undefined;
    dialog.close();
    current.done(from);
  }

  function step(by: number) {
    if (!playing) return;
    const beat = playing.beat + by;
    if (beat >= playing.scene.beats.length) finish();
    else if (beat >= 0) { playing.beat = beat; show(); }
  }

  dialog.addEventListener('click', (event) => {
    const pressed = (event.target as Element).closest<HTMLElement>('[data-step]')?.dataset.step;
    if (pressed === 'skip') finish();
    else step(pressed === 'back' ? -1 : 1);
    if (playing) dialog.focus();
  });
  dialog.addEventListener('keydown', (event) => {
    // A focused button keeps its own Space.
    const back = event.key === 'ArrowLeft';
    if (!back && event.key !== 'ArrowRight' && !(event.key === ' ' && event.target === dialog)) return;
    event.preventDefault();
    if (!event.repeat) step(back ? -1 : 1);
  });
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); finish(); });
  dialog.addEventListener('close', () => { if (!dialog.open) finish(); });

  // Plays `scene` of the shift numbered `number`; `last` names the button
  // that leaves its final beat. On finish or skip, return the board's screen pose if it showed one.
  return (shift: Shift, number: number, scene: Scene, last: string, landing?: SceneLanding) => new Promise<BoardPose | undefined>((done) => {
    finish();
    // Every beat's board is drawn at the size of the largest. A tall one takes
    // the window's height, with the text beside it.
    const size = stageSize(shift, shift.anchor(scene.before), scene.beats, palette(), scene.card);
    const tall = size.h > size.w;
    // Leave room for the incoming controls on every beat, not just at the cut.
    const top = landing && size.floor && sameFloor(size.floor, landing.floor) ? landing.top : 0;
    stage.style.setProperty('--landing-top', `${top}px`);
    playing = { shift, number, scene, beat: 0, last, tall, size, done };
    dialog.setAttribute('aria-label', scene.title ?? shift.chapter.title);
    show();
    dialog.showModal();
    dialog.focus();
  });
}
