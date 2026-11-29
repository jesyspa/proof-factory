// The themes the editor can switch between. The first is the default.
import workshop from './workshop.mjs';
import copper from './copper.mjs';
import pixel from './pixel.mjs';

export const themes = [workshop, copper, pixel];
export const themeById = (id) => themes.find((t) => t.id === id) ?? themes[0];
