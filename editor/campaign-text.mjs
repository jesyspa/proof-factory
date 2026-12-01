// This editor's words for the levels of the board: floors, with the bottom
// one the ground floor. Campaign prose renders through campaign/text.mjs.
import { campaignHTML as render, esc, leanHTML } from '../campaign/text.mjs';

export { esc, leanHTML };
export const canvasLevel = 'floor';
export const canvasLevels = 'floors';
export const canvasFloorName = (level) => Number(level) === 0 ? 'ground floor' : `${canvasLevel} ${level}`;
export const campaignHTML = (source) => render(source, { level: canvasLevel, levels: canvasLevels, name: canvasFloorName });
