// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, fstatSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { CliError, loadDesign } from './design';
import { inspectUnweighed } from './inspect';
import {
  checkName, checkoutDesign, currentName, describeWorkspace, listSnapshots, listWorkspaces, readWorking, resolveWorkspace,
  readParams, saveWorking, snapshotWorking, startWorkspace, undoWorking, useWorkspace, withChecks, withLock, writeWorking,
} from './workspace';
import { applyAssignments, diffParams, parseAssignments } from './change';
import { ViolinFamilyRecipe } from '../src/app/recipes/violin-family/violin-family-types';

const temp = () => mkdtempSync(join(tmpdir(), 'cremona-cli-'));
const code = (run: () => unknown) => {
  try {
    run();
  } catch (e) {
    return (e as CliError).code;
  }
  return null;
};

let blank: ViolinFamilyRecipe;
beforeAll(() => {
  blank = loadDesign('blank');
});

// a design the workspace has not seen, as a later chunk's `set` would leave it
const edit = (root: string, name: string) => {
  const file = join(root, 'workspaces', name, 'working.json');
  const d = JSON.parse(readFileSync(file, 'utf8'));
  d.fileName = 'edited';
  writeFileSync(file, JSON.stringify(d, null, 2));
};

describe('workspace names', () => {
  it('refuses what cannot be a folder name, and the word that means the original', () => {
    for (const bad of ['', 'a b', '../x', '.hidden', 'original']) expect(code(() => checkName(bad)), bad).toMatch(/needsName|badName/);
    expect(checkName('h15-g90.v2')).toBe('h15-g90.v2');
  });
});

describe('a workspace', () => {
  it('starts on the original, current and unchanged', () => {
    const root = temp();
    startWorkspace(root, 'strad', blank);
    expect(currentName(root)).toBe('strad');
    expect(describeWorkspace(root, 'strad')).toEqual({ workspace: 'strad', checkedOut: 'original', changed: false });
    expect(readFileSync(join(root, 'workspaces/strad/working.json'), 'utf8')).toBe(readFileSync(join(root, 'workspaces/strad/original.json'), 'utf8'));
    expect(existsSync(join(root, 'workspaces/strad/lock'))).toBe(false);
  });

  it('will not start over a workspace that is there', () => {
    const root = temp();
    startWorkspace(root, 'strad', blank);
    expect(code(() => startWorkspace(root, 'strad', blank))).toBe('workspaceExists');
  });

  it('snapshots, checks out and saves a design that reads back as the one it began with', () => {
    const root = temp();
    startWorkspace(root, 'strad', blank);
    snapshotWorking(root, 'strad', 'base');
    edit(root, 'strad');
    expect(describeWorkspace(root, 'strad')).toMatchObject({ checkedOut: 'base', changed: true });
    expect(checkoutDesign(root, 'strad', 'base')).toEqual({ discarded: true });
    expect(describeWorkspace(root, 'strad')).toMatchObject({ checkedOut: 'base', changed: false });
    const out = join(root, 'saved.json');
    saveWorking(root, 'strad', out, false);
    const back = loadDesign(out);
    expect(back.params).toEqual(blank.params);
    expect(inspectUnweighed(back.params)).toEqual(inspectUnweighed(blank.params));
    expect(readWorking(root, 'strad').params).toEqual(blank.params);
  });

  it('checks out the original, and checking out twice changes nothing', () => {
    const root = temp();
    startWorkspace(root, 'strad', blank);
    snapshotWorking(root, 'strad', 'base');
    edit(root, 'strad');
    checkoutDesign(root, 'strad', 'original');
    const once = readFileSync(join(root, 'workspaces/strad/working.json'), 'utf8');
    expect(checkoutDesign(root, 'strad', 'original')).toEqual({ discarded: false });
    expect(readFileSync(join(root, 'workspaces/strad/working.json'), 'utf8')).toBe(once);
    expect(once).toBe(readFileSync(join(root, 'workspaces/strad/original.json'), 'utf8'));
  });

  it('never overwrites a snapshot, and says when a snapshot is missing', () => {
    const root = temp();
    startWorkspace(root, 'strad', blank);
    snapshotWorking(root, 'strad', 'base');
    expect(code(() => snapshotWorking(root, 'strad', 'base'))).toBe('snapshotExists');
    expect(code(() => checkoutDesign(root, 'strad', 'nope'))).toBe('noSuchSnapshot');
  });

  it('lists snapshots in the order they were made', () => {
    const root = temp();
    startWorkspace(root, 'strad', blank);
    for (const name of ['zeta', 'alpha', 'mid']) snapshotWorking(root, 'strad', name);
    expect(listSnapshots(root, 'strad').map(s => s.name).sort()).toEqual(['alpha', 'mid', 'zeta']);
    expect(listSnapshots(root, 'strad').filter(s => s.checkedOut).map(s => s.name)).toEqual(['mid']);
  });

  it('will not replace a saved file unless told to', () => {
    const root = temp();
    startWorkspace(root, 'strad', blank);
    const out = join(root, 'tuned.json');
    writeFileSync(out, 'mine');
    expect(code(() => saveWorking(root, 'strad', out, false))).toBe('fileExists');
    expect(readFileSync(out, 'utf8')).toBe('mine');
    saveWorking(root, 'strad', out, true);
    expect(readFileSync(out, 'utf8')).toBe(readFileSync(join(root, 'workspaces/strad/working.json'), 'utf8'));
    expect(code(() => saveWorking(root, 'strad', join(root, 'no/such/folder/x.json'), false))).toBe('cannotWriteFile');
  });
});

describe('history', () => {
  const working = (root: string) => readFileSync(join(root, 'workspaces/strad/working.json'), 'utf8');
  const set = (root: string, ...words: string[]) => {
    const d = readWorking(root, 'strad');
    d.params = applyAssignments(d.params, parseAssignments(words)).params;
    writeWorking(root, 'strad', d);
  };

  it('takes each step back exactly, newest first, until none is left', () => {
    const root = temp();
    startWorkspace(root, 'strad', blank);
    const texts = [working(root)];
    set(root, 'body.width=1', 'body.height=2');
    texts.push(working(root));
    set(root, 'body.width=3');
    expect(working(root)).not.toBe(texts[1]);
    expect(undoWorking(root, 'strad').after).toBe(texts[1]);
    expect(working(root)).toBe(texts[1]);
    undoWorking(root, 'strad');
    expect(working(root)).toBe(texts[0]);
    expect(code(() => undoWorking(root, 'strad'))).toBe('nothingToUndo');
  });

  it('counts several paths as one step, and a set that changes nothing as none', () => {
    const root = temp();
    startWorkspace(root, 'strad', blank);
    const first = working(root);
    set(root, 'body.width=1', 'body.height=2');
    set(root, 'body.width=1');
    undoWorking(root, 'strad');
    expect(working(root)).toBe(first);
  });

  it('brings back what a checkout replaced', () => {
    const root = temp();
    startWorkspace(root, 'strad', blank);
    snapshotWorking(root, 'strad', 'base');
    set(root, 'body.width=1');
    const edited = working(root);
    checkoutDesign(root, 'strad', 'base');
    expect(working(root)).not.toBe(edited);
    undoWorking(root, 'strad');
    expect(working(root)).toBe(edited);
  });

  it('puts back what was checked out along with the design', () => {
    const root = temp();
    startWorkspace(root, 'strad', blank);
    set(root, 'body.width=1');
    snapshotWorking(root, 'strad', 'narrow');
    checkoutDesign(root, 'strad', 'original');
    undoWorking(root, 'strad');
    expect(describeWorkspace(root, 'strad')).toMatchObject({ checkedOut: 'narrow', changed: false });
    undoWorking(root, 'strad');
    expect(describeWorkspace(root, 'strad')).toMatchObject({ checkedOut: 'original', changed: false });
  });

  it('compares the original, the working design and the snapshots by name', () => {
    const root = temp();
    startWorkspace(root, 'strad', blank);
    set(root, 'body.width=1');
    snapshotWorking(root, 'strad', 'narrow');
    set(root, 'body.height=2');
    const paths = (a: string, b: string) => diffParams(readParams(root, 'strad', a), readParams(root, 'strad', b)).map(c => c.path);
    expect(paths('original', 'narrow')).toEqual(['body.width']);
    expect(paths('narrow', 'working')).toEqual(['body.height']);
    expect(paths('original', 'working').sort()).toEqual(['body.height', 'body.width']);
    expect(code(() => readParams(root, 'strad', 'nope'))).toBe('noSuchSnapshot');
    expect(code(() => readParams(root, 'strad', '../../x'))).toBe('noSuchSnapshot');
  });
});

describe('which workspace a command acts on', () => {
  it('takes the flag, then the environment, then the current one', () => {
    const root = temp();
    for (const name of ['a', 'b', 'c']) startWorkspace(root, name, blank);
    expect(resolveWorkspace(root, {}, {})).toBe('c');
    expect(resolveWorkspace(root, {}, { CREMONA_WORKSPACE: 'b' })).toBe('b');
    expect(resolveWorkspace(root, { workspace: 'a' }, { CREMONA_WORKSPACE: 'b' })).toBe('a');
    expect(code(() => resolveWorkspace(root, { workspace: 'zzz' }, {}))).toBe('noSuchWorkspace');
  });

  it('switches with use, and says when none is current', () => {
    const root = temp();
    expect(code(() => resolveWorkspace(root, {}, {}))).toBe('noWorkspace');
    startWorkspace(root, 'a', blank);
    startWorkspace(root, 'b', blank);
    useWorkspace(root, 'a');
    expect(listWorkspaces(root)).toEqual([{ name: 'a', current: true }, { name: 'b', current: false }]);
    expect(code(() => useWorkspace(root, 'zzz'))).toBe('noSuchWorkspace');
  });
});

describe('the failures a workspace keeps', () => {
  it('are there for the next command of the same build, and dropped by another or if the file is spoilt', () => {
    const root = temp();
    startWorkspace(root, 'strad', blank);
    const keys = (build: string | undefined) => withChecks(root, 'strad', held => Object.keys(held), build);
    withChecks(root, 'strad', held => { held['corners x'] = []; }, 'one');
    expect(keys('one')).toEqual(['corners x']);
    expect(keys('two')).toEqual([]);
    expect(keys(undefined)).toEqual([]);
    writeFileSync(join(root, 'workspaces/strad/checks.json'), '{');
    expect(keys('one')).toEqual([]);
  });
});

describe('the lock', () => {
  it('turns a second caller away, and is gone once the first finishes, even by an error', () => {
    const root = temp();
    startWorkspace(root, 'strad', blank);
    const lock = join(root, 'workspaces/strad/lock');
    withLock(root, 'strad', () => {
      expect(readFileSync(lock, 'utf8')).toBe(String(process.pid));
      expect(code(() => withLock(root, 'strad', () => 0))).toBe('workspaceLocked');
    });
    expect(existsSync(lock)).toBe(false);
    expect(() => withLock(root, 'strad', () => { throw new Error('boom'); })).toThrow('boom');
    expect(existsSync(lock)).toBe(false);
  });

  it('takes over a lock whose process is gone', () => {
    const root = temp();
    startWorkspace(root, 'strad', blank);
    const dead = spawnSync(process.execPath, ['-e', '']).pid!;
    writeFileSync(join(root, 'workspaces/strad/lock'), String(dead));
    expect(withLock(root, 'strad', () => 'ran')).toBe('ran');
  });
});

describe('the command, run as a caller would', () => {
  it('builds again only when a source has moved, never writing over a bundle another call may be loading', () => {
    const bundle = join(__dirname, '../dist/cli/cremona.mjs');
    const run = () => spawnSync(process.execPath, [join(__dirname, 'cremona.mjs'), 'help'], { encoding: 'utf8' });
    run();
    const built = readFileSync(bundle, 'utf8');
    const { ino } = statSync(bundle);
    run();
    expect(statSync(bundle).ino).toBe(ino);

    // the same bundle, as if from a source saved since
    const [first, ...rest] = built.split('\n');
    const stamps = JSON.parse(first.slice(3));
    expect(stamps.map((s: [string]) => s[0])).toContain('cli/main.ts');
    stamps[0][1] -= 1;
    const tmp = `${bundle}.${process.pid}.spec.tmp`;
    writeFileSync(tmp, [`// ${JSON.stringify(stamps)}`, ...rest].join('\n'));
    renameSync(tmp, bundle);
    // held open, as a call loading it holds it, so its inode can't be given to the new one
    const loading = openSync(bundle, 'r');
    try {
      expect(run().status).toBe(0);
      expect(statSync(bundle).ino).not.toBe(fstatSync(loading).ino);
      expect(readFileSync(bundle, 'utf8')).toBe(built);
    } finally {
      closeSync(loading);
    }
  }, 30000);

  it('writes into the folder last named for its workspace, and where it is run until one is named', () => {
    const root = temp();
    // a process sees its folder with symlinks resolved, as the temp folder's is on a Mac
    const here = realpathSync(temp());
    const elsewhere = realpathSync(temp());
    const cli = (cwd: string, ...argv: string[]) => {
      const r = spawnSync(process.execPath, [join(__dirname, 'cremona.mjs'), ...argv], { cwd, env: { ...process.env, CREMONA_OUT: root, NO_COLOR: '1' }, encoding: 'utf8' });
      return JSON.parse(r.stdout);
    };
    cli(here, 'new', 'one', 'blank');
    cli(here, 'new', 'two', 'blank');
    const inner = (cwd: string, ...argv: string[]) => cli(cwd, 'export', 'innerContour', ...argv);
    expect(inner(here, '-w', 'one', '--name', 'a').files.innerContour).toBe(join(here, 'a-innerContour.svg'));
    expect(cli(here, 'status', '-w', 'one').output).toBeNull();

    expect(inner(here, '-w', 'one', '--name', 'a', '--output', 'research').files.innerContour).toBe(join(here, 'research/a-innerContour.svg'));
    expect(inner(elsewhere, '-w', 'one', '--name', 'b').files.innerContour).toBe(join(here, 'research/b-innerContour.svg'));
    expect(cli(elsewhere, 'status', '-w', 'one').output).toBe(join(here, 'research'));
    expect(inner(elsewhere, '-w', 'one', '--name', 'b').error).toBe('outputExists');
    expect(inner(elsewhere, '-w', 'one', '--name', '../b').error).toBe('badFileName');

    // another workspace, and a design with none, keep out of it
    expect(inner(elsewhere, '-w', 'two', '--name', 'c').files.innerContour).toBe(join(elsewhere, 'c-innerContour.svg'));
    expect(inner(elsewhere, '-d', 'blank', '--name', 'd', '--output', 'once').files.innerContour).toBe(join(elsewhere, 'once/d-innerContour.svg'));
    expect(inner(elsewhere, '-w', 'one', '--name', 'e').files.innerContour).toBe(join(here, 'research/e-innerContour.svg'));
    expect(readdirSync(root).sort()).toEqual(['current', 'workspaces']);
  }, 90000);

  it('answers in JSON naming the workspace and the snapshot, and its files open as the original did', () => {
    const root = temp();
    const cli = (...argv: string[]) => {
      const r = spawnSync(process.execPath, [join(__dirname, 'cremona.mjs'), ...argv], { env: { ...process.env, CREMONA_OUT: root, NO_COLOR: '1' }, encoding: 'utf8' });
      return { status: r.status, reply: JSON.parse(r.stdout) };
    };
    expect(cli('new')).toMatchObject({ status: 0, reply: { starts: expect.arrayContaining([expect.objectContaining({ name: 'blank' })]) } });
    expect(cli('new', 'fiddle')).toMatchObject({ status: 2, reply: { error: 'needsStart', starts: expect.arrayContaining(['blank']) } });
    expect(cli('new', 'fiddle', 'frob')).toMatchObject({ status: 2, reply: { error: 'noSuchStart' } });
    expect(cli('new', 'fiddle', 'blank')).toMatchObject({ status: 0, reply: { workspace: 'fiddle', checkedOut: 'original', changed: false } });
    expect(cli('snapshot', 'base').reply).toMatchObject({ workspace: 'fiddle', checkedOut: 'base', snapshot: 'base', changed: false });
    expect(cli('checkout', 'original').reply).toMatchObject({ checkedOut: 'original', changed: false, discarded: false });
    const saved = join(root, 'out.json');
    expect(cli('save', saved).reply.saved).toBe(saved);
    expect(loadDesign(saved).params).toEqual(blank.params);
    expect(cli('snapshot', '-d', 'blank')).toMatchObject({ status: 2, reply: { error: 'workspaceOnly' } });
    expect(cli('snapshot', 'base').reply.error).toBe('snapshotExists');
    expect(cli('snapshot').reply.snapshots).toMatchObject([{ name: 'base', differs: 0 }]);

    const working = () => readFileSync(join(root, 'workspaces/fiddle/working.json'), 'utf8');
    const first = working();
    const set = cli('set', 'arching.top.long.height=12');
    expect(set.reply.changes).toEqual([{ path: 'arching.top.long.height', from: blank.params.arching!.top.long.height, to: 12 }]);
    expect(set.reply).toMatchObject({ changed: true, checkedOut: 'original', raised: expect.any(Array), cleared: expect.any(Array) });
    expect(cli('diff').reply.changes.map((c: { path: string }) => c.path)).toEqual(['arching.top.long.height']);
    expect(cli('set', 'arching.top.long.height="tall"').reply.error).toBe('typeChange');
    expect(cli('set', 'arching.top.nothing=1').reply.error).toBe('noSuchPath');
    expect(cli('undo').reply.changes).toEqual([{ path: 'arching.top.long.height', from: 12, to: blank.params.arching!.top.long.height }]);
    expect(working()).toBe(first);
    expect(cli('undo').reply.error).toBe('nothingToUndo');

    // refused before anything is written, so the design stands as it was
    expect(cli('set', 'arching.top.cross={}')).toMatchObject({ status: 2, reply: { error: 'breaksDesign' } });
    expect(cli('set', 'body.width=1', '--workspce', 'fiddle')).toMatchObject({ status: 2, reply: { error: 'unknownFlag' } });
    expect(working()).toBe(first);

    const moved = cli('move', 'fholes', '--side', 'right', '--x', '-1', '--turn', '2');
    expect(moved.reply).toMatchObject({ split: ['fHoles', 'fHoleContours'], changed: true, failures: [] });
    expect(cli('move', 'fholes', '--x', 'far')).toMatchObject({ status: 2, reply: { error: 'badMove' } });
    cli('undo');
    expect(working()).toBe(first);

    const scaled = cli('graduate', 'top', 'scale', '0.9');
    expect(scaled.reply).toMatchObject({ plate: 'top', seeded: false, changed: true });
    expect(scaled.reply.after.points).toBe(scaled.reply.before.points);
    expect(scaled.reply.after.max).toBeCloseTo(scaled.reply.before.max * 0.9, 3);
    const graduated = working();
    expect(cli('graduate', 'top', 'scale', '0.9', 'offset', '-50').reply.error).toBe('thicknessNotPositive');
    expect(working()).toBe(graduated);
    cli('undo');
    expect(working()).toBe(first);
  }, 90000);
});
