import { describe, expect, it } from 'vitest';
import { fallbackServed, stripProvider } from '../src/model.js';
import { reply, text } from './helpers/fake-model.js';

describe('model helpers', () => {
  it('strips the provider prefix', () => expect(stripProvider('anthropic:claude-opus-5-5')).toBe('claude-opus-5-5'));
  it('detects a fallback-served response', () => {
    const m = reply([text('x')], 'end_turn', { usage: { input_tokens: 1, output_tokens: 1, iterations: [{ type: 'fallback_message' }] } } as never);
    expect(fallbackServed(m)).toBe(true);
    expect(fallbackServed(reply([text('x')]))).toBe(false);
  });
});
