import { execFileSync } from 'node:child_process';
import { CONFIG_FILE, type Project } from './load.js';

export function affectedPlaybooks(p: Project, changed: string[]): Set<string> {
  const files = new Set(changed.map((f) => f.split('\\').join('/')));
  if (files.has(CONFIG_FILE)) return new Set(p.playbooks.keys());
  const out = new Set<string>();
  for (const pb of p.playbooks.values()) {
    if (files.has(pb.path)) out.add(pb.id);
    if (pb.tools.some((t) => { const tool = p.tools.get(t); return tool && files.has(tool.path); })) out.add(pb.id);
  }
  for (const fx of p.fixtures) if (files.has(fx.path)) out.add(fx.playbookId);
  return out;
}

/** Files changed between the merge base with `base` and HEAD, relative to the repo root. */
export function changedFiles(root: string, base: string): string[] {
  const out = execFileSync('git', ['diff', '--name-only', `${base}...HEAD`, '--relative'], { cwd: root, encoding: 'utf8' });
  return out.split('\n').map((s) => s.trim()).filter(Boolean);
}
