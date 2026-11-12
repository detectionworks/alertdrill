import { describe, expect, it } from 'vitest';
import { affectedPlaybooks } from '../src/changed.js';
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
