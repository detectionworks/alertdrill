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

/** Files changed between the merge base with `base` and HEAD, relative to `root` (files outside it are left out). */
export function changedFiles(root: string, base: string): string[] {
  if (base === '' || base.startsWith('-')) throw new Error(`invalid base "${base}"`);
  let out: string;
  try {
    out = execFileSync('git', ['diff', '-z', '--name-only', '--relative', `${base}...HEAD`, '--'], {
      cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (e) {
    const stderr = String((e as { stderr?: unknown }).stderr ?? '').trim();
    throw new Error(`cannot diff against ${base}: ${stderr.split('\n')[0] || (e as Error).message}`, { cause: e });
  }
  return out.split('\0').filter(Boolean);
}
