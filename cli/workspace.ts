// A workspace as files: the working design, the original it began as, named snapshots, which of them
// is checked out, a log and a lock. Every design in it is an ordinary saved file the app opens. Each
// call here reads and writes the directory and keeps nothing in memory; the caller holds the lock.

import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CliError, findRepoRoot, loadDesign } from './design';
import { HeldChecks } from './inspect';
import { ViolinFamilyRecipe } from '../src/app/recipes/violin-family/violin-family-types';

// what `head` holds while the original is checked out, and the two words a snapshot can't take
export const ORIGINAL = 'original';
export const WORKING = 'working';

export const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export interface WorkspaceState {
  workspace: string;
  checkedOut: string;
  changed: boolean;
}

export function outRoot(flags: Record<string, string | boolean>, env = process.env): string {
  let out = flags['root'];
  if (typeof out === 'string') return resolve(out);
  return env['CREMONA_OUT'] ? resolve(env['CREMONA_OUT']) : join(findRepoRoot(), 'cli-output');
}

export function checkName(name: string | undefined): string {
  if (!name) throw new CliError('needsName');
  if (!NAME.test(name) || name === ORIGINAL || name === WORKING) throw new CliError('badName', { name });
  return name;
}

const dirOf = (root: string, name: string) => join(root, 'workspaces', name);
// a name is checked before it joins a path, so it can't climb out of the folder
function snapshotFile(root: string, name: string, snapshot: string): string {
  if (!NAME.test(snapshot)) throw new CliError('noSuchSnapshot', { workspace: name, snapshot });
  return join(dirOf(root, name), 'snapshots', `${snapshot}.json`);
}
const workingFile = (root: string, name: string) => join(dirOf(root, name), 'working.json');
const originalFile = (root: string, name: string) => join(dirOf(root, name), 'original.json');
const outputFile = (root: string, name: string) => join(dirOf(root, name), 'output');
const headFile = (root: string, name: string) => join(dirOf(root, name), 'head');
const readHead = (root: string, name: string) => readFileSync(headFile(root, name), 'utf8').trim();

// a file lands whole or not at all, so a crash never leaves half a design
function writeAtomic(path: string, text: string): void {
  let tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

export const serialize = (d: ViolinFamilyRecipe) => JSON.stringify(d, null, 2);

// two designs are the same when they parse to the same JSON, whatever their whitespace
const canonical = (text: string) => JSON.stringify(JSON.parse(text));

export function workspaceExists(root: string, name: string): boolean {
  return NAME.test(name) && existsSync(headFile(root, name));
}

export function requireWorkspace(root: string, name: string): string {
  if (!workspaceExists(root, name)) throw new CliError('noSuchWorkspace', { workspace: name });
  return name;
}

// -w, then CREMONA_WORKSPACE, then the current one
export function resolveWorkspace(root: string, flags: Record<string, string | boolean>, env = process.env): string {
  let named = typeof flags['workspace'] === 'string' ? flags['workspace'] : env['CREMONA_WORKSPACE'];
  if (named) return requireWorkspace(root, named);
  let current = currentName(root);
  if (!current) throw new CliError('noWorkspace');
  return requireWorkspace(root, current);
}

export function currentName(root: string): string | null {
  try {
    return readFileSync(join(root, 'current'), 'utf8').trim() || null;
  } catch {
    return null;
  }
}

function setCurrent(root: string, name: string): void {
  writeAtomic(join(root, 'current'), name);
}

export function listWorkspaces(root: string): { name: string; current: boolean }[] {
  let current = currentName(root);
  let names: string[] = [];
  try {
    names = readdirSync(join(root, 'workspaces')).filter(n => workspaceExists(root, n));
  } catch {}
  return names.sort().map(name => ({ name, current: name === current }));
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

// one process at a time in a workspace; a lock whose process is gone is taken over
export function withLock<T>(root: string, name: string, run: () => T): T {
  let lock = join(dirOf(root, name), 'lock');
  for (let attempt = 0; ; attempt++) {
    try {
      writeFileSync(lock, String(process.pid), { flag: 'wx' });
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      let held = readFileSync(lock, 'utf8');
      let pid = Number(held);
      if (!Number.isInteger(pid) || pid <= 0 || alive(pid) || attempt > 2) throw new CliError('workspaceLocked', { workspace: name, pid: pid > 0 ? pid : null });
      // another caller may have cleared it first; only remove the stale one we read
      if (readFileSync(lock, 'utf8') === held) rmSync(lock, { force: true });
    }
  }
  try {
    return run();
  } finally {
    rmSync(lock, { force: true });
  }
}

export function startWorkspace(root: string, name: string, design: ViolinFamilyRecipe, entry: Record<string, unknown>): void {
  mkdirSync(join(root, 'workspaces'), { recursive: true });
  try {
    mkdirSync(dirOf(root, name));
  } catch {
    throw new CliError('workspaceExists', { workspace: name });
  }
  withLock(root, name, () => {
    mkdirSync(join(dirOf(root, name), 'snapshots'));
    mkdirSync(join(dirOf(root, name), 'history'));
    let text = serialize(design);
    writeAtomic(originalFile(root, name), text);
    writeAtomic(workingFile(root, name), text);
    logCommand(root, name, entry);
    // head is written last: a workspace exists once it has one
    writeAtomic(headFile(root, name), ORIGINAL);
    setCurrent(root, name);
  });
}

// the folder the caller last named for this workspace's files, in full, or null before they name one
export function readOutputDir(root: string, name: string): string | null {
  return existsSync(outputFile(root, name)) ? readFileSync(outputFile(root, name), 'utf8') : null;
}

export function rememberOutputDir(root: string, name: string, dir: string): void {
  writeAtomic(outputFile(root, name), dir);
}

export function useWorkspace(root: string, name: string): void {
  requireWorkspace(root, name);
  withLock(root, name, () => setCurrent(root, name));
}

export function describeWorkspace(root: string, name: string): WorkspaceState {
  let checkedOut = readHead(root, name);
  let base = checkedOut === ORIGINAL ? originalFile(root, name) : snapshotFile(root, name, checkedOut);
  let changed = canonical(readFileSync(workingFile(root, name), 'utf8')) !== canonical(readFileSync(base, 'utf8'));
  return { workspace: name, checkedOut, changed };
}

export function readWorking(root: string, name: string): ViolinFamilyRecipe {
  return loadDesign(workingFile(root, name));
}

export function snapshotWorking(root: string, name: string, snapshot: string): void {
  let file = snapshotFile(root, name, snapshot);
  if (existsSync(file)) throw new CliError('snapshotExists', { workspace: name, snapshot });
  copyFileSync(workingFile(root, name), file);
  writeAtomic(headFile(root, name), snapshot);
}

// replaces the working design, which one `undo` brings back; says whether that discarded changes
// made since the last checkout
export function checkoutDesign(root: string, name: string, target: string): { discarded: boolean } {
  let from = target === ORIGINAL ? originalFile(root, name) : snapshotFile(root, name, target);
  if (!existsSync(from)) throw new CliError('noSuchSnapshot', { workspace: name, snapshot: target });
  let { changed } = describeWorkspace(root, name);
  replaceWorking(root, name, readFileSync(from, 'utf8'));
  writeAtomic(headFile(root, name), target);
  return { discarded: changed };
}

const historyDir = (root: string, name: string) => join(dirOf(root, name), 'history');
const stepsOf = (root: string, name: string) => readdirSync(historyDir(root, name)).filter(f => f.endsWith('.json')).sort();

// the one way the working design changes: what it was goes to history first, one step for `undo`,
// with what was checked out beside it. The design is written last: a step exists once it has one
function replaceWorking(root: string, name: string, text: string): void {
  let before = readFileSync(workingFile(root, name), 'utf8');
  if (before === text) return;
  let last = stepsOf(root, name).at(-1);
  let next = String((last ? parseInt(last, 10) : 0) + 1).padStart(6, '0');
  writeAtomic(join(historyDir(root, name), `${next}.head`), readHead(root, name));
  writeAtomic(join(historyDir(root, name), `${next}.json`), before);
  writeAtomic(workingFile(root, name), text);
}

export function writeWorking(root: string, name: string, design: ViolinFamilyRecipe): void {
  replaceWorking(root, name, serialize(design));
}

// puts back the working design as it was before the last step, byte for byte, and what was checked
// out then; a step from before the head was kept leaves it alone
export function undoWorking(root: string, name: string): { before: string; after: string } {
  let last = stepsOf(root, name).at(-1);
  if (!last) throw new CliError('nothingToUndo', { workspace: name });
  let before = readFileSync(workingFile(root, name), 'utf8');
  let after = readFileSync(join(historyDir(root, name), last), 'utf8');
  let head = join(historyDir(root, name), last.replace(/\.json$/, '.head'));
  writeAtomic(workingFile(root, name), after);
  if (existsSync(head)) writeAtomic(headFile(root, name), readFileSync(head, 'utf8'));
  rmSync(join(historyDir(root, name), last));
  rmSync(head, { force: true });
  return { before, after };
}

// a design's params: the working design, the original or a snapshot
export function readParams(root: string, name: string, which: string): unknown {
  let file = which === WORKING ? workingFile(root, name) : which === ORIGINAL ? originalFile(root, name) : snapshotFile(root, name, which);
  if (!existsSync(file)) throw new CliError('noSuchSnapshot', { workspace: name, snapshot: which });
  return JSON.parse(readFileSync(file, 'utf8')).params;
}

export function readLog(root: string, name: string): Record<string, unknown>[] {
  return readFileSync(join(dirOf(root, name), 'log.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
}

// oldest first, as they were made
export function listSnapshots(root: string, name: string): { name: string; checkedOut: boolean }[] {
  let dir = join(dirOf(root, name), 'snapshots');
  let { checkedOut } = describeWorkspace(root, name);
  return readdirSync(dir)
    .filter(f => f.endsWith('.json'))
    .map(f => ({ name: f.slice(0, -5), made: statSync(join(dir, f)).mtimeMs }))
    .sort((a, b) => a.made - b.made || a.name.localeCompare(b.name))
    .map(s => ({ name: s.name, checkedOut: s.name === checkedOut }));
}

// the working design's own text, so what the app opens is what the workspace held
export function saveWorking(root: string, name: string, file: string, force: boolean): string {
  let path = resolve(file);
  if (existsSync(path) && !force) throw new CliError('fileExists', { file });
  try {
    writeAtomic(path, readFileSync(workingFile(root, name), 'utf8'));
  } catch {
    throw new CliError('cannotWriteFile', { file });
  }
  return path;
}

// the most answers a workspace keeps: a dozen or so designs' worth, so an undo finds its own
const MOST_CHECKS = 200;

// the build of the CLI running, as build.mjs names it; none under a spec
const BUILD = (globalThis as { CREMONA_BUILD?: string }).CREMONA_BUILD;

// runs with the failures this workspace has already found, and keeps those `run` adds. Another
// build may solve differently, so its answers are dropped; losing the file only costs time
export function withChecks<T>(root: string, name: string, run: (held: HeldChecks) => T, build = BUILD): T {
  let file = join(dirOf(root, name), 'checks.json');
  let held: HeldChecks = {};
  try {
    let kept = JSON.parse(readFileSync(file, 'utf8'));
    if (build && kept.build === build) held = kept.held;
  } catch {}
  let had = Object.keys(held).length;
  let result = run(held);
  let entries = Object.entries(held);
  if (build && entries.length > had) writeAtomic(file, JSON.stringify({ build, held: Object.fromEntries(entries.slice(-MOST_CHECKS)) }));
  return result;
}

export function logCommand(root: string, name: string, entry: Record<string, unknown>): void {
  appendFileSync(join(dirOf(root, name), 'log.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n');
}
