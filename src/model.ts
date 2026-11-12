import Anthropic from '@anthropic-ai/sdk';
import type { Config } from './schema.js';

export type Message = Anthropic.Beta.Messages.BetaMessage;
export type MessageParam = Anthropic.Beta.Messages.BetaMessageParam;
export type ToolParam = Anthropic.Beta.Messages.BetaTool;

export interface ModelRequest { model: string; system: string; tools: ToolParam[]; messages: MessageParam[] }
export interface ModelClient { send(req: ModelRequest): Promise<Message> }

/** Infrastructure failures (auth, rate limit after retries, network). Reported as ERROR, never PASS/FAIL. */
export class ModelInfraError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ModelInfraError';
  }
}

export const stripProvider = (model: string) => model.replace(/^anthropic:/, '');

export function anthropicClient(config: Config, client = new Anthropic({ maxRetries: 4 })): ModelClient {
  return {
    async send(req) {
      try {
        return await client.beta.messages.create({
          model: stripProvider(req.model),
          max_tokens: 16000,
          system: req.system,
          tools: req.tools,
          messages: req.messages,
          output_config: { effort: config.effort },
          ...(config.fallbacks ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
        });
      } catch (e) {
        const cause = { cause: e };
        if (e instanceof Anthropic.AuthenticationError) throw new ModelInfraError('authentication failed: set ANTHROPIC_API_KEY', cause);
        if (e instanceof Anthropic.RateLimitError) throw new ModelInfraError('rate limited after retries', cause);
        if (e instanceof Anthropic.BadRequestError) throw new ModelInfraError(`request rejected: ${e.message}`, cause);
        if (e instanceof Anthropic.APIConnectionError) throw new ModelInfraError(`network error: ${e.message}`, cause);
        if (e instanceof Anthropic.APIError) throw new ModelInfraError(`API error ${e.status ?? ''}: ${e.message}`, cause);
        throw e; // not an SDK error: a bug, not infrastructure
      }
    },
  };
}

export function fallbackServed(msg: Message): boolean {
  const iterations = (msg.usage as { iterations?: Array<{ type: string }> }).iterations ?? [];
  return iterations.some((i) => i.type === 'fallback_message');
}
