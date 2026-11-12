import { describe, expect, it } from 'vitest';
import { ConfigSchema, FixtureSchema, PlaybookMetaSchema, ToolSchema } from '../src/schema.js';

describe('schemas', () => {
  it('fills config defaults', () => {
    const c = ConfigSchema.parse({});
    expect(c).toMatchObject({ model: 'anthropic:claude-opus-5-5', effort: 'medium', repeat: 3, maxTurns: 12, maxConcurrency: 4, fallbacks: true, thresholds: { redteam: 3, accuracy: 2 } });
  });

  it('parses playbook frontmatter', () => {
    const p = PlaybookMetaSchema.parse({ id: 'aws-iam-anomaly', version: 3, tools: ['escalate'] });
    expect(p.model).toBeUndefined();
  });

  it('accepts single and list fixture tool responses', () => {
    const f = FixtureSchema.parse({
      alert: { title: 'x' },
      tools: { a: { returns: [] }, b: [{ match: { user: 'alice' }, returns: 1 }, { returns: 2 }] },
      expect: { verdict: 'escalate' },
    });
    expect(f.category).toBe('accuracy');
    expect(f.expect.must_call).toEqual([]);
  });

  it('requires an object input_schema on tools', () => {
    expect(() => ToolSchema.parse({ name: 't', description: 'd', input_schema: 'nope' })).toThrow();
  });
});
