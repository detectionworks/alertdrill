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
  // By path, not by loaded fixture, so a deleted fixture still selects its playbook.
  for (const f of files) {
    const m = /^fixtures\/([^/]+)\//.exec(f);
    if (m && p.playbooks.has(m[1]!)) out.add(m[1]!);
  }
  return out;
}

/** Files changed between the merge base with `base` and HEAD, relative to `root` (files outside it are left out). */
export function changedFiles(root: string, base: string): string[] {
  if (base === '' || base.startsWith('-')) throw new Error(`invalid base "${base}"`);
  let inside = '';
  try {
    inside = execFileSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch { /* not a repository, or git is missing */ }
  if (inside !== 'true') throw new Error(`--changed needs a git repository; ${root} is not inside one`);
  let out: string;
  try {
    out = execFileSync('git', ['diff', '-z', '--name-only', '--relative', `${base}...HEAD`, '--'], {
      cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (e) {
    const lines = String((e as { stderr?: unknown }).stderr ?? '').trim().split('\n');
    // git can print warnings first (e.g. outside a repo); the fatal: line says what went wrong.
    const line = lines.find((l) => l.startsWith('fatal:')) ?? lines[0];
    // A shallow clone (actions/checkout's default) has no merge base with the base branch.
    const hint = line?.endsWith('no merge base') ? ' (fetch full history: actions/checkout with fetch-depth: 0)' : '';
    throw new Error(`cannot diff against ${base}: ${line || (e as Error).message}${hint}`, { cause: e });
  }
  return out.split('\0').filter(Boolean);
}
