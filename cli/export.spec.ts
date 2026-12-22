// @vitest-environment node
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { CliError, loadDesign } from './design';
import { readSheets, SHEETS, writeSheets } from './export';
import { pathsBounds } from '../src/app/helpers/math/pathMath';
import { ViolinFamilyParams } from '../src/app/recipes/violin-family/violin-family-types';
import { exportSheet } from '../src/app/recipes/violin-family/panels/export-panel/export-panel';

const temp = () => mkdtempSync(join(tmpdir(), 'cremona-cli-'));
const code = (run: () => unknown) => {
  try {
    run();
  } catch (e) {
    return (e as CliError).code;
  }
  return null;
};

let p: ViolinFamilyParams;
beforeAll(() => {
  p = loadDesign('blank').params;
});

describe('naming the sheets', () => {
  it('takes a sheet once however often it is named, alone or in a group', () => {
    const { named, grouped } = readSheets(['topPlate', 'contours', 'topPlate']);
    expect(named).toEqual(['topPlate']);
    expect([...named, ...grouped].sort()).toEqual([...SHEETS].sort());
  });

  it('refuses no sheet, and one it does not know', () => {
    expect(code(() => readSheets([]))).toBe('needsSheet');
    for (const word of ['ribs', 'constructor']) expect(code(() => readSheets([word])), word).toBe('noSuchSheet');
  });
});

describe('a sheet', () => {
  it('is drawn at one unit to the millimetre, its paths just as the panel draws them, whole on the page', () => {
    const { files } = writeSheets(p, 'fiddle', readSheets(['contours']), { dir: temp(), force: false });
    for (const type of SHEETS) {
      const svg = readFileSync(files[type]!, 'utf8');
      const [, width, height, boxWidth, boxHeight] = svg.match(/width="([\d.]+)mm" height="([\d.]+)mm" viewBox="0 0 ([\d.]+) ([\d.]+)"/)!;
      expect([boxWidth, boxHeight], type).toEqual([width, height]);
      const transforms = [...svg.replace(/<text.*?<\/text>/gs, '').matchAll(/transform="([^"]*)"/g)].map(m => m[1]);
      expect(transforms, type).toHaveLength(1);
      const [, dx, dy] = transforms[0].match(/^translate\((\S+) (\S+)\) scale\(1 -1\)$/)!.map(Number);
      const paths = exportSheet(p, type)!.paths.map(path => path.d);
      for (const d of paths) expect(svg, type).toContain(`d="${d}"`);
      const b = pathsBounds(paths);
      expect(Math.min(dx + b.minX, dy - b.maxY), type).toBeGreaterThan(0);
      expect(dx + b.maxX, type).toBeLessThan(Number(width));
      expect(dy - b.minY, type).toBeLessThan(Number(height));
    }
  });

  it('that cannot be drawn is refused by name with nothing written, and skipped in a group', () => {
    const bare = structuredClone(p);
    delete bare.plateContour;
    const out = join(temp(), 'out');
    expect(code(() => writeSheets(bare, 'fiddle', readSheets(['innerContour', 'topPlate']), { dir: out, force: false }))).toBe('sheetNotDrawn');
    expect(existsSync(out)).toBe(false);
    const { files, skipped } = writeSheets(bare, 'fiddle', readSheets(['contours']), { dir: out, force: false });
    expect(Object.keys(files)).toEqual(['innerContour']);
    expect([...skipped].sort()).toEqual(['backPlate', 'topPlate']);
  });

  it('replaces nothing unless forced, and writes none of a set when one is in the way', () => {
    const dir = temp();
    const mine = join(dir, 'x-13-innerContour.svg');
    writeFileSync(mine, 'mine');
    expect(code(() => writeSheets(p, 'fiddle', readSheets(['contours']), { dir, name: 'x-13', force: false }))).toBe('outputExists');
    expect(readdirSync(dir)).toHaveLength(1);
    expect(readFileSync(mine, 'utf8')).toBe('mine');
    writeSheets(p, 'fiddle', readSheets(['contours']), { dir, name: 'x-13', force: true });
    expect(readdirSync(dir).sort()).toEqual(SHEETS.map(sheet => `x-13-${sheet}.svg`).sort());
    expect(readFileSync(mine, 'utf8')).toContain('<svg');
  });

  it('stays in its folder whatever the design is called', () => {
    const out = temp();
    writeSheets(p, '../my/fiddle', readSheets(['topPlate']), { dir: out, force: false });
    expect(readdirSync(out)).toHaveLength(1);
  });
});
