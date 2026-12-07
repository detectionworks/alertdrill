import { statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Command, CommanderError } from 'commander';
import { affectedPlaybooks, changedFiles } from './changed.js';
import { initPack } from './init.js';
import { lintProject } from './lint.js';
import { loadProject, ProjectLoadError, type Project } from './load.js';
import { ModelInfraError, anthropicClient, type ModelClient } from './model.js';
import { redact } from './patterns.js';
import { renderMarkdown, renderTable } from './report.js';
import { runCases, type CaseResult } from './run.js';
import { VERSION } from './version.js';

export interface Deps { log: (s: string) => void; client?: ModelClient }

const isDir = (p: string) => { try { return statSync(p).isDirectory(); } catch { return false; } };

function loadAndLint(dir: string, log: Deps['log']): Project | undefined {
  if (!isDir(join(dir, 'playbooks'))) {
    log(`error  no playbooks/ directory in ${dir}; run "alertdrill init" first`);
    return undefined;
  }
  try {
    const project = loadProject(dir);
    const issues = lintProject(project);
    for (const i of issues) log(`${i.level === 'error' ? 'error' : 'warn '}  ${i.path}: ${i.message}`);
    return issues.some((i) => i.level === 'error') ? undefined : project;
  } catch (e) {
    if (e instanceof ProjectLoadError) { for (const i of e.issues) log(`error  ${i.path}: ${i.message}`); return undefined; }
    throw e;
  }
}

export async function main(argv: string[], deps: Deps): Promise<number> {
  let code = 0;
  const program = new Command('alertdrill').version(VERSION).exitOverride()
    .configureOutput({ writeOut: (s) => deps.log(s.trimEnd()), writeErr: (s) => deps.log(s.trimEnd()) });

  program.command('init').description('copy a starter pack into a directory')
    .option('--pack <name>', 'pack to copy', 'soc').option('--dir <dir>', 'target directory', '.')
    .action((o: { pack: string; dir: string }) => {
      try {
        const files = initPack(o.pack, resolve(o.dir));
        deps.log(`Wrote ${files.length} files. Next: set ANTHROPIC_API_KEY and run "alertdrill test".`);
      } catch (e) { deps.log(`error  ${(e as Error).message}`); code = 2; }
    });

  program.command('lint').description('check playbooks, tools and fixtures without calling a model')
    .option('--dir <dir>', 'project directory', '.')
    .action((o: { dir: string }) => {
      const p = loadAndLint(resolve(o.dir), deps.log);
      code = p ? 0 : 2;
      if (p) deps.log(`OK: ${p.playbooks.size} playbooks, ${p.fixtures.length} fixtures`);
    });

  program.command('test').description('replay playbooks against their fixtures')
    .option('--dir <dir>', 'project directory', '.')
    .option('--changed <base>', 'only playbooks affected by changes since <base> (git ref)')
    .option('--json <file>', 'results file, relative to --dir', 'alertdrill-results.json')
    .option('--markdown <file>', 'also write a PR-comment markdown report, relative to the current directory')
    .action(async (o: { dir: string; changed?: string; json: string; markdown?: string }) => {
      const dir = resolve(o.dir);
      const project = loadAndLint(dir, deps.log);
      if (!project) { code = 2; return; }
      let only: Set<string> | undefined;
      if (o.changed !== undefined) {
        try { only = affectedPlaybooks(project, changedFiles(dir, o.changed)); }
        catch (e) { deps.log(`error  ${(e as Error).message}`); code = 2; return; }
      }
      let results: CaseResult[];
      if (only?.size === 0) {
        // Nothing to run, so no API key is needed; still write the (empty) reports.
        deps.log('No playbooks affected by this change.');
        results = [];
        code = 0;
      } else {
        let client = deps.client;
        if (!client) {
          if (!process.env.ANTHROPIC_API_KEY) { deps.log('error  ANTHROPIC_API_KEY is not set'); code = 3; return; }
          client = anthropicClient(project.config);
        }
        // One cheap check before any case, so a bad key or model name is one clear error, not one per case.
        const models = new Set([project.config.model, ...[...project.playbooks.values()].flatMap((pb) => (pb.model ? [pb.model] : []))]);
        try {
          for (const m of models) await client.check?.(m);
        } catch (e) {
          if (!(e instanceof ModelInfraError)) throw e;
          deps.log(`error  ${redact(e.message)}`); code = 3; return;
        }
        results = await runCases(project, { client, only });
        deps.log(renderTable(results));
        code = results.some((r) => r.status === 'FAIL') ? 1 : results.some((r) => r.status === 'ERROR') ? 3 : 0;
      }
      // A write failure must not hide a FAIL or ERROR result; it only turns a clean run into exit 2.
      const write = (file: string, body: string) => {
        try { writeFileSync(file, body); } catch (e) {
          deps.log(`error  could not write ${file}: ${redact((e as Error).message)}`);
          if (code === 0) code = 2;
        }
      };
      write(resolve(dir, o.json), JSON.stringify({ version: VERSION, results }, null, 2));
      if (o.markdown) write(resolve(o.markdown), renderMarkdown(results, { changedOnly: o.changed !== undefined }));
    });

  try {
    await program.parseAsync(argv, { from: 'user' });
  } catch (e) {
    if (e instanceof CommanderError) return e.exitCode === 0 ? 0 : 2;
    // A bug in AlertDrill: one line, not a stack trace.
    deps.log(`error  internal error: ${redact(e instanceof Error ? e.message : String(e))}`);
    return 2;
  }
  return code;
}
