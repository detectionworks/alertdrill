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
