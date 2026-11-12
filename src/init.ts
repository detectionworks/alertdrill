import { cpSync, existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// src/init.ts and dist/init.js both sit one level below the package root.
const PACKS = join(dirname(fileURLToPath(import.meta.url)), '..', 'packs');

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));

export function initPack(pack: string, target: string): string[] {
  const src = join(PACKS, pack);
  if (!existsSync(src)) throw new Error(`unknown pack "${pack}" (available: ${readdirSync(PACKS).join(', ')})`);
  const files = walk(src).map((f) => relative(src, f).split('\\').join('/')).sort();
  const clash = files.filter((f) => existsSync(join(target, f)));
  if (clash.length) throw new Error(`${clash[0]} already exists; init only writes into a project without these files`);
  cpSync(src, target, { recursive: true, errorOnExist: true, force: false });
  return files;
}
