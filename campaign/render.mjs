// @ts-check
// Draws a shift's boards and lists its text in play order, without a browser.
// Usage and output are under campaign/README.md.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { anchorSvg } from '../editor/board-svg.ts';

const [path, out, ...only] = process.argv.slice(2);
if (!path || !out) {
  console.error('usage: node campaign/render.mjs <shift.json> <out-dir> [<job or scene id> ...]');
  process.exit(2);
}
const chapter = JSON.parse(readFileSync(path, 'utf8'));
const file = basename(path);
const wanted = (/** @type {string} */ id) => only.length === 0 || only.includes(id);
mkdirSync(out, { recursive: true });

/** @param {string} name @param {import('./comments.mjs').Anchor} anchor */
function picture(name, anchor) {
  const svg = anchorSvg(anchor, chapter);
  if (!svg) return null;
  writeFileSync(join(out, `${name}.svg`), svg);
  execFileSync('rsvg-convert', ['--output', join(out, `${name}.png`), join(out, `${name}.svg`)]);
  return `${name}.png`;
}

/** @type {string[]} */
const lines = [`# ${chapter.title ?? file}`, ''];
/** @param {any} scene */
function scene(scene) {
  if (!wanted(scene.id)) return;
  lines.push(`## Scene ${scene.id}${scene.title ? `: ${scene.title}` : ''}`, '');
  for (const [version, beats] of [['', scene.beats], ['Short version: ', scene.short ?? []]]) {
    for (const beat of beats) {
      lines.push(`${version}**${beat.id}.** ${beat.text ?? ''}${beat.bubble ? ` (bubble: ${beat.bubble.text})` : ''}`, '');
      const png = beat.board && picture(`scene-${scene.id}-${beat.id}`, { campaign: 'main', file, scene: scene.id, beat: beat.id });
      if (png) lines.push(`![${scene.id} ${beat.id}](${png})`, '');
    }
  }
}

const scenes = chapter.scenes ?? [];
for (const level of chapter.levels ?? []) {
  for (const s of scenes.filter((/** @type {any} */ s) => s.before === level.id)) scene(s);
  if (!wanted(level.id)) continue;
  lines.push(`## ${level.id}: ${level.title}`, '');
  if (level.intro) lines.push(level.intro, '');
  const png = picture(`job-${level.id}`, { campaign: 'main', file, job: level.id });
  if (png) lines.push(`![${level.id}](${png})`, '');
  if (level.outro) lines.push(`After solving: ${level.outro}`, '');
}
for (const s of scenes.filter((/** @type {any} */ s) => s.before === 'end')) scene(s);
writeFileSync(join(out, 'index.md'), lines.join('\n'));
console.log(join(out, 'index.md'));
