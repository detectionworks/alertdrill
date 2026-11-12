import { describe, expect, it } from 'vitest';
import { loadProject, ProjectLoadError } from '../src/load.js';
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
    expect(loadProject(makeProject(files)).playbooks.get('demo')?.id).toBe('demo');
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
