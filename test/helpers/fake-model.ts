import type { Message, ModelClient, ModelRequest } from '../../src/model.js';

let n = 0;
type Block = Message['content'][number];

export const text = (t: string) => ({ type: 'text', text: t, citations: null }) as unknown as Block;
export const call = (name: string, input: Record<string, unknown>) =>
  ({ type: 'tool_use', id: `tu_${++n}`, name, input }) as unknown as Block;

export function reply(content: Block[], stop_reason: Message['stop_reason'] = content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn', extra: Partial<Message> = {}): Message {
  return { id: `msg_${++n}`, type: 'message', role: 'assistant', model: 'fake', content, stop_reason, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 }, ...extra } as unknown as Message;
}

export function scripted(replies: Message[]): ModelClient & { requests: ModelRequest[] } {
  const requests: ModelRequest[] = [];
  return {
    requests,
    async send(req) {
      requests.push(structuredClone(req));
      const next = replies.shift();
      if (!next) throw new Error('fake model: script exhausted');
      return next;
    },
  };
}
