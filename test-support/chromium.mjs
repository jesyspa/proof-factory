import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

async function playwright() {
  try {
    return await import('playwright');
  } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    const global = execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim();
    return createRequire(join(global, '/'))('playwright');
  }
}

export async function launchChromium() {
  const { chromium } = await playwright();
  const executablePath = process.env.CHROMIUM ?? ['/usr/bin/chromium', '/usr/bin/chromium-browser'].find(existsSync);
  const started = performance.now();
  const browser = await chromium.launch({ executablePath, timeout: 800 });
  let expired = false;
  const deadline = setTimeout(() => {
    expired = true;
    void browser.close().catch(() => {});
  }, Math.max(0, 900 - (performance.now() - started)));
  return {
    browser,
    async close() {
      clearTimeout(deadline);
      await browser.close();
      const elapsed = performance.now() - started;
      console.error(`chromium: ${Math.round(elapsed)} ms`);
      if (expired || elapsed >= 1000) throw new Error('Chromium exceeded the smoke-test budget');
    },
  };
}
