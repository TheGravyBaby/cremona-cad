// Changes to a design's params by path, and the comparison of two designs. Knows nothing of
// workspaces: it takes params and returns what moved. A set is checked whole before any of it lands.

import { CliError, formatPath, parsePath, valueAtPath } from './design';
import { ViolinFamilyParams } from '../src/app/recipes/violin-family/violin-family-types';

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
    return { path: word.slice(0, at), value };
  });
}

// applies each in order to a copy, refusing a path that isn't there and a change of kind; the
// params given are never touched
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
