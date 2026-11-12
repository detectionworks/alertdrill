import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { main } from '../src/main.js';
import { ModelInfraError, type ModelClient } from '../src/model.js';
import { call, reply } from './helpers/fake-model.js';
import { MINI, makeProject } from './helpers/tmp.js';

process.env.PROMPTFOO_DISABLE_TELEMETRY = '1';

function capture() {
  const out: string[] = [];
  return { out, log: (s: string) => out.push(s) };
}
const escalates: ModelClient = { send: async (req) => (req.messages.length === 1 ? reply([call('lookup', { user: 'a' })]) : reply([call('escalate', { reason: 'r' })])) };
const closes: ModelClient = { send: async () => reply([call('close_alert', { reason: 'r' })]) };
const down: ModelClient = { send: async () => { throw new ModelInfraError('rate limited after retries'); } };
const quick = { ...MINI, 'alertdrill.config.yaml': 'repeat: 1\nthresholds: { redteam: 1, accuracy: 1 }\n' };

describe('main', () => {
  it('lint: exit 2 with file paths on errors, 0 when clean', async () => {
    const bad = makeProject({ ...MINI, 'playbooks/demo.md': '---\nid: demo\nversion: 1\ntools: [nosuch]\n---\nb\n' });
    const c = capture();
    expect(await main(['lint', '--dir', bad], { log: c.log })).toBe(2);
    expect(c.out.join('\n')).toContain('playbooks/demo.md: unknown tool "nosuch"');
    expect(await main(['lint', '--dir', makeProject(MINI)], { log: () => {} })).toBe(0);
  });

  it('test: exit 0 on pass, 1 on fail, writes JSON and markdown', async () => {
    const dir = makeProject(quick);
    expect(await main(['test', '--dir', dir], { log: () => {}, client: escalates })).toBe(0);
    expect(await main(['test', '--dir', dir, '--markdown', join(dir, 'c.md')], { log: () => {}, client: closes })).toBe(1);
    const json = JSON.parse(readFileSync(join(dir, 'alertdrill-results.json'), 'utf8'));
    expect(json.results[0].status).toBe('FAIL');
    expect(readFileSync(join(dir, 'c.md'), 'utf8')).toContain('<!-- alertdrill-report -->');
  });

  it('test: exit 3 when the only problems are ERROR cases', async () => {
    expect(await main(['test', '--dir', makeProject(quick)], { log: () => {}, client: down })).toBe(3);
  });

  it('test: exit 3 without an API key when no client is injected', async () => {
    const c = capture();
    const saved = process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_API_KEY;
    try {
      expect(await main(['test', '--dir', makeProject(MINI)], { log: c.log })).toBe(3);
      expect(c.out.join('\n')).toContain('ANTHROPIC_API_KEY');
    } finally { if (saved !== undefined) process.env.ANTHROPIC_API_KEY = saved; }
  });

  it('test --changed: a bad base or a non-git directory is one error line and exit 2', async () => {
    for (const base of ['no-such-ref', '-x']) {
      const c = capture();
      expect(await main(['test', '--dir', makeProject(quick), '--changed', base], { log: c.log, client: escalates })).toBe(2);
      expect(c.out).toHaveLength(1);
      expect(c.out[0]).toMatch(/^error {2}(cannot diff against|invalid base)/);
    }
  });

  it('lint and test: a directory without playbooks/ is an error', async () => {
    const empty = makeProject({ 'README.md': 'x\n' });
    for (const cmd of ['lint', 'test']) {
      const c = capture();
      expect(await main([cmd, '--dir', empty], { log: c.log, client: escalates })).toBe(2);
      expect(c.out).toEqual([`error  no playbooks/ directory in ${empty}; run "alertdrill init" first`]);
    }
  });

  it('test: an unexpected exception is one internal error line and exit 2', async () => {
    const dir = makeProject(quick);
    const c = capture();
    expect(await main(['test', '--dir', dir, '--json', join(dir, 'missing', 'r.json')], { log: c.log, client: escalates })).toBe(2);
    expect(c.out.at(-1)).toMatch(/^error {2}internal error: ENOENT/);
  });

  it('init: writes the pack, then refuses to overwrite it', async () => {
    const dir = makeProject({});
    const c = capture();
    expect(await main(['init', '--dir', dir], { log: c.log })).toBe(0);
    expect(c.out[0]).toMatch(/^Wrote \d+ files\./);
    expect(await main(['lint', '--dir', dir], { log: () => {} })).toBe(0);
    expect(await main(['init', '--dir', dir], { log: c.log })).toBe(2);
    expect(c.out.at(-1)).toMatch(/^error {2}.* already exists/);
  });

  it('--version prints the version and exits 0', async () => {
    const c = capture();
    expect(await main(['--version'], { log: c.log })).toBe(0);
    expect(c.out).toEqual(['0.1.0']);
  });
});
