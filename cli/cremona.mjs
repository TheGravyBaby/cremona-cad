#!/usr/bin/env node
// The `cremona` command: rebuilds the bundle from the app's sources, then runs it, so the command
// never runs stale code. package.json names it under `bin`; `npm link` puts it on the PATH.
import './build.mjs';
await import('../dist/cli/cremona.mjs');
