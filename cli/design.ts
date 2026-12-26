// A design as the CLI holds it: a saved file read the way the app reads one, a template or the blank, with
// the stages it lacks seeded in bench order. Also the provenance every reply carries, and param paths.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BLANK, ErrorCode } from './messages';
import { APP_VERSION } from '../src/app/models/types';
import { normalizeViolinFamilyRecipe } from '../src/app/recipes/violin-family/normalizer/violin-family-normalizer';
import { blankViolinFamilyRecipe, ViolinFamilyPanelId, ViolinFamilyParams, ViolinFamilyRecipe, ViolinFamilyTemplate } from '../src/app/recipes/violin-family/violin-family-types';
import { CORPUS_TEMPLATES, shortName } from '../src/app/recipes/violin-family/templates/corpus';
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
  for (let panel of BENCH_SEEDS) panel.seed(d.params);
  return Object.keys(d.params).filter(stage => !drafted.has(stage));
}

// a design from outside the workspace, ready to work on
export function openDesign(source: string): { design: ViolinFamilyRecipe; defaults: string[] } {
  let design = loadDesign(source);
  return { design, defaults: source === 'blank' ? [] : seedDesign(design) };
}

// what `new` can start from: the templates the app serves, then the blank
export function listStarts(templates = CORPUS_TEMPLATES): { name: string; title: string; about: string }[] {
  return [...templates.map(t => ({ name: shortName(t), title: t.fileName, about: t.description ?? '' })), { name: 'blank', ...BLANK }];
}

// a template by its short name or its key
export function findTemplate(word: string, templates = CORPUS_TEMPLATES): ViolinFamilyTemplate | undefined {
  return templates.find(t => shortName(t) === word || t.key === word);
}

// a design just as it stands: the blank, a template, or else a file
export function loadDesign(source: string): ViolinFamilyRecipe {
  if (source === 'blank') {
    let d = blankViolinFamilyRecipe();
    seedDesign(d);
    return d;
  }
  let template = findTemplate(source);
  return template ? parseDesign(JSON.stringify(template), source) : readDesignFile(source);
}

export function readDesignFile(source: string): ViolinFamilyRecipe {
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

// the app version, on every JSON reply and in the files that record where they came from
export const PROVENANCE = { version: APP_VERSION };

// the panels whose params go by another name in the file. `inspect` and the failures speak of panels,
// so a path may start with either
const PANEL_PARAMS: Partial<Record<ViolinFamilyPanelId, keyof ViolinFamilyParams>> = {
  base: 'body', mainBouts: 'bouts', longArching: 'arching', crossArching: 'arching', fHolePlacement: 'fHoles',
  volute: 'scroll', pegbox: 'scroll', scrollWidths: 'scroll', materials: 'wood',
};

// a path as typed, put in the file's own words: `mainBouts.UBW` → `bouts.UBW`
export function readPath(typed: string): string {
  return typed.replace(/^\w+/, word => (Object.hasOwn(PANEL_PARAMS, word) ? PANEL_PARAMS[word as ViolinFamilyPanelId]! : word));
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
    if (!has) {
      let holds = at !== null && typeof at === 'object' && !Array.isArray(at) ? Object.keys(at) : [];
      throw new CliError('noSuchPath', { path, missing: formatPath(keys.slice(0, i + 1)), parent: formatPath(keys.slice(0, i)), holds });
    }
    at = at[key];
  }
  return at;
}

export function formatPath(keys: (string | number)[]): string {
  return keys.map((k, i) => (typeof k === 'number' ? `[${k}]` : i ? `.${k}` : k)).join('');
}
