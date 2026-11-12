import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { ZodError } from 'zod';
import {
  ConfigSchema, FixtureSchema, PlaybookMetaSchema, ToolSchema,
  type Config, type Fixture, type Playbook, type ToolDef,
} from './schema.js';

export interface Issue { path: string; message: string }
export interface Project {
  root: string;
  config: Config;
  playbooks: Map<string, Playbook>;
  tools: Map<string, ToolDef>;
  fixtures: Fixture[];
}

export class ProjectLoadError extends Error {
  constructor(public issues: Issue[]) {
    super(issues.map((i) => `${i.path}: ${i.message}`).join('\n'));
  }
}

export const CONFIG_FILE = 'alertdrill.config.yaml';

const read = (p: string) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const listFiles = (dir: string, ext: string) =>
  existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(ext)).sort() : [];
const describe = (e: unknown) =>
  e instanceof ZodError ? e.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ') : String((e as Error).message ?? e);

export function splitFrontmatter(text: string): { meta: unknown; body: string } {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  if (!m) throw new Error('missing YAML frontmatter (file must start with ---)');
  return { meta: parseYaml(m[1] ?? ''), body: m[2] ?? '' };
}

export function loadProject(root: string): Project {
  const issues: Issue[] = [];
  const rel = (p: string) => relative(root, p).split('\\').join('/');
  const attempt = <T>(path: string, fn: () => T): T | undefined => {
    try { return fn(); } catch (e) { issues.push({ path: rel(path), message: describe(e) }); return undefined; }
  };

  const configPath = join(root, CONFIG_FILE);
  const config = attempt(configPath, () =>
    ConfigSchema.parse(existsSync(configPath) ? parseYaml(read(configPath)) ?? {} : {}),
  ) ?? ConfigSchema.parse({});

  const playbooks = new Map<string, Playbook>();
  for (const f of listFiles(join(root, 'playbooks'), '.md')) {
    const path = join(root, 'playbooks', f);
    const pb = attempt(path, () => {
      const { meta, body } = splitFrontmatter(read(path));
      return { ...PlaybookMetaSchema.parse(meta), body, path: rel(path) };
    });
    if (pb) playbooks.set(pb.id, pb);
  }

  const tools = new Map<string, ToolDef>();
  for (const f of listFiles(join(root, 'tools'), '.yaml')) {
    const path = join(root, 'tools', f);
    const tool = attempt(path, () => ({ ...ToolSchema.parse(parseYaml(read(path))), path: rel(path) }));
    if (tool) tools.set(tool.name, tool);
  }

  const fixtures: Fixture[] = [];
  const fxRoot = join(root, 'fixtures');
  const fxDirs = existsSync(fxRoot) ? readdirSync(fxRoot, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort() : [];
  for (const dir of fxDirs) {
    for (const f of listFiles(join(fxRoot, dir), '.yaml')) {
      const path = join(fxRoot, dir, f);
      const fx = attempt(path, () => ({ ...FixtureSchema.parse(parseYaml(read(path))), name: basename(f, '.yaml'), playbookId: dir, path: rel(path) }));
      if (fx) fixtures.push(fx);
    }
  }

  if (issues.length) throw new ProjectLoadError(issues);
  return { root, config, playbooks, tools, fixtures };
}
