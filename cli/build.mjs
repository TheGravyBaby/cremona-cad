// Bundles the CLI for Node from the app's own sources. The app's files import an SVG and the
// panels name their templates, so those load as text; nothing reads them outside a browser.
import { build } from 'esbuild';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const bundle = resolve(root, 'dist/cli/cremona.mjs');

const { outputFiles } = await build({
  entryPoints: [resolve(root, 'cli/main.ts')],
  outfile: bundle,
  write: false,
  bundle: true,
  platform: 'node',
  format: 'esm',
  tsconfig: resolve(root, 'tsconfig.app.json'),
  loader: { '.svg': 'text', '.md': 'text', '.html': 'text' },
  // the bundled app is CommonJS in places; esm output needs require for those
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  logLevel: 'error',
});

// several commands may run at once, each building the bundle another is about to load, so it is
// renamed into place whole
const tmp = `${bundle}.${process.pid}.tmp`;
mkdirSync(dirname(bundle), { recursive: true });
writeFileSync(tmp, outputFiles[0].contents);
renameSync(tmp, bundle);
