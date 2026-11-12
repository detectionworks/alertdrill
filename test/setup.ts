import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'vitest';

// Runs before each test file's imports, so promptfoo reads these when it loads.
process.env.PROMPTFOO_DISABLE_TELEMETRY = '1';
process.env.PROMPTFOO_DISABLE_UPDATE = '1';

// Keep promptfoo's config dir (~/.promptfoo by default) out of the user's home.
const configDir = mkdtempSync(join(tmpdir(), 'alertdrill-promptfoo-'));
process.env.PROMPTFOO_CONFIG_DIR = configDir;
afterAll(() => rmSync(configDir, { recursive: true, force: true }));
