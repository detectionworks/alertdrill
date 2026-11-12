import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { affectedPlaybooks, changedFiles } from '../src/changed.js';
import { loadProject } from '../src/load.js';
import { MINI, makeProject } from './helpers/tmp.js';

const p = loadProject(makeProject({ ...MINI, 'playbooks/solo.md': '---\nid: solo\nversion: 1\ntools: [escalate]\n---\nb\n' }));

describe('affectedPlaybooks', () => {
  it('maps changed files to playbooks', () => {
    expect([...affectedPlaybooks(p, ['playbooks/demo.md'])]).toEqual(['demo']);
    expect([...affectedPlaybooks(p, ['fixtures/demo/bad.yaml'])]).toEqual(['demo']);
    expect([...affectedPlaybooks(p, ['tools/lookup.yaml'])]).toEqual(['demo']);
    expect([...affectedPlaybooks(p, ['tools/escalate.yaml'])].sort()).toEqual(['demo', 'solo']);
    expect([...affectedPlaybooks(p, ['README.md'])]).toEqual([]);
  });
  it('treats a config change as affecting everything', () => {
    expect([...affectedPlaybooks(p, ['alertdrill.config.yaml'])].sort()).toEqual(['demo', 'solo']);
  });
});

describe('changedFiles', () => {
  // A throwaway repo: the project lives in sub/, and other.txt is outside it.
  const repo = makeProject({ 'sub/playbooks/a.md': 'one\n', 'other.txt': 'x\n' });
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, stdio: 'pipe' });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'base');
  git('tag', 'base');
  execFileSync('mkdir', ['-p', join(repo, 'sub/fixtures/a')]);
  execFileSync('sh', ['-c', 'echo two > sub/playbooks/a.md && echo y > other.txt && echo z > "sub/fixtures/a/café.yaml"'], { cwd: repo });
  git('add', '-A');
  git('commit', '-qm', 'change');
  const sub = join(repo, 'sub');

  it('lists only the project directory files, relative to it, with non-ASCII names intact', () => {
    expect(changedFiles(sub, 'base').sort()).toEqual(['fixtures/a/café.yaml', 'playbooks/a.md']);
  });
  it('gives a clean message for a missing base ref', () => {
    expect(() => changedFiles(sub, 'no-such-ref')).toThrow(/^cannot diff against no-such-ref: fatal: /);
  });
  it('prefers the fatal: line over earlier warnings', () => {
    // An unrelated history reachable by an ambiguous name: git warns about the name, then fails.
    const branch = git('symbolic-ref', '--short', 'HEAD').toString().trim();
    git('checkout', '-q', '--orphan', 'unrelated');
    git('commit', '-qm', 'orphan');
    git('tag', 'amb');
    git('branch', 'amb');
    git('checkout', '-q', branch);
    expect(() => changedFiles(sub, 'amb')).toThrow(/^cannot diff against amb: fatal: amb\.\.\.HEAD: no merge base$/);
  });
  it('gives a one-line message outside a git repository', () => {
    // Outside a repo git diff prints a warning and its usage text, with no fatal: line.
    const plain = makeProject({ 'playbooks/a.md': 'x\n' });
    let msg = '';
    try { changedFiles(plain, 'main'); } catch (e) { msg = (e as Error).message; }
    expect(msg).toMatch(/^cannot diff against main: warning: Not a git repository/);
    expect(msg).not.toContain('\n');
  });
  it('rejects a base that looks like an option', () => {
    expect(() => changedFiles(sub, '-x')).toThrow('invalid base "-x"');
  });
});
