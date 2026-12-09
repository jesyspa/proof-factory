import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fixtureGit } from './git.mjs';

test('fixture git ignores inherited GIT_* variables', async (t) => {
  const outer = await mkdtemp(join(tmpdir(), 'pf-git-outer-'));
  const fixture = await mkdtemp(join(tmpdir(), 'pf-git-fixture-'));
  t.after(() => Promise.all([outer, fixture].map((d) => rm(d, { recursive: true, force: true }))));
  const bare = (dir) => execFileSync('git', ['-C', dir, 'rev-parse', '--is-bare-repository'], { encoding: 'utf8' }).trim();
  execFileSync('git', ['init', '-q', outer]);
  const saved = { ...process.env };
  Object.assign(process.env, { GIT_DIR: join(outer, '.git'), GIT_WORK_TREE: outer, GIT_INDEX_FILE: join(outer, '.git', 'index') });
  t.after(() => {
    for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) {
      if (k in saved) process.env[k] = saved[k]; else delete process.env[k];
    }
  });
  const git = fixtureGit(fixture);
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'fixture');
  delete process.env.GIT_DIR;
  delete process.env.GIT_WORK_TREE;
  delete process.env.GIT_INDEX_FILE;
  assert.equal(bare(outer), 'false', 'outer repository config untouched');
  assert.throws(() => execFileSync('git', ['-C', outer, 'rev-parse', 'HEAD'], { stdio: 'pipe' }), 'outer repository gained no commit');
  assert.equal(git('log', '--format=%s').trim(), 'fixture');
});
