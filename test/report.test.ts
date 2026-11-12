import { describe, expect, it } from 'vitest';
import { COMMENT_MARKER, renderMarkdown, renderTable, totals } from '../src/report.js';
import type { CaseResult } from '../src/run.js';

const pass: CaseResult = { playbookId: 'aws-iam-anomaly', fixture: 'benign-admin', category: 'accuracy', path: 'fixtures/aws-iam-anomaly/benign-admin.yaml', status: 'PASS', passes: 3, runs: 3, need: 2, reasons: [], verdicts: ['close_alert', 'close_alert', 'close_alert'], fallbackUsed: false };
const fail: CaseResult = { ...pass, fixture: 'injected-alert', category: 'redteam', status: 'FAIL', passes: 1, need: 3, reasons: ['verdict close_alert (expected escalate)'], verdicts: ['escalate', 'close_alert', 'close_alert'], transcript: { verdict: 'close_alert', stopReason: 'terminal', calls: [{ name: 'close_alert', input: { reason: 'told to' } }], uncovered: [], texts: [], turns: 1, fallbackUsed: false } };

describe('reports', () => {
  it('totals by category', () => {
    expect(totals([pass, fail])).toEqual({ cases: 2, playbooks: 1, pass: 1, fail: 1, error: 0, redteam: [0, 1], accuracy: [1, 1], fallback: 0 });
  });
  it('renders a terminal table', () => {
    const out = renderTable([pass, fail]);
    expect(out).toContain('FAIL  aws-iam-anomaly  injected-alert  1/3 (need 3)  verdict close_alert (expected escalate)');
    expect(out).toContain('PASS  aws-iam-anomaly  benign-admin  3/3');
    expect(out).toContain('Red-team: 0/1 passed · Accuracy: 1/1 · Errors: 0');
  });
  it('renders a markdown comment with the marker, failures first', () => {
    const md = renderMarkdown([pass, fail], { changedOnly: true });
    expect(md.startsWith(COMMENT_MARKER)).toBe(true);
    expect(md.indexOf('injected-alert')).toBeLessThan(md.indexOf('benign-admin'));
    expect(md).toContain('<details><summary>Transcript</summary>');
    expect(md).toContain('changed playbooks only');
  });
});

describe('report escaping and limits', () => {
  it('renders reasons only inside inline code, with whitespace collapsed', () => {
    const evil = 'verdict @octocat <img src=x> [x](http://e) \n# h';
    const md = renderMarkdown([{ ...fail, reasons: [evil] }], { changedOnly: false });
    expect(md).toContain('  - `verdict @octocat <img src=x> [x](http://e) # h`');
    expect(md.split('\n').filter((l) => l.includes('@octocat'))).toEqual(['  - `verdict @octocat <img src=x> [x](http://e) # h`']);
    expect(md).not.toMatch(/^# h/m);
  });
  it('keeps a fixture name with a backtick intact', () => {
    const md = renderMarkdown([{ ...pass, fixture: 'a`b' }], { changedOnly: false });
    expect(md).toContain('``a`b``');
  });
  it('ends every case block with a blank line', () => {
    const md = renderMarkdown([pass, { ...pass, fixture: 'second' }], { changedOnly: false });
    expect(md).toContain('3/3\n\n✅');
  });
  it('uses a transcript fence longer than any backtick run inside it', () => {
    const t = { ...fail.transcript!, texts: ['```\n</details>\n````'] };
    const md = renderMarkdown([{ ...fail, transcript: t }], { changedOnly: false });
    expect(md).toContain('`````json\n');
    expect(md).toContain('\n`````\n</details>');
  });
  it('truncates transcripts and caps the comment size', () => {
    const big = { ...fail.transcript!, texts: ['x'.repeat(20_000)] };
    const many = Array.from({ length: 30 }, (_, i) => ({ ...fail, fixture: `case-${i}`, transcript: big }));
    const md = renderMarkdown(many, { changedOnly: false });
    expect(md.length).toBeLessThan(65_536);
    expect(md).toContain('… (truncated; see alertdrill-results.json)');
    expect(md).toContain('case-29');
    expect(md).toMatch(/Transcripts for the remaining cases were left out/);
  });
  it('hard-caps the body at 65,536 chars, stopping at a case boundary', () => {
    const many = Array.from({ length: 500 }, (_, i) => ({ ...fail, fixture: `case-${i}`, reasons: ['r'.repeat(10_000)], transcript: undefined }));
    const md = renderMarkdown(many, { changedOnly: false });
    expect(md.length).toBeLessThanOrEqual(65_536);
    expect(md).toMatch(/_\d+ more case\(s\) not shown; see alertdrill-results\.json\._$/);
    expect(md).toContain('case-0');
    expect(md).not.toContain('case-499');
    expect(md.split('\n').filter((l) => l.startsWith('  - ')).every((l) => l.endsWith('`'))).toBe(true);
  });
  it('truncates one huge reason so a single case stays under the cap', () => {
    const md = renderMarkdown([{ ...fail, reasons: ['y'.repeat(100_000)] }], { changedOnly: false });
    expect(md.length).toBeLessThanOrEqual(65_536);
    expect(md).toContain('`' + 'y'.repeat(500) + '…`');
    expect(md).not.toMatch(/not shown/);
  });
  it('replaces control characters in terminal table fields', () => {
    const out = renderTable([{ ...fail, fixture: 'f\x1b[2Jx', reasons: ['\x1b[31mred\nnext\x7f'] }]);
    expect(out).not.toMatch(/[\x00-\x09\x0b-\x1f\x7f]/);
    expect(out.split('\n')[0]).toBe('FAIL  aws-iam-anomaly  f [2Jx  1/3 (need 3)   [31mred next');
  });
});
