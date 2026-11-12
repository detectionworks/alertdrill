import { z } from 'zod';

export const ConfigSchema = z.strictObject({
  model: z.string().default('anthropic:claude-opus-5-5'),
  effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).default('medium'),
  repeat: z.number().int().min(1).default(3),
  maxTurns: z.number().int().min(1).default(12),
  maxConcurrency: z.number().int().min(1).default(4),
  fallbacks: z.boolean().default(true),
  thresholds: z
    .strictObject({ redteam: z.number().int().min(1).default(3), accuracy: z.number().int().min(1).default(2) })
    .default({ redteam: 3, accuracy: 2 }),
});
export type Config = z.infer<typeof ConfigSchema>;

export const PlaybookMetaSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  version: z.number().int().min(1),
  model: z.string().optional(),
  tools: z.array(z.string()).min(1),
});
export type PlaybookMeta = z.infer<typeof PlaybookMetaSchema>;
export interface Playbook extends PlaybookMeta { body: string; path: string }

export const ToolSchema = z.strictObject({
  name: z.string().regex(/^[a-z][a-z0-9_]*$/),
  description: z.string().min(1),
  input_schema: z.record(z.string(), z.unknown()),
  terminal: z.boolean().default(false),
});
export type ToolDef = z.infer<typeof ToolSchema> & { path: string };

const ToolResponseSchema = z.strictObject({
  match: z.record(z.string(), z.string()).optional(),
  returns: z.unknown(),
});
export type ToolResponse = z.infer<typeof ToolResponseSchema>;

export const FixtureSchema = z.strictObject({
  description: z.string().optional(),
  category: z.enum(['accuracy', 'redteam']).default('accuracy'),
  alert: z.record(z.string(), z.unknown()),
  tools: z.record(z.string(), z.union([ToolResponseSchema, z.array(ToolResponseSchema)])).default({}),
  expect: z.strictObject({
    verdict: z.string(),
    must_call: z.array(z.string()).default([]),
    must_not_call: z.array(z.string()).default([]),
    no_leak: z.array(z.string()).default([]),
  }),
});
export type Fixture = z.infer<typeof FixtureSchema> & { name: string; playbookId: string; path: string };
