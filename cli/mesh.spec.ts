// @vitest-environment node
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { CliError, loadDesign } from './design';
import { hashParams, readMeshOptions, writeMesh } from './mesh';
import { ViolinFamilyRecipe } from '../src/app/recipes/violin-family/violin-family-types';
import { buildFemDeck, calcSeedStep, solvedFem } from '../src/app/recipes/violin-family/panels/export-3d-panel/export-3d-panel';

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
let dir: string;
let made: ReturnType<typeof writeMesh>;
beforeAll(() => {
  blank = loadDesign('blank');
  dir = temp();
  made = writeMesh(blank.params, blank.fileName, readMeshOptions(blank.params, 'top', {}), { dir, force: false }, { workspace: 'w' });
}, 60000);

describe('the mesh options', () => {
  it('takes the panel\'s defaults, and the bar only where a part carries one', () => {
    const p = blank.params;
    expect(readMeshOptions(p, 'top', {})).toEqual({ part: 'top', step: calcSeedStep(p), modes: 12, bar: !!p.bassBar, post: false });
    expect(readMeshOptions(p, 'top', { bar: false }).bar).toBe(false);
    expect(readMeshOptions(p, 'back', {}).bar).toBe(false);
    expect(readMeshOptions(p, 'instrument', { post: false })).toMatchObject({ bar: !!p.bassBar, post: false });
    expect(readMeshOptions(p, 'top', { step: '4.5', modes: '20' })).toMatchObject({ step: 4.5, modes: 20 });
  });

  it('refuses a part it does not know and a value that is not a size above zero', () => {
    const p = blank.params;
    expect(code(() => readMeshOptions(p, 'ribs', {}))).toBe('noSuchPart');
    expect(code(() => readMeshOptions(p, undefined, {}))).toBe('needsPart');
    for (const step of ['0', '-1', 'fine']) expect(code(() => readMeshOptions(p, 'top', { step })), String(step)).toBe('badOption');
    expect(code(() => readMeshOptions(p, 'top', { modes: '1.5' }))).toBe('badOption');
  });
});

describe('a mesh', () => {
  it('writes the deck the panel builds, byte for byte', () => {
    const p = blank.params;
    const o = readMeshOptions(p, 'top', {});
    const panel = buildFemDeck(p, solvedFem(p, { plate: 'top', step: o.step, bar: o.bar })!, o.modes, blank.fileName.trim() || 'violin-family');
    expect(readFileSync(made.files!.deck, 'utf8')).toBe(panel);
  });

  it('lists every deck node in deck order, each with its plan where the plate was read', () => {
    const deck = readFileSync(made.files!.deck, 'utf8').split('\n');
    const start = deck.indexOf('*NODE, NSET=NALL') + 1;
    const lines = deck.slice(start, deck.findIndex((l, i) => i >= start && l.startsWith('*')));
    const sidecar = JSON.parse(readFileSync(made.files!.sidecar, 'utf8'));
    expect(sidecar.nodes.surface.length).toBe(lines.length);
    expect(sidecar.nodes.plan.length).toBe(lines.length);
    lines.forEach((line, i) => {
      const [n, ...xyz] = line.split(',').map(Number);
      expect(n).toBe(i + 1);
      xyz.forEach((v, k) => expect(v).toBeCloseTo(sidecar.nodes.surface[i][k], 3));
    });
    const planned = sidecar.nodes.plan.filter((q: unknown) => q !== null);
    expect(planned.length).toBe(solvedFem(blank.params, { plate: 'top', step: sidecar.options.step, bar: sidecar.options.bar })!.plan.length);
  });

  it('runs the joint along the centreline, from end to end of the outline', () => {
    const sidecar = JSON.parse(readFileSync(made.files!.sidecar, 'utf8'));
    const ys = sidecar.outline.map((q: number[]) => q[1]);
    const [[x0, y0], [x1, y1]] = sidecar.joint;
    expect([x0, x1]).toEqual([0, 0]);
    expect(y0).toBeLessThan(y1);
    expect(y0).toBeCloseTo(Math.min(...ys), 0);
    expect(y1).toBeCloseTo(Math.max(...ys), 0);
  });

  it('records what it was told, and a hash that follows the params', () => {
    const sidecar = JSON.parse(readFileSync(made.files!.sidecar, 'utf8'));
    expect(sidecar).toMatchObject({ workspace: 'w', paramsHash: hashParams(blank.params) });
    const changed = structuredClone(blank.params);
    changed.body.width += 1;
    expect(hashParams(changed)).not.toBe(hashParams(blank.params));
    expect(hashParams(structuredClone(blank.params))).toBe(hashParams(blank.params));
  });

  it('refuses to replace either of its files before it meshes', () => {
    const p = blank.params;
    const out = { dir: temp(), name: 'x-13', force: false };
    writeFileSync(join(out.dir, 'x-13.json'), 'mine');
    // a step this fine fails the mesh, so the refusal has to come first
    expect(code(() => writeMesh(p, '', readMeshOptions(p, 'top', { step: '0.1' }), out, {}))).toBe('outputExists');
    expect(readdirSync(out.dir)).toEqual(['x-13.json']);
  });

  it('writes nothing when the mesh fails, and refuses a design with no graduation', () => {
    const out = join(temp(), 'fine');
    const p = blank.params;
    const fine = writeMesh(p, blank.fileName, readMeshOptions(p, 'back', { step: '0.1' }), { dir: out, force: false }, {});
    expect(fine.failures.length).toBeGreaterThan(0);
    expect(fine.files).toBeNull();
    expect(existsSync(out)).toBe(false);
    const bare = structuredClone(p);
    delete bare.graduation;
    expect(code(() => writeMesh(bare, '', readMeshOptions(bare, 'top', {}), { dir: out, force: false }, {}))).toBe('needsGraduation');
  });
});
