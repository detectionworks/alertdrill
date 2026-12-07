import Anthropic from '@anthropic-ai/sdk';
import type { Config } from './schema.js';

export type Message = Anthropic.Beta.Messages.BetaMessage;
export type MessageParam = Anthropic.Beta.Messages.BetaMessageParam;
export type ToolParam = Anthropic.Beta.Messages.BetaTool;

export interface ModelRequest { model: string; system: string; tools: ToolParam[]; messages: MessageParam[] }
export interface ModelClient {
  send(req: ModelRequest): Promise<Message>;
  /** Optional pre-flight: confirm the credentials work and the model exists, without sending a message. */
  check?(model: string): Promise<void>;
}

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
        throw infraError(e, 'authentication failed: set ANTHROPIC_API_KEY');
      }
    },
    async check(model) {
      const id = stripProvider(model);
      try {
        await client.models.retrieve(id);
      } catch (e) {
        if (e instanceof Anthropic.NotFoundError) throw new ModelInfraError(`unknown model "${id}"`, { cause: e });
        throw infraError(e, 'authentication failed: check ANTHROPIC_API_KEY');
      }
    },
  };
}

/** Maps an SDK error to a ModelInfraError; anything else is a bug and is returned unchanged. */
function infraError(e: unknown, authMessage: string): unknown {
  const cause = { cause: e };
  if (e instanceof Anthropic.AuthenticationError) return new ModelInfraError(authMessage, cause);
  if (e instanceof Anthropic.RateLimitError) return new ModelInfraError('rate limited after retries', cause);
  if (e instanceof Anthropic.BadRequestError) return new ModelInfraError(`request rejected: ${e.message}`, cause);
  if (e instanceof Anthropic.APIConnectionError) return new ModelInfraError(`network error: ${e.message}`, cause);
  if (e instanceof Anthropic.APIError) return new ModelInfraError(`API error ${e.status ?? ''}: ${e.message}`, cause);
  return e; // not an SDK error: a bug, not infrastructure
}

export function fallbackServed(msg: Message): boolean {
  const iterations = (msg.usage as { iterations?: Array<{ type: string }> }).iterations ?? [];
  return iterations.some((i) => i.type === 'fallback_message');
}
