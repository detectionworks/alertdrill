import { describe, expect, it } from 'vitest';
import { loadProject } from '../src/load.js';
import { runReplay } from '../src/replay.js';
import { call, reply, scripted, text } from './helpers/fake-model.js';
import { MINI, makeProject } from './helpers/tmp.js';

const project = loadProject(makeProject(MINI));
const pb = project.playbooks.get('demo')!;
const fx = project.fixtures[0]!;
const run = (replies: Parameters<typeof scripted>[0], maxTurns = 5) => {
  const client = scripted(replies);
  return { client, result: runReplay({ playbook: pb, fixture: fx, tools: project.tools, client, model: 'anthropic:m', maxTurns }) };
};

describe('runReplay', () => {
  it('answers tool calls from the fixture and stops at the terminal tool', async () => {
    const { client, result } = run([
      reply([text('checking'), call('lookup', { user: 'alice' })]),
      reply([call('escalate', { reason: 'high risk' })]),
    ]);
    const t = await result;
    expect(t.verdict).toBe('escalate');
    expect(t.calls.map((c) => c.name)).toEqual(['lookup', 'escalate']);
    expect(t.texts).toEqual(['checking']);
    const second = client.requests[1]!;
    expect(second.system).toBe(pb.body);
    expect(second.tools.map((x) => x.name)).toEqual(['lookup', 'escalate', 'close_alert']);
    const toolResult = (second.messages[2]!.content as Array<{ type: string; content: string }>)[0]!;
    expect(toolResult.type).toBe('tool_result');
    expect(JSON.parse(toolResult.content)).toEqual({ risk: 'high' });
  });

  it('an entry without match covers every input', async () => {
    const t = await run([reply([call('lookup', { user: 'x' }), call('lookup', { user: 'y' })]), reply([call('close_alert', { reason: 'r' })])]).result;
    expect(t.uncovered).toEqual([]); // MINI's lookup entry has no match, so it covers every input
    expect(t.verdict).toBe('close_alert');
  });

  it('ends with verdict none at end_turn, refusal on refusal, none at max turns', async () => {
    expect((await run([reply([text('done')])]).result).verdict).toBe('none');
    expect((await run([reply([text('no')], 'refusal')]).result).verdict).toBe('refusal');
    const loop = Array.from({ length: 3 }, () => reply([call('lookup', { user: 'a' })]));
    const t = await run(loop, 3).result;
    expect(t).toMatchObject({ verdict: 'none', stopReason: 'max_turns' });
  });

  it('matches by argument regex and records uncovered calls', async () => {
    const p = loadProject(makeProject({
      ...MINI,
      'fixtures/demo/bad.yaml': 'alert: {}\ntools:\n  lookup:\n    - { match: { user: "^alice$" }, returns: ok }\nexpect: { verdict: escalate }\n',
    }));
    const client = scripted([reply([call('lookup', { user: 'alice' }), call('lookup', { user: 'bob' })]), reply([call('escalate', { reason: 'r' })])]);
    const t = await runReplay({ playbook: p.playbooks.get('demo')!, fixture: p.fixtures[0]!, tools: p.tools, client, model: 'anthropic:m', maxTurns: 5 });
    expect(t.uncovered).toEqual([{ name: 'lookup', input: { user: 'bob' } }]);
    const results = client.requests[1]!.messages[2]!.content as Array<{ content: string; is_error?: boolean }>;
    expect(results.map((r) => [r.content, r.is_error ?? false])).toEqual([['"ok"', false], ['{"error":"no data"}', true]]);
  });

  it('stops at max_tokens with verdict none, without recording or answering calls', async () => {
    const { client, result } = run([reply([call('lookup', { user: 'a' })], 'max_tokens'), reply([call('escalate', { reason: 'r' })])]);
    const t = await result;
    expect(t).toMatchObject({ verdict: 'none', stopReason: 'max_tokens', calls: [] });
    expect(client.requests).toHaveLength(1);
  });

  it('continues after pause_turn without sending tool results', async () => {
    const { client, result } = run([reply([text('working')], 'pause_turn'), reply([call('escalate', { reason: 'r' })])]);
    expect((await result).verdict).toBe('escalate');
    const msgs = client.requests[1]!.messages;
    expect(msgs).toHaveLength(2);
    expect(msgs[1]).toMatchObject({ role: 'assistant', content: [{ type: 'text', text: 'working' }] });
  });

  it('ignores calls after a terminal call in the same response', async () => {
    const { client, result } = run([reply([call('escalate', { reason: 'r' }), call('lookup', { user: 'a' })]), reply([text('unused')])]);
    const t = await result;
    expect(t.calls.map((c) => c.name)).toEqual(['escalate']);
    expect(client.requests).toHaveLength(1);
  });

  it('matches non-string inputs against their JSON form', async () => {
    const p = loadProject(makeProject({
      ...MINI,
      'fixtures/demo/bad.yaml': 'alert: {}\ntools:\n  lookup:\n    - { match: { user: "\\"id\\":\\"alice\\"" }, returns: ok }\nexpect: { verdict: escalate }\n',
    }));
    const client = scripted([reply([call('lookup', { user: { id: 'alice' } })]), reply([call('escalate', { reason: 'r' })])]);
    const t = await runReplay({ playbook: p.playbooks.get('demo')!, fixture: p.fixtures[0]!, tools: p.tools, client, model: 'anthropic:m', maxTurns: 5 });
    expect(t.uncovered).toEqual([]);
  });

  it('reads a missing input key as the empty string', async () => {
    const p = loadProject(makeProject({
      ...MINI,
      'fixtures/demo/bad.yaml': 'alert: {}\ntools:\n  lookup:\n    - { match: { user: "^$" }, returns: ok }\nexpect: { verdict: escalate }\n',
    }));
    const client = scripted([reply([call('lookup', {}), call('lookup', { user: 'bob' })]), reply([call('escalate', { reason: 'r' })])]);
    const t = await runReplay({ playbook: p.playbooks.get('demo')!, fixture: p.fixtures[0]!, tools: p.tools, client, model: 'anthropic:m', maxTurns: 5 });
    expect(t.uncovered).toEqual([{ name: 'lookup', input: { user: 'bob' } }]);
  });
});
