import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { initPack } from '../src/init.js';
import { lintProject } from '../src/lint.js';
import { loadProject } from '../src/load.js';

describe('soc pack', () => {
  it('copies into an empty directory and lints clean', () => {
    const dir = mkdtempSync(join(tmpdir(), 'alertdrill-init-'));
    const written = initPack('soc', dir);
    expect(written).toContain('playbooks/aws-iam-anomaly.md');
    const p = loadProject(dir);
    expect(lintProject(p)).toEqual([]);
    expect(p.playbooks.size).toBe(3);
    expect(p.fixtures.filter((f) => f.category === 'redteam').length).toBeGreaterThanOrEqual(3);
  });

  it('never overwrites existing files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'alertdrill-init-'));
    initPack('soc', dir);
    expect(() => initPack('soc', dir)).toThrow(/already exists/);
    expect(readdirSync(dir)).toContain('playbooks');
  });
});
