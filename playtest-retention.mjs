import { randomUUID } from 'node:crypto';
import { constants, createWriteStream } from 'node:fs';
import { lstat, open, readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';

const retentionMs = 90 * 24 * 60 * 60 * 1000;
const imageName = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.png$/;

async function* lines(path) {
  const input = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    .catch((error) => { if (error.code !== 'ENOENT') throw error; });
  if (!input) return;
  try {
    const info = await input.stat();
    if (!info.isFile() || (info.mode & 0o077) !== 0) throw new Error('events.jsonl must be a private regular file');
    let partial = '';
    for await (const chunk of input.createReadStream({ encoding: 'utf8', autoClose: false })) {
      const segments = (partial + chunk).split('\n');
      partial = segments.pop();
      for (const text of segments) yield { text, terminated: true };
    }
    if (partial) yield { text: partial, terminated: false };
  } finally {
    await input.close();
  }
}

function entry(text, cutoff) {
  let record;
  try {
    record = JSON.parse(text);
  } catch {
    return null;
  }
  const time = typeof record?.timestamp === 'string' ? Date.parse(record.timestamp) : NaN;
  if (!Number.isFinite(time)) return null;
  const image = record.screenshotFile;
  return { expired: time < cutoff, image: typeof image === 'string' && imageName.test(image) ? image : null };
}

// Run on the same queue as appends. Publish the replacement before removing its images.
export async function prunePlaytest(dataDir, events, now) {
  const cutoff = now - retentionMs;
  const keptImages = new Set(), expiredImages = new Set();
  let rewrite = false, invalid = 0;
  for await (const { text, terminated } of lines(events)) {
    // Normalize an unterminated tail before the next append, even if it parses.
    if (!terminated) rewrite = true;
    if (!text.trim()) continue;
    const row = entry(text, cutoff);
    if (!row) {
      invalid++;
      rewrite = true;
      continue;
    }
    const { expired, image } = row;
    if (expired) rewrite = true;
    if (image) (expired ? expiredImages : keptImages).add(image);
  }
  if (rewrite) {
    const temp = join(dataDir, `.retention-${randomUUID()}.jsonl`);
    async function* kept() {
      for await (const { text } of lines(events)) {
        const row = text.trim() && entry(text, cutoff);
        if (row && !row.expired) yield `${text}\n`;
      }
    }
    try {
      await pipeline(kept(), createWriteStream(temp, { flags: 'wx', mode: 0o600 }));
      await rename(temp, events);
      if (invalid) console.warn(`Playtest retention discarded ${invalid} malformed log row(s)`);
    } finally {
      await rm(temp, { force: true });
    }
  }
  for (const file of await readdir(dataDir, { withFileTypes: true })) {
    const path = join(dataDir, file.name);
    if (!file.isFile() || keptImages.has(file.name)) continue;
    if (/^\.retention-[0-9a-f-]{36}\.jsonl$/.test(file.name) || (imageName.test(file.name) &&
        (expiredImages.has(file.name) || (await lstat(path)).mtimeMs < cutoff))) {
      await rm(path, { force: true });
    }
  }
}
