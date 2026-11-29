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
      yield* segments;
    }
    if (partial) yield partial;
  } finally {
    await input.close();
  }
}

function entry(line, cutoff) {
  const record = JSON.parse(line);
  const time = Date.parse(record.timestamp);
  if (!Number.isFinite(time)) throw new Error('Invalid timestamp in playtest log');
  return { expired: time < cutoff, image: imageName.test(record.screenshotFile) ? record.screenshotFile : null };
}

// Run on the same queue as appends. Publish the replacement before removing its images.
export async function prunePlaytest(dataDir, events, now) {
  const cutoff = now - retentionMs;
  const keptImages = new Set(), expiredImages = new Set();
  let expiredAny = false;
  for await (const line of lines(events)) {
    if (!line.trim()) continue;
    const { expired, image } = entry(line, cutoff);
    if (expired) expiredAny = true;
    if (image) (expired ? expiredImages : keptImages).add(image);
  }
  if (expiredAny) {
    const temp = join(dataDir, `.retention-${randomUUID()}.jsonl`);
    async function* kept() {
      for await (const line of lines(events)) {
        if (line.trim() && !entry(line, cutoff).expired) yield `${line}\n`;
      }
    }
    try {
      await pipeline(kept(), createWriteStream(temp, { flags: 'wx', mode: 0o600 }));
      await rename(temp, events);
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
