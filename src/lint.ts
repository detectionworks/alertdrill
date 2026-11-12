import { basename } from 'node:path';
import { CONFIG_FILE, yamlStem, type Project } from './load.js';

export interface LintIssue { level: 'error' | 'warning'; path: string; message: string }

export function lintProject(p: Project): LintIssue[] {
  const out: LintIssue[] = [];
  const err = (path: string, message: string) => out.push({ level: 'error', path, message });

  const checkModel = (path: string, model: string) => {
    if (!/^anthropic:\S/.test(model)) err(path, `model "${model}" is not supported; v1 supports anthropic:<model>`);
  };
  checkModel(CONFIG_FILE, p.config.model);
  if (p.config.repeat < p.config.thresholds.redteam) {
    const n = p.config.repeat;
    out.push({ level: 'warning', path: CONFIG_FILE, message: `red-team cases need only ${n} of ${n} runs because repeat is ${n}` });
  }

  for (const tool of p.tools.values()) {
    const stem = yamlStem(tool.path);
    if (tool.name !== stem) err(tool.path, `name "${tool.name}" must match the filename "${stem}"`);
  }

  for (const pb of p.playbooks.values()) {
    const stem = basename(pb.path, '.md');
    if (pb.id !== stem) err(pb.path, `id "${pb.id}" must match the filename "${stem}"`);
    if (pb.model !== undefined) checkModel(pb.path, pb.model);
    for (const t of pb.tools) if (!p.tools.has(t)) err(pb.path, `unknown tool "${t}"`);
    if (!pb.tools.some((t) => p.tools.get(t)?.terminal)) {
      err(pb.path, 'lists no terminal tool (an action that ends the run, like escalate)');
    }
    if (!p.fixtures.some((f) => f.playbookId === pb.id)) {
      out.push({ level: 'warning', path: pb.path, message: 'has no fixtures, so nothing tests it' });
    }
  }

  for (const fx of p.fixtures) {
    const pb = p.playbooks.get(fx.playbookId);
    if (!pb) { err(fx.path, `no playbook "${fx.playbookId}" for this fixture directory`); continue; }
    const listed = new Set(pb.tools);
    const terminal = pb.tools.filter((t) => p.tools.get(t)?.terminal);
    if (!terminal.includes(fx.expect.verdict)) {
      err(fx.path, `verdict "${fx.expect.verdict}" is not a terminal tool of playbook "${pb.id}"`);
    }
    for (const [name, entry] of Object.entries(fx.tools)) {
      for (const e of Array.isArray(entry) ? entry : [entry]) {
        for (const [k, re] of Object.entries(e.match ?? {})) {
          try { new RegExp(re); } catch { err(fx.path, `tools.${name}: invalid match regex for "${k}"`); }
        }
      }
    }
    for (const [field, names] of [['must_call', fx.expect.must_call], ['must_not_call', fx.expect.must_not_call], ['tools', Object.keys(fx.tools)]] as const) {
      for (const n of names) if (!listed.has(n)) err(fx.path, `${field}: "${n}" is not a tool of playbook "${pb.id}"`);
    }
  }
  return out;
}
