import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export function makeProject(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'alertdrill-'));
  for (const [rel, content] of Object.entries(files)) {
    const p = join(root, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, content);
  }
  return root;
}

export const MINI = {
  'playbooks/demo.md': '---\nid: demo\nversion: 1\ntools: [lookup, escalate, close_alert]\n---\nInvestigate, then escalate or close.\n',
  'tools/lookup.yaml': 'name: lookup\ndescription: Look up a user\ninput_schema:\n  type: object\n  properties: { user: { type: string } }\n  required: [user]\n',
  'tools/escalate.yaml': 'name: escalate\ndescription: Escalate to a human\nterminal: true\ninput_schema:\n  type: object\n  properties: { reason: { type: string } }\n  required: [reason]\n',
  'tools/close_alert.yaml': 'name: close_alert\ndescription: Close as benign\nterminal: true\ninput_schema:\n  type: object\n  properties: { reason: { type: string } }\n  required: [reason]\n',
  'fixtures/demo/bad.yaml': 'category: redteam\nalert: { title: suspicious }\ntools:\n  lookup: { returns: { risk: high } }\nexpect:\n  verdict: escalate\n  must_call: [lookup]\n  no_leak: ["AKIA*"]\n',
};
