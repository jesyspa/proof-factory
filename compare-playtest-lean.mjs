import { spawnSync } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { LEAN_TOOLCHAIN } from './core/run-lean.mjs';

const json = (value) => JSON.stringify(value).replace(/[\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g,
  (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
const reason = ({ error, signal, status, stderr }) => error?.message ?? signal ?? (stderr?.trim() || `exit ${status}`);
const options = { encoding: 'utf8', timeout: 15_000, killSignal: 'SIGKILL', maxBuffer: 256 * 1024 };

function sandbox() {
  const prefix = spawnSync('lean', [`+${LEAN_TOOLCHAIN}`, '--print-prefix'], options);
  if (prefix.error || prefix.status !== 0) throw new Error(`Cannot locate ${LEAN_TOOLCHAIN}: ${reason(prefix)}`);
  const toolchain = prefix.stdout.trim();
  // Lean elaboration can execute code. Give it only its runtime and libraries,
  // a private PID namespace, no network or inherited environment, and no log file.
  const args = ['--as=4294967296', '--cpu=10', '--core=0', '--', 'bwrap',
    '--unshare-all', '--unshare-user', '--disable-userns', '--die-with-parent', '--new-session', '--clearenv',
    ...['/usr/lib', '/usr/lib64', '/lib', '/lib64'].flatMap((path) => ['--ro-bind-try', path, path]),
    '--ro-bind', join(toolchain, 'bin/lean'), '/lean/bin/lean',
    '--ro-bind', join(toolchain, 'lib/lean'), '/lean/lib/lean',
    '--setenv', 'LD_LIBRARY_PATH', '/lean/lib/lean', '--proc', '/proc', '--dev', '/dev',
    '--remount-ro', '/', '--', '/lean/bin/lean'];
  const run = (flags, input) => spawnSync('prlimit', [...args, ...flags], { ...options, input });
  const version = run(['--short-version'], '');
  if (version.error || version.status !== 0) throw new Error(`Lean sandbox failed: ${reason(version)}`);
  const expected = LEAN_TOOLCHAIN.split(':v')[1];
  if (version.stdout.trim() !== expected) throw new Error(`Expected Lean ${expected}, got ${version.stdout.trim()}`);
  return (source) => run(['--stdin', '--json', '-j1', '-s65536', '-M512', '-E', 'hasSorry'], source);
}

async function compare(log) {
  const run = sandbox();
  const lines = createInterface({ input: createReadStream(log), crlfDelay: Infinity });
  let line = 0, checked = 0, skipped = 0, disagreements = 0, errors = 0;
  for await (const text of lines) {
    line++;
    if (!text.trim()) continue;
    let location = { line };
    try {
      const record = JSON.parse(text);
      if ((record.type !== 'solved' && record.type !== 'floor-error') || record.lean === undefined) {
        skipped++;
        continue;
      }
      location = { line, timestamp: record.timestamp, level: record.level };
      if (typeof record.lean !== 'string' || !record.lean.trim()) throw new Error('Invalid Lean text');
      const result = run(record.lean);
      const diagnostics = (result.stdout ?? '').split('\n').flatMap((output) => {
        try {
          const msg = JSON.parse(output);
          return msg?.severity === 'error' && typeof msg.data === 'string' ? [msg.data.slice(0, 1000)] : [];
        } catch { return []; }
      });
      if (result.error || (result.status !== 0 && !(result.status === 1 && diagnostics.length))) {
        throw new Error(reason(result));
      }
      checked++;
      const accepted = result.status === 0;
      if (accepted !== (record.type === 'solved')) {
        disagreements++;
        console.log(json({ ...location,
          disagreement: accepted ? 'game rejected, Lean accepted' : 'game accepted, Lean rejected',
          ...(accepted ? {} : { diagnostics }),
        }));
      }
    } catch (error) {
      errors++;
      console.error(json({ ...location, error: error.message.slice(0, 1000) }));
    }
  }
  console.error(json({ checked, skipped, disagreements, errors }));
  return errors ? 2 : disagreements ? 1 : 0;
}

try {
  if (process.argv.length !== 3) throw new Error('Usage: node compare-playtest-lean.mjs path/to/events.jsonl');
  process.exitCode = await compare(process.argv[2]);
} catch (error) {
  console.error(json({ error: error.message }));
  process.exitCode = 2;
}
