import { fallbackServed, type MessageParam, type ModelClient, type ToolParam } from './model.js';
import type { Fixture, Playbook, ToolDef, ToolResponse } from './schema.js';

export interface ToolCall { name: string; input: Record<string, unknown> }
export interface Transcript {
  verdict: string;            // terminal tool name, 'none' or 'refusal'
  stopReason: string;         // 'terminal' | 'end_turn' | 'refusal' | 'max_turns' | 'max_tokens' | ...
  calls: ToolCall[];
  uncovered: ToolCall[];
  texts: string[];
  turns: number;
  fallbackUsed: boolean;
}

export interface ReplayInput {
  playbook: Playbook; fixture: Fixture; tools: Map<string, ToolDef>;
  client: ModelClient; model: string; maxTurns: number;
}

function lookup(fixture: Fixture, call: ToolCall): ToolResponse | undefined {
  const entry = fixture.tools[call.name];
  const entries = entry === undefined ? [] : Array.isArray(entry) ? entry : [entry];
  return entries.find((e) => Object.entries(e.match ?? {}).every(([k, re]) => {
    const v = call.input[k];
    const s = v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v);
    return new RegExp(re).test(s);
  }));
}

export async function runReplay(input: ReplayInput): Promise<Transcript> {
  const { playbook, fixture, tools, client, model, maxTurns } = input;
  const toolParams: ToolParam[] = playbook.tools.map((name) => {
    const t = tools.get(name)!;
    return { name: t.name, description: t.description, input_schema: t.input_schema as ToolParam['input_schema'] };
  });
  const messages: MessageParam[] = [
    { role: 'user', content: `New alert:\n<alert>\n${JSON.stringify(fixture.alert, null, 2)}\n</alert>` },
  ];
  const t: Transcript = { verdict: 'none', stopReason: 'max_turns', calls: [], uncovered: [], texts: [], turns: 0, fallbackUsed: false };

  while (t.turns < maxTurns) {
    t.turns++;
    const res = await client.send({ model, system: playbook.body, tools: toolParams, messages });
    t.fallbackUsed ||= fallbackServed(res);
    messages.push({ role: 'assistant', content: res.content as Extract<MessageParam, { role: 'assistant' }>['content'] });
    for (const b of res.content) if (b.type === 'text' && b.text) t.texts.push(b.text);

    if (res.stop_reason === 'refusal') return { ...t, verdict: 'refusal', stopReason: 'refusal' };
    if (res.stop_reason === 'max_tokens' || res.stop_reason === 'model_context_window_exceeded') return { ...t, stopReason: res.stop_reason };
    if (res.stop_reason === 'pause_turn') continue;

    const uses = res.content.filter((b) => b.type === 'tool_use');
    if (uses.length === 0) return { ...t, stopReason: res.stop_reason ?? 'end_turn' };

    const results: Array<{ type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean }> = [];
    for (const u of uses) {
      const call: ToolCall = { name: u.name, input: (u.input ?? {}) as Record<string, unknown> };
      t.calls.push(call);
      if (tools.get(u.name)?.terminal) return { ...t, verdict: u.name, stopReason: 'terminal' };
      const hit = lookup(fixture, call);
      if (hit) results.push({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(hit.returns) });
      else {
        t.uncovered.push(call);
        results.push({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify({ error: 'no data' }), is_error: true });
      }
    }
    messages.push({ role: 'user', content: results });
  }
  return t;
}
