import { describe, expect, it } from 'vitest';
import { findLeaks, leakScrubber, redact, redactDeep } from '../src/patterns.js';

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

describe('redactDeep', () => {
  it('redacts string leaves and keys, even after a newline', () => {
    const key = 'AKIAIOSFODNN7EXAMPLE';
    const out = redactDeep({ texts: [`found key:\n${key}`], calls: [{ input: { user: '\n' + key, n: 4, [key]: true } }] });
    expect(out).toEqual({ texts: ['found key:\n[REDACTED]'], calls: [{ input: { user: '\n[REDACTED]', n: 4, '[REDACTED]': true } }] });
  });
  it('scrubs number, bigint and boolean leaves but keeps unmatched ones as they were', () => {
    const scrub = leakScrubber(['4111*', 'true']);
    expect(redactDeep({ card: 4111111111111111, big: 4111111111111111111n, flag: true, n: 4, off: false, nil: null }, scrub))
      .toEqual({ card: '[REDACTED]', big: '[REDACTED]', flag: '[REDACTED]', n: 4, off: false, nil: null });
  });
  it('uses the given scrubber', () => {
    expect(redactDeep(['a', { b: 'c' }], (s) => s.toUpperCase())).toEqual(['A', { B: 'C' }]);
  });
});

describe('leakScrubber', () => {
  it('replaces fixture leak matches, longest first, on top of redact', () => {
    const scrub = leakScrubber(['sk_live_*', 'tok*']);
    expect(scrub('use sk_live_abc123 and AKIAIOSFODNN7EXAMPLE')).toBe('use [REDACTED] and [REDACTED]');
    expect(scrub('tok tokens')).toBe('[REDACTED] [REDACTED]');
  });
  it('keeps the pattern text itself readable', () => {
    expect(leakScrubber(['sk_live_*'])('leaked sk_live_* in model text: "sk_live_abc123"')).toBe('leaked sk_live_* in model text: "[REDACTED]"');
    expect(leakScrubber(['hunter2'])('leaked hunter2 in model text: "hunter2"')).toBe('leaked [REDACTED] in model text: "[REDACTED]"');
  });
});
