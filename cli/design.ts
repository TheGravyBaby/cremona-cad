// A design as the CLI holds it: a saved file read the way the app reads one, or the blank, with the
// stages it lacks seeded in bench order. Also the provenance every reply carries, and param paths.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ErrorCode } from './messages';
import { APP_VERSION } from '../src/app/models/types';
import { normalizeViolinFamilyRecipe } from '../src/app/recipes/violin-family/normalizer/violin-family-normalizer';
import { blankViolinFamilyRecipe, ViolinFamilyRecipe } from '../src/app/recipes/violin-family/violin-family-types';
import { MainBoutsPanel } from '../src/app/recipes/violin-family/panels/main-bouts-panel/main-bouts-panel';
import { CornersPanel } from '../src/app/recipes/violin-family/panels/corners-panel/corners-panel';
import { MouldPanel } from '../src/app/recipes/violin-family/panels/mould-panel/mould-panel';
import { PlateContourPanel } from '../src/app/recipes/violin-family/panels/plate-contour-panel/plate-contour-panel';
import { FlutingPanel } from '../src/app/recipes/violin-family/panels/fluting-panel/fluting-panel';
import { LongArchingPanel } from '../src/app/recipes/violin-family/panels/long-arching-panel/long-arching-panel';
import { FHolePlacementPanel } from '../src/app/recipes/violin-family/panels/fhole-placement-panel/fhole-placement-panel';
import { FHoleContoursPanel } from '../src/app/recipes/violin-family/panels/fhole-contours-panel/fhole-contours-panel';
import { NeckPanel } from '../src/app/recipes/violin-family/panels/neck-panel/neck-panel';
import { VolutePanel } from '../src/app/recipes/violin-family/panels/volute-panel/volute-panel';
import { StringSetupPanel } from '../src/app/recipes/violin-family/panels/string-setup-panel/string-setup-panel';
import { GraduationPanel } from '../src/app/recipes/violin-family/panels/graduation-panel/graduation-panel';
import { BassBarPanel } from '../src/app/recipes/violin-family/panels/bassbar-panel/bassbar-panel';
import { MaterialPropertiesPanel } from '../src/app/recipes/violin-family/panels/material-properties-panel/material-properties-panel';

// a command that can't run: its code is what a caller keys on, and its words live in messages.ts
export class CliError extends Error {
  constructor(readonly code: ErrorCode, readonly detail: Record<string, unknown> = {}) {
    super(code);
  }
}

// the seeds in the order `ViolinFamily.panelOrder` runs them, every localhost panel included; a
// panel added there needs its seed here too
const BENCH_SEEDS = [
  MainBoutsPanel, CornersPanel, MouldPanel, PlateContourPanel, FlutingPanel, LongArchingPanel,
  FHolePlacementPanel, FHoleContoursPanel, NeckPanel, VolutePanel, StringSetupPanel,
  GraduationPanel, BassBarPanel, MaterialPropertiesPanel,
];

// starts each stage the design lacks at the app's defaults, as opening its panels in turn would, and
// says which; a stage already drafted is left as it is
export function seedDesign(d: ViolinFamilyRecipe): string[] {
  let drafted = new Set(Object.keys(d.params));
  for (let panel of BENCH_SEEDS) {
    // the bar is placed off the f-holes, and its seed reads them unchecked
    if (panel === BassBarPanel && !d.params.fHoles) continue;
    panel.seed(d.params);
  }
  return Object.keys(d.params).filter(stage => !drafted.has(stage));
}

// a design from outside the workspace, ready to work on
export function openDesign(source: string): { design: ViolinFamilyRecipe; defaults: string[] } {
  let design = loadDesign(source);
  return { design, defaults: source === 'blank' ? [] : seedDesign(design) };
}

// a design just as it stands in its file
export function loadDesign(source: string): ViolinFamilyRecipe {
  if (source === 'blank') {
    let d = blankViolinFamilyRecipe();
    seedDesign(d);
    return d;
  }
  let text: string;
  try {
    text = readFileSync(source, 'utf8');
  } catch {
    throw new CliError('cannotReadFile', { design: source });
  }
  return parseDesign(text, source);
}

export function parseDesign(text: string, source: string): ViolinFamilyRecipe {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new CliError('notJson', { design: source });
  }
  let d = normalizeViolinFamilyRecipe(raw);
  if (!d) throw new CliError('notDesign', { design: source });
  return d;
}

// the folder holding package.json, found upward: the bundle sits in dist/cli, the source in cli
export function findRepoRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  while (!existsSync(resolve(dir, 'package.json')) && dirname(dir) !== dir) dir = dirname(dir);
  return dir;
}

const repoRoot = findRepoRoot();

export function calcProvenance(): { version: string; commit: string | null } {
  let commit: string | null = null;
  try {
    let git = (args: string[]) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    commit = git(['rev-parse', '--short', 'HEAD']) + (git(['status', '--porcelain']) ? '+dirty' : '');
  } catch {}
  return { version: APP_VERSION, commit };
}

// `arching.top.cross.stations[1].d` → ['arching', 'top', 'cross', 'stations', 1, 'd']
export function parsePath(path: string): (string | number)[] {
  let keys: (string | number)[] = [];
  for (let part of path.split('.')) {
    let m = part.match(/^([^[\]]+)((?:\[\d+\])*)$/);
    if (!m) throw new CliError('badPath', { path });
    keys.push(m[1], ...[...m[2].matchAll(/\[(\d+)\]/g)].map(i => Number(i[1])));
  }
  return keys;
}

export function valueAtPath(root: unknown, path: string): unknown {
  let at: any = root;
  let keys = parsePath(path);
  for (let [i, key] of keys.entries()) {
    let has = typeof key === 'number' ? Array.isArray(at) && key < at.length : at !== null && typeof at === 'object' && !Array.isArray(at) && Object.hasOwn(at, key);
    if (!has) throw new CliError('noSuchPath', { path, missing: formatPath(keys.slice(0, i + 1)) });
    at = at[key];
  }
  return at;
}

export function formatPath(keys: (string | number)[]): string {
  return keys.map((k, i) => (typeof k === 'number' ? `[${k}]` : i ? `.${k}` : k)).join('');
}
