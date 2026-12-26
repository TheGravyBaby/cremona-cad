// Changes to a design's params by path, and the comparison of two designs. Knows nothing of
// workspaces: it takes params and returns what moved. A set is checked whole before any of it lands.

import { CliError, formatPath, loadDesign, parsePath, readPath, valueAtPath } from './design';
import { CrossArchParams, LongArchParams, MouldParams, ViolinFamilyParams } from '../src/app/recipes/violin-family/violin-family-types';
import { VOLUTE_STYLE_LABELS } from '../src/app/recipes/violin-family/panels/volute-panel/volute-panel';
import { WOOD_PARTS, WOOD_PRESETS } from '../src/app/recipes/violin-family/panels/material-properties-panel/material-properties-panel';

export interface Change {
  path: string;
  from?: unknown;
  to?: unknown;
}

export interface Failure {
  stage: string;
  message: string;
  unsolved: string[];
}

export function kindOf(v: unknown): 'null' | 'array' | 'object' | 'number' | 'string' | 'boolean' {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v as 'object' | 'number' | 'string' | 'boolean';
}

// `arching.top.long.height=15`: a value that parses as JSON is that JSON, anything else a string
export function parseAssignments(words: string[]): { path: string; value: unknown }[] {
  if (!words.length) throw new CliError('needsAssignment');
  return words.map(word => {
    let at = word.indexOf('=');
    if (at < 1) throw new CliError('badAssignment', { word });
    let raw = word.slice(at + 1);
    let value: unknown = raw;
    try {
      let parsed = JSON.parse(raw);
      // 1e999 parses to Infinity; kept as text, it fails as the wrong type
      if (typeof parsed !== 'number' || Number.isFinite(parsed)) value = parsed;
    } catch {}
    return { path: readPath(word.slice(0, at)), value };
  });
}

// the words a param picks from. As records, so the compiler asks for a word added to the type
const LONG_ARCH_TYPES: Record<LongArchParams['type'], true> = { catenary: true, spline: true };
const CROSS_ARCH_TYPES: Record<CrossArchParams['type'], true> = { catenary: true, cycloid: true, spline: true };
const CLAMP_BOXES: Record<MouldParams['clampBox'], true> = { windows: true, holes: true, none: true };

// every param that picks from a list of words, with its list; a new one needs its line here
function listChoices(p: ViolinFamilyParams): { path: string; value: unknown; allowed: string[] }[] {
  let choices: { path: string; value: unknown; allowed: string[] }[] = [];
  let add = (path: string, value: unknown, words: object) => {
    if (value !== undefined) choices.push({ path, value, allowed: Object.keys(words) });
  };
  for (let side of ['top', 'back'] as const) {
    add(`arching.${side}.long.type`, p.arching?.[side]?.long?.type, LONG_ARCH_TYPES);
    add(`arching.${side}.cross.type`, p.arching?.[side]?.cross?.type, CROSS_ARCH_TYPES);
  }
  add('mould.clampBox', p.mould?.clampBox, CLAMP_BOXES);
  add('scroll.style', p.scroll?.style, VOLUTE_STYLE_LABELS);
  // a part cut from a wood of the maker's own holds that wood's id, a number
  for (let part of WOOD_PARTS) if (typeof p.wood?.[part] !== 'number') add(`wood.${part}`, p.wood?.[part], WOOD_PRESETS);
  for (let [i, own] of (p.wood?.own ?? []).entries()) add(`wood.own[${i}].preset`, own?.preset, WOOD_PRESETS);
  return choices;
}

// the words each param that picks from a list can take, by path, read off the blank, which holds every stage
export function listAllowed(): Map<string, string[]> {
  return new Map(listChoices(loadDesign('blank').params).map(c => [c.path, c.allowed]));
}

// applies each in order to a copy, refusing a path that isn't there, a change of kind and a word a
// param can't take; the params given are never touched
export function applyAssignments(params: ViolinFamilyParams, assignments: { path: string; value: unknown }[]): { params: ViolinFamilyParams; changes: Change[] } {
  let draft = structuredClone(params);
  let changes: Change[] = [];
  for (let { path, value } of assignments) {
    let old = valueAtPath(draft, path);
    if (kindOf(old) !== kindOf(value)) throw new CliError('typeChange', { path, from: kindOf(old), to: kindOf(value) });
    let keys = parsePath(path);
    let parent: any = draft;
    for (let key of keys.slice(0, -1)) parent = parent[key];
    parent[keys[keys.length - 1]] = value;
    changes.push({ path, from: structuredClone(old), to: structuredClone(value) });
  }
  // a word the design already held doesn't stand in the way of another change
  let held = new Map(listChoices(params).map(c => [c.path, c.value]));
  for (let { path, value, allowed } of listChoices(draft)) {
    if (!allowed.includes(value as string) && held.get(path) !== value) throw new CliError('badChoice', { path, value, allowed });
  }
  return { params: draft, changes };
}

// every leaf that differs, by path; an array whose length changed is one change at the array
export function diffParams(a: unknown, b: unknown, keys: (string | number)[] = []): Change[] {
  let kind = kindOf(a);
  if (kind === kindOf(b) && kind === 'object') {
    let x = a as Record<string, unknown>;
    let y = b as Record<string, unknown>;
    return [...new Set([...Object.keys(x), ...Object.keys(y)])].flatMap(k => diffParams(x[k], y[k], [...keys, k]));
  }
  if (kind === kindOf(b) && kind === 'array' && (a as unknown[]).length === (b as unknown[]).length) {
    return (a as unknown[]).flatMap((v, i) => diffParams(v, (b as unknown[])[i], [...keys, i]));
  }
  return JSON.stringify(a) === JSON.stringify(b) ? [] : [{ path: formatPath(keys), from: a, to: b }];
}

export function compareFailures(before: Failure[], after: Failure[]): { raised: Failure[]; cleared: Failure[] } {
  let key = (f: Failure) => `${f.stage}\n${f.message}`;
  let had = new Set(before.map(key));
  let has = new Set(after.map(key));
  return { raised: after.filter(f => !had.has(key(f))), cleared: before.filter(f => !has.has(key(f))) };
}
