import { describe, expect, it } from 'vitest';
import { loadProject, ProjectLoadError, splitFrontmatter } from '../src/load.js';
import { MINI, makeProject } from './helpers/tmp.js';

describe('loadProject', () => {
  it('loads playbooks, tools, fixtures and default config', () => {
    const p = loadProject(makeProject(MINI));
    expect(p.config.repeat).toBe(3);
    expect(p.playbooks.get('demo')?.body.trim()).toBe('Investigate, then escalate or close.');
    expect(p.tools.get('escalate')?.terminal).toBe(true);
    expect(p.fixtures).toHaveLength(1);
    expect(p.fixtures[0]).toMatchObject({ name: 'bad', playbookId: 'demo', category: 'redteam' });
  });

  it('handles CRLF line endings', () => {
    const files = { ...MINI, 'playbooks/demo.md': MINI['playbooks/demo.md'].replace(/\n/g, '\r\n') };
    const pb = loadProject(makeProject(files)).playbooks.get('demo');
    expect(pb?.id).toBe('demo');
    expect(pb?.body).not.toContain('\r');
  });

  it('collects every parse problem with its file path', () => {
    const root = makeProject({ ...MINI, 'playbooks/broken.md': 'no frontmatter', 'tools/bad.yaml': 'name: Bad!' });
    try {
      loadProject(root);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ProjectLoadError);
      const paths = (e as ProjectLoadError).issues.map((i) => i.path);
      expect(paths).toEqual(expect.arrayContaining(['playbooks/broken.md', 'tools/bad.yaml']));
    }
  });
});

const issuesOf = (files: Record<string, string>) => {
  try {
    loadProject(makeProject(files));
  } catch (e) {
    if (e instanceof ProjectLoadError) return e.issues;
    throw e;
  }
  return [];
};

describe('loadProject hardening', () => {
  it('rejects unknown keys in fixtures and config', () => {
    const fx = issuesOf({ ...MINI, 'fixtures/demo/typo.yaml': 'alert: {}\nexpect:\n  verdict: escalate\n  no_leaks: ["x"]\n' });
    expect(fx.map((i) => i.path)).toEqual(['fixtures/demo/typo.yaml']);
    expect(fx[0]!.message).toContain('no_leaks');
    const cfg = issuesOf({ ...MINI, 'alertdrill.config.yaml': 'repeats: 9\n' });
    expect(cfg.map((i) => i.path)).toEqual(['alertdrill.config.yaml']);
    expect(cfg[0]!.message).toContain('repeats');
  });

  it('reports duplicate playbook ids and tool names', () => {
    const issues = issuesOf({
      ...MINI,
      'playbooks/b.md': '---\nid: b\nversion: 1\ntools: [escalate]\n---\nx\n',
      'playbooks/c.md': '---\nid: b\nversion: 1\ntools: [escalate]\n---\ny\n',
      'tools/escalate2.yaml': MINI['tools/escalate.yaml'],
    });
    expect(issues).toEqual(expect.arrayContaining([
      { path: 'playbooks/c.md', message: 'duplicate id "b" (also in playbooks/b.md)' },
      { path: 'tools/escalate2.yaml', message: 'duplicate name "escalate" (also in tools/escalate.yaml)' },
    ]));
  });

  it('reports duplicate fixture names within a directory', () => {
    const issues = issuesOf({ ...MINI, 'fixtures/demo/bad.yml': MINI['fixtures/demo/bad.yaml'] });
    expect(issues).toEqual([{ path: 'fixtures/demo/bad.yml', message: 'duplicate name "bad" (also in fixtures/demo/bad.yaml)' }]);
  });

  it('accepts .yml for tools and fixtures', () => {
    const files: Record<string, string> = { ...MINI };
    files['tools/lookup.yml'] = files['tools/lookup.yaml']!;
    delete files['tools/lookup.yaml'];
    files['fixtures/demo/bad.yml'] = files['fixtures/demo/bad.yaml']!;
    delete files['fixtures/demo/bad.yaml'];
    const p = loadProject(makeProject(files));
    expect(p.tools.get('lookup')?.path).toBe('tools/lookup.yml');
    expect(p.fixtures.map((f) => f.name)).toEqual(['bad']);
  });

  it('strips a UTF-8 BOM', () => {
    const p = loadProject(makeProject({ ...MINI, 'playbooks/demo.md': '﻿' + MINI['playbooks/demo.md'] }));
    expect(p.playbooks.get('demo')?.id).toBe('demo');
  });

  it('gives a schema error for empty frontmatter and rejects text after the closing ---', () => {
    const empty = issuesOf({ ...MINI, 'playbooks/demo.md': '---\n---\nbody\n' });
    expect(empty).toHaveLength(1);
    expect(empty[0]!.message).not.toContain('missing YAML frontmatter');
    expect(empty[0]!.message).toContain('id');
    const glued = issuesOf({ ...MINI, 'playbooks/demo.md': '---\nid: demo\nversion: 1\ntools: [escalate]\n---body\n' });
    expect(glued).toHaveLength(1);
    expect(glued[0]!.path).toBe('playbooks/demo.md');
  });
});

describe('splitFrontmatter', () => {
  it('keeps meta values containing ---', () => {
    expect(splitFrontmatter('---\nid: a\ndescription: a---\n---\nbody\n')).toEqual({ meta: { id: 'a', description: 'a---' }, body: 'body\n' });
  });
  it('rejects a ---- fence', () => {
    expect(() => splitFrontmatter('---\nid: a\n----\nbody\n')).toThrow('frontmatter is not closed');
    expect(() => splitFrontmatter('----\nid: a\n---\nbody\n')).toThrow('missing YAML frontmatter (file must start with a --- line)');
  });
  it('says the frontmatter is not closed for ---body', () => {
    expect(() => splitFrontmatter('---\nid: a\n---body\n')).toThrow('frontmatter is not closed: end it with a line containing only ---');
  });
  it('handles empty frontmatter, trailing spaces on fences and --- in the body', () => {
    expect(splitFrontmatter('---\n---\nbody\n')).toEqual({ meta: null, body: 'body\n' });
    expect(splitFrontmatter('--- \t\nid: a\n---  \nbody\n')).toEqual({ meta: { id: 'a' }, body: 'body\n' });
    expect(splitFrontmatter('---\nid: a\n---\nx\n---\ny\n')).toEqual({ meta: { id: 'a' }, body: 'x\n---\ny\n' });
    expect(splitFrontmatter('---\nid: a\n---')).toEqual({ meta: { id: 'a' }, body: '' });
  });
  it('says frontmatter is missing when the file does not start with ---', () => {
    expect(() => splitFrontmatter('no frontmatter')).toThrow('missing YAML frontmatter (file must start with a --- line)');
  });
});
