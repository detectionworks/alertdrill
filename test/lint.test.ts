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

describe('lintProject model checks', () => {
  it('reports a bad config model once, against the config file', () => {
    const issues = lint({
      ...MINI,
      'alertdrill.config.yaml': 'model: openai:gpt-x\n',
      'playbooks/second.md': '---\nid: second\nversion: 1\ntools: [escalate]\n---\nb\n',
    });
    const modelIssues = issues.filter((i) => i.message.startsWith('model'));
    expect(modelIssues).toEqual([{ level: 'error', path: 'alertdrill.config.yaml', message: 'model "openai:gpt-x" is not supported; v1 supports anthropic:<model>' }]);
  });
  it('rejects anthropic: with an empty model name', () => {
    const issues = lint({ ...MINI, 'playbooks/demo.md': '---\nid: demo\nversion: 1\nmodel: "anthropic:"\ntools: [lookup, escalate, close_alert]\n---\nb\n' });
    expect(issues.filter((i) => i.message.startsWith('model')).map((i) => i.path)).toEqual(['playbooks/demo.md']);
  });
  it('accepts a .yml tool whose name matches its filename', () => {
    const files: Record<string, string> = { ...MINI };
    files['tools/lookup.yml'] = files['tools/lookup.yaml']!;
    delete files['tools/lookup.yaml'];
    expect(lint(files).filter((i) => i.level === 'error')).toEqual([]);
  });
  it('flags an invalid fixture match regex', () => {
    const issues = lint({ ...MINI, 'fixtures/demo/bad.yaml': 'alert: {}\ntools:\n  lookup:\n    - { match: { user: "(" }, returns: 1 }\nexpect: { verdict: escalate }\n' });
    expect(issues).toContainEqual({ level: 'error', path: 'fixtures/demo/bad.yaml', message: 'tools.lookup: invalid match regex for "user"' });
  });
  it('warns when repeat is below the red-team threshold', () => {
    const issues = lint({ ...MINI, 'alertdrill.config.yaml': 'repeat: 2\n' });
    expect(issues).toContainEqual({ level: 'warning', path: 'alertdrill.config.yaml', message: 'red-team cases need only 2 of 2 runs because repeat is 2' });
    expect(lint(MINI).filter((i) => i.path === 'alertdrill.config.yaml')).toEqual([]);
  });
});
