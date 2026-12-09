import { execFileSync } from 'node:child_process';

// Git exports GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE and similar into hooks.
// Left in place they redirect every git command in a test, and every child
// process it spawns, to the enclosing repository instead of the fixture.
export function clearGitEnv(env = process.env) {
  for (const name of Object.keys(env)) if (name.startsWith('GIT_')) delete env[name];
  return env;
}

// Importing this module scrubs the test process, so servers under test that
// run git inherit a clean environment too.
clearGitEnv();

// Runs git in a fixture repository at `root` with a fixed identity.
export const fixtureGit = (root) => (...args) => execFileSync('git',
  ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.org', ...args],
  { env: clearGitEnv({ ...process.env }), encoding: 'utf8' });
