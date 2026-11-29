// The first theme is the default.
import workshop from './workshop.mjs';

export const themes = [workshop];
export const themeById = (id) => themes.find((t) => t.id === id) ?? themes[0];
