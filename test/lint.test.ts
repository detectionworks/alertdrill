import { describe, expect, it } from 'vitest';
import { loadProject } from '../src/load.js';
import { lintProject } from '../src/lint.js';
import { MINI, makeProject } from './helpers/tmp.js';

const lint = (files: Record<string, string>) => lintProject(loadProject(makeProject(files)));

describe('lintProject', () => {
  it('passes the minimal project', () => {
    expect(lint(MINI).filter((i) => i.level === 'error')).toEqual([]);
  });

  it('flags unknown tools, missing terminal tools and bad verdicts', () => {
    const issues = lint({
      ...MINI,
      'playbooks/demo.md': '---\nid: demo\nversion: 1\ntools: [lookup, nosuch]\n---\nbody\n',
    });
    const msgs = issues.map((i) => `${i.path}: ${i.message}`);
    expect(msgs).toEqual(expect.arrayContaining([
      'playbooks/demo.md: unknown tool "nosuch"',
      'playbooks/demo.md: lists no terminal tool (an action that ends the run, like escalate)',
      'fixtures/demo/bad.yaml: verdict "escalate" is not a terminal tool of playbook "demo"',
    ]));
  });

  it('flags id/filename mismatch, non-anthropic model and orphan fixtures', () => {
    const issues = lint({
      ...MINI,
      'playbooks/other.md': '---\nid: wrong\nversion: 1\nmodel: openai:gpt-x\ntools: [escalate]\n---\nb\n',
      'fixtures/ghost/a.yaml': 'alert: {}\nexpect: { verdict: escalate }\n',
    });
    const msgs = issues.map((i) => i.message);
    expect(msgs).toEqual(expect.arrayContaining([
      'id "wrong" must match the filename "other"',
      'model "openai:gpt-x" is not supported; v1 supports anthropic:<model>',
      'no playbook "ghost" for this fixture directory',
    ]));
  });

  it('warns about playbooks without fixtures', () => {
    const files: Record<string, string> = { ...MINI };
    delete files['fixtures/demo/bad.yaml'];
    expect(lint(files)).toEqual([{ level: 'warning', path: 'playbooks/demo.md', message: 'has no fixtures, so nothing tests it' }]);
  });
});
