// Bundles the CLI for Node from the app's own sources, unless the bundle standing was made from the
// sources as they are. The app's files import an SVG and the panels name their templates, so those
// load as text; nothing reads them outside a browser.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const bundle = resolve(root, 'dist/cli/cremona.mjs');

// what shapes the bundle without being bundled
const SETTINGS = ['cli/build.mjs', 'package.json', 'tsconfig.json', 'tsconfig.app.json', 'node_modules/esbuild/package.json'];

const stampOf = file => {
  const { mtimeMs, size } = statSync(resolve(root, file));
  return [file, mtimeMs, size];
};

// the bundle's first line lists every file it came from, with its time and size. It rides in the
// bundle, so another call's build can't part the two
function isFresh() {
  try {
    const text = readFileSync(bundle);
    const stamps = JSON.parse(text.toString('utf8', 3, text.indexOf('\n')));
    return stamps.length > 0 && stamps.every(([file, mtimeMs, size]) => {
      const now = stampOf(file);
      return now[1] === mtimeMs && now[2] === size;
    });
  } catch {
    return false;
  }
}

if (!isFresh()) {
  const started = Date.now();
  const { build } = await import('esbuild');
  const { outputFiles, metafile } = await build({
    absWorkingDir: root,
    entryPoints: [resolve(root, 'cli/main.ts')],
    outfile: bundle,
    write: false,
    metafile: true,
    bundle: true,
    platform: 'node',
    format: 'esm',
    tsconfig: resolve(root, 'tsconfig.app.json'),
    loader: { '.svg': 'text', '.md': 'text', '.html': 'text' },
    // the bundled app is CommonJS in places; esm output needs require for those
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
    logLevel: 'error',
  });
  const contents = outputFiles[0].contents;
  const id = createHash('sha1').update(contents).digest('hex').slice(0, 16);
  // a file saved while the build ran may not be the one it read, so that bundle is built again next time
  const stamps = [...SETTINGS, ...Object.keys(metafile.inputs)].map(stampOf);
  const settled = stamps.every(([, mtimeMs]) => mtimeMs < started);

  // several commands may run at once, each building the bundle another is about to load, so it is
  // renamed into place whole
  const tmp = `${bundle}.${process.pid}.tmp`;
  mkdirSync(dirname(bundle), { recursive: true });
  writeFileSync(tmp, Buffer.concat([
    Buffer.from(`// ${JSON.stringify(settled ? stamps : [])}\nglobalThis.CREMONA_BUILD = '${id}';\n`),
    contents,
  ]));
  renameSync(tmp, bundle);
}
