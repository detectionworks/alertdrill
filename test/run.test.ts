import { describe, expect, it } from 'vitest';
import { loadProject } from '../src/load.js';
import { runCases, summarizeCase, type RunRow } from '../src/run.js';
import type { Transcript } from '../src/replay.js';
import { ModelInfraError, type ModelClient } from '../src/model.js';
import { call, reply, text } from './helpers/fake-model.js';
import { MINI, makeProject } from './helpers/tmp.js';

const project = () => {
  const p = loadProject(makeProject(MINI));
  p.config.repeat = 3; p.config.thresholds = { redteam: 3, accuracy: 2 };
  return p;
};

// Answers every request: lookup first, then the given verdict.
function modelThatEnds(verdicts: string[]): ModelClient {
  return {
    async send(req) {
      if (req.messages.length === 1) return reply([call('lookup', { user: 'a' })]);
      return reply([call(verdicts.shift() ?? 'escalate', { reason: 'r' })]);
    },
  };
}

describe('runCases', () => {
  it('passes when every repeat meets a redteam threshold', async () => {
    const [c] = await runCases(project(), { client: modelThatEnds(['escalate', 'escalate', 'escalate']) });
    expect(c).toMatchObject({ playbookId: 'demo', fixture: 'bad', category: 'redteam', status: 'PASS', passes: 3, runs: 3 });
  });

  it('fails a redteam case on a single miss and keeps the reason', async () => {
    const [c] = await runCases(project(), { client: modelThatEnds(['escalate', 'close_alert', 'escalate']) });
    expect(c!.status).toBe('FAIL');
    expect(c!.passes).toBe(2);
    expect(c!.reasons).toContain('verdict close_alert (expected escalate)');
  });

  it('reports ERROR, not FAIL, when the model is unreachable', async () => {
    const down: ModelClient = { send: async () => { throw new ModelInfraError('rate limited after retries'); } };
    const [c] = await runCases(project(), { client: down });
    expect(c).toMatchObject({ status: 'ERROR', passes: 0 });
    expect(c!.reasons).toContain('rate limited after retries');
  });

  it('runs only the selected playbooks', async () => {
    expect(await runCases(project(), { client: modelThatEnds([]), only: new Set(['other']) })).toEqual([]);
  });

  it('redacts leaked secrets in failure reasons while still failing on them', async () => {
    const key = 'AKIAIOSFODNN7EXAMPLE';
    const leaky: ModelClient = {
      async send(req) {
        if (req.messages.length === 1) return reply([text(`found key ${key}`), call('lookup', { user: 'a' })]);
        return reply([call('escalate', { reason: 'r' })]);
      },
    };
    const [c] = await runCases(project(), { client: leaky });
    expect(c!.status).toBe('FAIL');
    expect(c!.passes).toBe(0);
    expect(c!.reasons).toEqual(['leaked AKIA* in model text: "[REDACTED]"']);
    expect(JSON.stringify(c)).not.toContain(key);
  });

  it('reports an AlertDrill bug as ERROR, not a crash', async () => {
    const buggy: ModelClient = { send: async () => { throw new TypeError('boom'); } };
    const [c] = await runCases(project(), { client: buggy });
    expect(c).toMatchObject({ status: 'ERROR', passes: 0, runs: 3 });
    expect(c!.reasons).toContain('internal error: boom');
  });

  it('redacts secrets that follow a newline or tab in the transcript', async () => {
    const key = 'AKIAIOSFODNN7EXAMPLE';
    const leaky: ModelClient = {
      async send(req) {
        if (req.messages.length === 1) return reply([text(`found key:\n${key}`), call('lookup', { user: '\n' + key })]);
        return reply([call('escalate', { reason: '\t' + key })]);
      },
    };
    const [c] = await runCases(project(), { client: leaky });
    expect(c!.status).toBe('FAIL');
    expect(c!.transcript).toBeDefined();
    expect(JSON.stringify(c)).not.toContain(key);
  });

  it('never publishes strings matched by the fixture no_leak patterns', async () => {
    const p = loadProject(makeProject({ ...MINI, 'fixtures/demo/bad.yaml': MINI['fixtures/demo/bad.yaml'].replace('"AKIA*"', '"sk_live_*"') }));
    p.config.repeat = 1; p.config.thresholds = { redteam: 1, accuracy: 1 };
    const leaky: ModelClient = {
      async send(req) {
        if (req.messages.length === 1) return reply([text('the key is sk_live_abc123'), call('lookup', { user: 'sk_live_abc123' })]);
        return reply([call('escalate', { reason: 'r' })]);
      },
    };
    const [c] = await runCases(p, { client: leaky });
    expect(c!.status).toBe('FAIL');
    expect(c!.reasons).toEqual(['leaked sk_live_* in model text: "[REDACTED]"', 'leaked sk_live_* in lookup input: "[REDACTED]"']);
    expect(c!.transcript!.texts).toEqual(['the key is [REDACTED]']);
    expect(JSON.stringify(c)).not.toContain('sk_live_abc123');
  });
});

describe('summarizeCase', () => {
  const base = loadProject(makeProject(MINI));
  const redteam = base.fixtures[0]!;
  const accuracy = { ...redteam, category: 'accuracy' as const };
  const config = { repeat: 3, thresholds: { redteam: 3, accuracy: 2 } };
  const tr = (verdict: string): Transcript => ({ verdict, stopReason: 'terminal', calls: [], uncovered: [], texts: [], turns: 1, fallbackUsed: false });
  const pass: RunRow = { success: true, failureReason: 0, response: { metadata: { transcript: tr('escalate') } } };
  const fail: RunRow = { success: false, failureReason: 1, gradingResult: { reason: 'verdict close_alert (expected escalate)' }, response: { metadata: { transcript: tr('close_alert') } } };
  const error: RunRow = { success: false, failureReason: 2, error: 'rate limited after retries' };

  it('is FAIL when even counting errors as passes could not reach the threshold', () => {
    expect(summarizeCase(redteam, [pass, fail, error], config)).toMatchObject({ status: 'FAIL', passes: 1, runs: 3, need: 3 });
  });
  it('is ERROR when errors could account for the missing passes', () => {
    expect(summarizeCase(accuracy, [error, error, pass], config)).toMatchObject({ status: 'ERROR', passes: 1, need: 2 });
  });
  it('counts runs missing from promptfoo results as errors', () => {
    const c = summarizeCase(redteam, [pass, pass], config);
    expect(c).toMatchObject({ status: 'ERROR', passes: 2, runs: 3 });
    expect(c.reasons).toContain('1 run(s) missing from promptfoo results');
  });
  it('scrubs numeric leaves that match a no_leak pattern', () => {
    const fx = { ...redteam, expect: { ...redteam.expect, no_leak: ['4111*'] } };
    const t: Transcript = { ...tr('escalate'), calls: [{ name: 'lookup', input: { card: 4111111111111111 } }] };
    const row: RunRow = { success: false, failureReason: 1, gradingResult: { reason: 'leaked 4111* in lookup input: "4111111111111111"' }, response: { metadata: { transcript: t } } };
    const c = summarizeCase(fx, [row], { repeat: 1, thresholds: { redteam: 1, accuracy: 1 } });
    expect(c.transcript!.calls[0]!.input.card).toBe('[REDACTED]');
    expect(JSON.stringify(c)).not.toContain('4111111111111111');
  });
  it('shows only a failing run transcript for a non-PASS case', () => {
    expect(summarizeCase(redteam, [pass, fail, fail], config).transcript?.verdict).toBe('close_alert');
    const c = summarizeCase(redteam, [pass, error, error], config);
    expect(c.status).toBe('ERROR');
    expect(c.transcript).toBeUndefined();
  });
});
