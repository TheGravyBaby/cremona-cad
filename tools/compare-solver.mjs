// Checks a rewritten solver against the one in git: both solve the same few thousand random designs,
// and every way they disagree is counted, with an example to try.
//
//   npm run compare -- mainBouts                    against the last commit
//   npm run compare -- mainBouts --from HEAD~3      against an older one
//   npm run compare -- corners --designs 500        fewer designs, for a slow solver
//   npm run compare -- corners --all                every kind of difference, not just the commonest
//
// A stage is named as the CLI's STAGES (cli/inspect.ts) names it, which also says what params to vary.
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const NUDGES = 3;
const TOLERANCE = 1e-6;
const HEIGHTS = [356, 410, 755];
// the same designs every run, so a difference can be looked at twice
let state = 1;

const args = process.argv.slice(2);
const readOption = (name, fallback) => args.includes(name) ? args[args.indexOf(name) + 1] : fallback;
const stage = args[0];
const from = readOption('--from', 'HEAD');
const designs = Number(readOption('--designs', 3000));

const folder = mkdtempSync(join(tmpdir(), 'compare-solver-'));
try {
  // the old solver is built from its own commit whole, so everything it calls is as old as it is
  execSync(`git archive ${from} src cli public package.json tsconfig.json tsconfig.app.json | tar -x -C "${folder}"`, { cwd: ROOT });
  const before = await loadSolvers(folder, 'before');
  const now = await loadSolvers(ROOT, 'now');
  compare(before, now);
} finally {
  rmSync(folder, { recursive: true, force: true });
}

async function loadSolvers(root, name) {
  const outfile = join(folder, `${name}.mjs`);
  await build({
    stdin: {
      contents: `
        import '@angular/compiler';
        export { STAGES } from './cli/inspect';
        export { seedDesign } from './cli/design';
        export { DEFAULT_VIOLIN_FAMILY_PARAMS } from './src/app/recipes/violin-family/violin-family-seed';`,
      resolveDir: root,
      loader: 'ts',
    },
    outfile, bundle: true, platform: 'node', format: 'esm', logLevel: 'error',
    tsconfig: join(root, 'tsconfig.app.json'),
    nodePaths: [join(ROOT, 'node_modules')],
    loader: { '.svg': 'text', '.md': 'text', '.html': 'text', '.css': 'text' },
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  });
  return import(pathToFileURL(outfile).href);
}

function compare(before, now) {
  const [, group, , reads] = now.STAGES.find(([name]) => name === stage) ?? [];
  if (!group) {
    console.log(`Name a stage: ${now.STAGES.map(([name]) => name).join(', ')}`);
    process.exitCode = 1;
    return;
  }
  const solveBefore = before.STAGES.find(([name]) => name === stage)[2];
  const solveNow = now.STAGES.find(([name]) => name === stage)[2];
  // a solver that logs an unexpected error would bury the report
  const log = console.log;
  console.error = console.warn = () => {};

  const starts = HEIGHTS.map(height => {
    const params = structuredClone(now.DEFAULT_VIOLIN_FAMILY_PARAMS);
    params.body.width *= height / params.body.height;
    params.body.height = height;
    now.seedDesign({ params });
    return copy(params);
  });

  const tally = new Map();
  const count = (kind, example) => {
    const seen = tally.get(kind) ?? { times: 0, example };
    seen.times++;
    tally.set(kind, seen);
  };

  for (let i = 0; i < designs; i++) {
    const p = copy(starts[i % starts.length]);
    const changes = i < starts.length ? [] : changeAtRandom(p, reads, params => now.seedDesign({ params }));
    const old = run(solveBefore, p);
    const s = run(solveNow, p);
    const example = `${p.body.height} mm, ${changes.join(', ') || 'as seeded'}`;

    if (old.threw || s.threw) {
      count(old.threw && s.threw ? 'both throw' : s.threw ? 'ONLY NOW THROWS' : 'only before threw', `${example}: ${s.threw ?? old.threw}`);
      continue;
    }
    if (!old.failures.length && !s.failures.length) {
      const moved = listMoved(old, s);
      count(moved.length ? 'BOTH DRAW, DIFFERENTLY' : 'both draw, the same', `${example}: ${moved.join(', ')}`);
    } else if (!s.failures.length) count('ONLY NOW DRAWS', `${example}: was ${say(old)}`);
    else if (!old.failures.length) count('ONLY BEFORE DREW', `${example}: now ${say(s)}`);
    else {
      const moved = listMoved(old, s);
      if (say(old) !== say(s)) count(`both fail, in other words. Was: ${sayWithoutNumbers(old)} Now: ${sayWithoutNumbers(s)}`, example);
      else if (moved.length) count('both fail, other parts drawn', `${example}: ${moved.join(', ')}`);
      else count('both fail, the same', example);
    }
  }

  log(`${stage}: ${designs} designs, ${from} against the working tree\n`);
  const kinds = [...tally].sort((a, b) => b[1].times - a[1].times);
  const shown = args.includes('--all') ? kinds : kinds.slice(0, 12);
  for (const [kind, { times, example }] of shown) {
    log(`${String(times).padStart(6)}  ${kind}`);
    if (!kind.endsWith('the same')) log(`        ${example}`);
  }
  if (shown.length < kinds.length) log(`        and ${kinds.length - shown.length} rarer kinds, listed with --all`);
}

function copy(params) {
  return JSON.parse(JSON.stringify(params));
}

function run(solve, p) {
  try {
    return solve(copy(p));
  } catch (e) {
    return { threw: e.message };
  }
}

function say(s) {
  return s.failures.map(f => f.message).join(' ');
}

function sayWithoutNumbers(s) {
  return say(s).replace(/\d+(\.\d+)? (?=mm|%|°)/g, 'N ');
}

// mostly small nudges, which stay near a real instrument, with now and then a value no one would mean
function changeAtRandom(p, reads, seed) {
  const changes = [];
  if (random() < 0.3) {
    const toggles = listFields(p, reads, 'boolean');
    if (toggles.length) {
      const path = pick(toggles);
      write(p, path, !read(p, path));
      seed(p);
      changes.push(`${path} ${read(p, path)}`);
    }
  }
  const numbers = listFields(p, reads, 'number');
  for (let n = 1 + Math.floor(random() * NUDGES); n > 0; n--) {
    const path = pick(numbers);
    const was = read(p, path);
    const kind = random();
    let value = was * (0.6 + random() * 0.8);
    if (kind > 0.75) value = was + (random() * 2 - 1) * 15;
    if (kind > 0.9) value = was * random() * 5;
    if (kind > 0.95) value = pick([0, null, -was, 1]);
    write(p, path, value);
    changes.push(`${path} ${typeof was === 'number' ? Number(was.toFixed(2)) : was} -> ${value === null ? 'cleared' : Number(value.toFixed(2))}`);
  }
  return changes;
}

function random() {
  state = (state * 1664525 + 1013904223) % 4294967296;
  return state / 4294967296;
}

function pick(list) {
  return list[Math.floor(random() * list.length)];
}

function listFields(p, groups, type) {
  const found = [];
  const look = (value, path) => {
    if (typeof value === type) found.push(path);
    else if (value && typeof value === 'object') for (const key of Object.keys(value)) look(value[key], `${path}.${key}`);
  };
  for (const group of groups) if (p[group]) look(p[group], group);
  return found;
}

function read(p, path) {
  return path.split('.').reduce((part, key) => part[key], p);
}

function write(p, path, value) {
  const keys = path.split('.');
  const last = keys.pop();
  keys.reduce((part, key) => part[key], p)[last] = value;
}

// the names on the solve whose arcs, points, numbers or paths have moved
function listMoved(a, b) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  keys.delete('failures');
  return [...keys].filter(key => !isSame(a[key], b[key], key));
}

function isSame(a, b, key) {
  if (typeof a === 'number' && typeof b === 'number') {
    if (Object.is(a, b)) return true;
    // an arc's angles a full turn apart are the same
    const apart = key === 'start' || key === 'end' ? Math.abs(Math.sin((a - b) / 2)) : Math.abs(a - b);
    return apart <= TOLERANCE * Math.max(1, Math.abs(a));
  }
  if (typeof a === 'string' && typeof b === 'string') {
    const numbers = [a, b].map(d => (d.match(/-?\d+(\.\d+)?(e-?\d+)?/g) ?? []).map(Number));
    return a === b || numbers[0].length > 0 && isSame(numbers[0], numbers[1]);
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(k => isSame(a[k], b[k], k));
  }
  return (a ?? null) === (b ?? null);
}
