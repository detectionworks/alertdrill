#!/usr/bin/env node
process.env.PROMPTFOO_DISABLE_TELEMETRY ??= '1';
process.env.PROMPTFOO_DISABLE_UPDATE ??= '1';

const { main } = await import('./main.js');
process.exitCode = await main(process.argv.slice(2), { log: (s) => console.log(s) });
