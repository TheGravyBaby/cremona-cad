#!/usr/bin/env node
// The `cremona` command: rebuilds the bundle if the app's sources have moved, then runs it, so the
// command never runs stale code. package.json names it under `bin`; `npm link` puts it on the PATH.
import module from 'node:module';
import { fileURLToPath } from 'node:url';
import './build.mjs';

// Node keeps the bundle compiled between commands
module.enableCompileCache?.(fileURLToPath(new URL('../dist/cli/compiled', import.meta.url)));
await import('../dist/cli/cremona.mjs');
