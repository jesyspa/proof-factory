import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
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

// AGENTS.md states the budget, for an idle host. A busy one charges the same work
// up to 1.4 times the CPU time (shared cores, lower clocks), so the run fails
// only above this.
const LIMIT_SECONDS = 6.5;

// CPU seconds used so far by the Chromium that this process launched: its
// processes and the children they have reaped. Linux only.
function chromiumCpuSeconds() {
  const processes = readdirSync('/proc').filter((name) => /^\d+$/.test(name)).flatMap((pid) => {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
      // Fields from the third on; the second is the name, which may hold spaces.
      const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      const ticks = fields.slice(11, 15).reduce((sum, n) => sum + Number(n), 0);
      const cmdline = readFileSync(`/proc/${pid}/cmdline`, 'utf8');
      return [{ pid: Number(pid), parent: Number(fields[1]), ticks, cmdline }];
    } catch { return []; } // It exited meanwhile.
  });
  const tree = processes.filter((p) => p.parent === process.pid && p.cmdline.includes('--remote-debugging-pipe'));
  if (!tree.length) throw new Error('No Chromium process to measure');
  for (const { pid } of tree) tree.push(...processes.filter((p) => p.parent === pid));
  const perSecond = Number(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8' }));
  return tree.reduce((sum, p) => sum + p.ticks, 0) / perSecond;
}

export async function launchChromium() {
  const { chromium } = await playwright();
  const executablePath = process.env.CHROMIUM ?? ['/usr/bin/chromium', '/usr/bin/chromium-browser'].find(existsSync);
  const browser = await chromium.launch({
    executablePath,
    // Tab capture for Send feedback: accept the prompt without a user.
    args: ['--auto-accept-this-tab-capture', '--use-fake-ui-for-media-stream'],
  });
  return {
    browser,
    async close() {
      let cpu;
      try { cpu = chromiumCpuSeconds(); } finally { await browser.close(); }
      console.error(`chromium: ${Math.round(cpu * 1000)} ms CPU`);
      if (cpu >= LIMIT_SECONDS) throw new Error('Chromium exceeded the smoke-test CPU limit');
    },
  };
}
