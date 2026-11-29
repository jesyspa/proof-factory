// The specimen page: each element of the visual language drawn side by side
// through the real scene and Workshop.
import { analyzeWorkspace } from './analyze.mjs';
import { buildScene } from './scene.mjs';
import { specimens } from './specimens.mjs';
import { themeById } from './themes/index.mjs';
import { drawScene, esc } from './themes/svg.mjs';

const theme = themeById();
document.head.prepend(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: theme.css }));
document.documentElement.dataset.theme = theme.id;

// The part of the canvas a specimen shows: everything on the focused level,
// with a margin.
function frame(scene) {
  const xs = [], ys = [];
  const add = (p) => { if (p) { xs.push(p.x, p.x + (p.w ?? 0)); ys.push(p.y, p.y + (p.h ?? 0)); } };
  for (const it of scene.items) {
    if (it.vis !== 'vivid') continue;
    add(it.outer ?? it.rect);
    if (typeof it.x === 'number') add(it);
    for (const p of it.points ?? []) add(p);
  }
  const m = 24;
  const x = Math.min(...xs) - m, y = Math.min(...ys) - m;
  return { x, y, w: Math.max(...xs) + m - x, h: Math.max(...ys) + m - y };
}

const main = document.getElementById('specimens');
for (const s of specimens) {
  const floor = s.workspace.floors[0];
  const A = analyzeWorkspace(s.workspace).floors[0];
  const view = { focus: 0, expanded: false, scale: 1, open: new Set(), ...s.view };
  const scene = buildScene(floor, A, view, null, theme.metrics);
  const f = frame(scene);
  main.insertAdjacentHTML('beforeend', `<figure class="specimen" id="${s.id}"><h2>${esc(s.title)}</h2><p>${esc(s.note)}</p>` +
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f.x} ${f.y} ${f.w} ${f.h}" style="max-width:${f.w * view.scale}px">${drawScene(scene, theme)}</svg></figure>`);
}
