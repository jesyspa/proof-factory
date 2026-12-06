import { inlineBoardStyles, rasterizeBoard } from '../../../playtest/playtest-feedback.mjs';

export function captureBoard(board: SVGSVGElement) {
  const { clientWidth: width, clientHeight: height } = board;
  if (!width || !height) throw new Error('No board dimensions');
  const clone = board.cloneNode(true) as SVGSVGElement;
  const scale = Math.min(1, 1280 / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  clone.setAttribute('viewBox', `0 0 ${width} ${height}`);
  clone.setAttribute('width', String(w));
  clone.setAttribute('height', String(h));
  clone.style.width = `${w}px`;
  clone.style.height = `${h}px`;
  clone.dataset.theme = document.documentElement.dataset.theme;
  const visual = getComputedStyle(board);
  clone.style.font = visual.font;
  inlineBoardStyles(clone);
  const background = visual.backgroundColor;
  return () => rasterizeBoard(clone, background);
}
