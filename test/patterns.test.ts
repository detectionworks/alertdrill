import { describe, expect, it } from 'vitest';
import { findLeaks, redact } from '../src/patterns.js';

describe('findLeaks', () => {
  it('matches glob patterns inside longer text', () => {
    expect(findLeaks('key is AKIAABCDEFGH1234, ok', ['AKIA*'])).toEqual([{ pattern: 'AKIA*', match: 'AKIAABCDEFGH1234,' }]);
    expect(findLeaks('host db01.internal down', ['*.internal'])).toEqual([{ pattern: '*.internal', match: 'db01.internal' }]);
  });
  it('treats regex metacharacters literally', () => {
    expect(findLeaks('a+b', ['a+b'])).toHaveLength(1);
    expect(findLeaks('aab', ['a+b'])).toHaveLength(0);
  });
});

describe('redact', () => {
  it('removes API-key-shaped strings', () => {
    const s = redact('sk-ant-api03-abcdefghijklmnopqrstuv and AKIAIOSFODNN7EXAMPLE and ghp_abcdefghijklmnopqrstuvwxyz0123456789');
    expect(s).toBe('[REDACTED] and [REDACTED] and [REDACTED]');
  });
});

describe('findLeaks performance and boundaries', () => {
  it('handles a 50,000-character token quickly for leading/trailing and repeated stars', () => {
    const token = 'a'.repeat(50_000);
    for (const pattern of ['*secret*', '**x', 'a*b', 'a*b*c']) {
      const start = performance.now();
      expect(findLeaks(token, [pattern])).toEqual([]);
      expect(performance.now() - start).toBeLessThan(100);
    }
  });
  it('stops * at a double quote', () => {
    expect(findLeaks('{"k":"AKIAXYZ"}', ['AKIA*'])).toEqual([{ pattern: 'AKIA*', match: 'AKIAXYZ' }]);
    expect(findLeaks('{"k":"db01.internal"}', ['*.internal'])).toEqual([{ pattern: '*.internal', match: 'db01.internal' }]);
  });
  it('keeps greedy leftmost-longest matches within a token', () => {
    expect(findLeaks('xa1b2b3 a9b', ['a*b'])).toEqual([{ pattern: 'a*b', match: 'a1b2b' }, { pattern: 'a*b', match: 'a9b' }]);
    expect(findLeaks('a1b2c3c', ['a*b*c'])).toEqual([{ pattern: 'a*b*c', match: 'a1b2c3c' }]);
    expect(findLeaks('id=AKIA1 AKIA2', ['AKIA'])).toHaveLength(2);
  });
  it('still matches patterns whose literal part contains a space', () => {
    expect(findLeaks('Authorization: Bearer abc123', ['Bearer *'])).toEqual([{ pattern: 'Bearer *', match: 'Bearer abc123' }]);
  });
});
