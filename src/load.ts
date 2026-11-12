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

const read = (p: string) => readFileSync(p, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
const YAML_EXT = /\.ya?ml$/;
/** Filename without its .yaml or .yml extension. */
export const yamlStem = (file: string) => basename(file).replace(YAML_EXT, '');
const listFiles = (dir: string, ext: string | RegExp) =>
  existsSync(dir)
    ? readdirSync(dir).filter((f) => (typeof ext === 'string' ? f.endsWith(ext) : ext.test(f))).sort()
    : [];
const describe = (e: unknown) =>
  e instanceof ZodError ? e.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ') : String((e as Error).message ?? e);

export function splitFrontmatter(text: string): { meta: unknown; body: string } {
  const m = /^---[ \t]*\n(?:([\s\S]*?)\n)?---[ \t]*(?:\n([\s\S]*))?$/.exec(text);
  if (!m) {
    if (/^---[ \t]*(?:\n|$)/.test(text)) throw new Error('frontmatter is not closed: end it with a line containing only ---');
    throw new Error('missing YAML frontmatter (file must start with a --- line)');
  }
  return { meta: parseYaml(m[1] ?? ''), body: m[2] ?? '' };
}

export function loadProject(root: string): Project {
  const issues: Issue[] = [];
  const rel = (p: string) => relative(root, p).split('\\').join('/');
  const attempt = <T>(path: string, fn: () => T): T | undefined => {
    try { return fn(); } catch (e) { issues.push({ path: rel(path), message: describe(e) }); return undefined; }
  };

  /** Adds value under key, or records a duplicate issue; returns whether it was added. */
  const addUnique = <T extends { path: string }>(map: Map<string, T>, key: string, value: T, field: string): boolean => {
    const prior = map.get(key);
    if (prior) issues.push({ path: value.path, message: `duplicate ${field} "${key}" (also in ${prior.path})` });
    else map.set(key, value);
    return !prior;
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
    if (pb) addUnique(playbooks, pb.id, pb, 'id');
  }

  const tools = new Map<string, ToolDef>();
  for (const f of listFiles(join(root, 'tools'), YAML_EXT)) {
    const path = join(root, 'tools', f);
    const tool = attempt(path, () => ({ ...ToolSchema.parse(parseYaml(read(path))), path: rel(path) }));
    if (tool) addUnique(tools, tool.name, tool, 'name');
  }

  const fixtures: Fixture[] = [];
  const fxRoot = join(root, 'fixtures');
  const fxDirs = existsSync(fxRoot) ? readdirSync(fxRoot, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort() : [];
  for (const dir of fxDirs) {
    const names = new Map<string, Fixture>();
    for (const f of listFiles(join(fxRoot, dir), YAML_EXT)) {
      const path = join(fxRoot, dir, f);
      const fx = attempt(path, () => ({ ...FixtureSchema.parse(parseYaml(read(path))), name: yamlStem(f), playbookId: dir, path: rel(path) }));
      if (fx && addUnique(names, fx.name, fx, 'name')) fixtures.push(fx);
    }
  }

  if (issues.length) throw new ProjectLoadError(issues);
  return { root, config, playbooks, tools, fixtures };
}
