import Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { anthropicClient, ModelInfraError, type ModelRequest } from '../src/model.js';
import { ConfigSchema } from '../src/schema.js';

const req: ModelRequest = { model: 'anthropic:claude-opus-5-5', system: 's', tools: [], messages: [{ role: 'user', content: 'hi' }] };

function stub(behaviour: (params: Record<string, unknown>) => unknown) {
  const calls: Array<Record<string, unknown>> = [];
  const client = {
    beta: { messages: { create: async (params: Record<string, unknown>) => { calls.push(params); return behaviour(params); } } },
  } as unknown as Anthropic;
  return { calls, client };
}

const throwing = (e: unknown) => stub(() => { throw e; }).client;
const send = (client: Anthropic, fallbacks = true) => anthropicClient(ConfigSchema.parse({ fallbacks }), client).send(req);

describe('anthropicClient', () => {
  it('maps SDK errors to ModelInfraError', async () => {
    const cases: Array<[unknown, string]> = [
      [new Anthropic.AuthenticationError(401, undefined, 'bad key', new Headers()), 'authentication failed: set ANTHROPIC_API_KEY'],
      [new Anthropic.RateLimitError(429, undefined, 'slow down', new Headers()), 'rate limited after retries'],
      [new Anthropic.APIConnectionError({ message: 'socket hang up' }), 'network error: socket hang up'],
    ];
    for (const [err, message] of cases) {
      const p = send(throwing(err));
      await expect(p).rejects.toBeInstanceOf(ModelInfraError);
      await expect(p).rejects.toMatchObject({ name: 'ModelInfraError', message, cause: err });
    }
  });

  it('check: looks the model up without sending a message, and maps failures', async () => {
    const looked: string[] = [];
    const ok = { models: { retrieve: async (id: string) => { looked.push(id); return { id }; } } } as unknown as Anthropic;
    await anthropicClient(ConfigSchema.parse({}), ok).check!('anthropic:claude-opus-5-5');
    expect(looked).toEqual(['claude-opus-5-5']);

    const failing = (e: unknown) => ({ models: { retrieve: async () => { throw e; } } }) as unknown as Anthropic;
    const check = (e: unknown) => anthropicClient(ConfigSchema.parse({}), failing(e)).check!('anthropic:claude-nope');
    await expect(check(new Anthropic.AuthenticationError(401, undefined, 'bad key', new Headers())))
      .rejects.toMatchObject({ name: 'ModelInfraError', message: 'authentication failed: check ANTHROPIC_API_KEY' });
    await expect(check(new Anthropic.NotFoundError(404, undefined, 'no such model', new Headers())))
      .rejects.toMatchObject({ name: 'ModelInfraError', message: 'unknown model "claude-nope"' });
  });

  it('re-throws non-SDK errors unchanged', async () => {
    const bug = new TypeError('x is undefined');
    await expect(send(throwing(bug))).rejects.toBe(bug);
  });

  it('sends effort, no temperature or tool_choice, and fallbacks only when enabled', async () => {
    const on = stub(() => ({}));
    await send(on.client, true);
    const p = on.calls[0]!;
    expect(p).not.toHaveProperty('temperature');
    expect(p).not.toHaveProperty('tool_choice');
    expect(p).toMatchObject({ model: 'claude-opus-5-5', output_config: { effort: 'medium' }, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });

    const off = stub(() => ({}));
    await send(off.client, false);
    expect(off.calls[0]).not.toHaveProperty('betas');
    expect(off.calls[0]).not.toHaveProperty('fallbacks');
    expect(off.calls[0]).toMatchObject({ output_config: { effort: 'medium' } });
  });
});
