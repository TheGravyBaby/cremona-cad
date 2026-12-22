// @vitest-environment node
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CliError, loadDesign } from './design';
import { readMeshOptions } from './mesh';
import { calcPoints, Mode, ModesOptions, writeModes } from './modes';
import { buildField, buildShapesSvg, calcBandStarts } from './shapes';
import { MOTION_SCALE } from '../src/app/theme/palettes';
import { solvedCrossArching } from '../src/app/recipes/violin-family/panels/cross-arching-panel/cross-arching-panel';

const SPACING = 5;
const design = loadDesign('blank');
const p = design.params;
const options = (part: 'top' | 'back', flags: Record<string, string | boolean> = {}): ModesOptions => ({ ...readMeshOptions(p, part, flags), part });
const points = calcPoints(p, 'top').map(q => [q.x, q.y]);

describe('the field of a shape', () => {
  it('carries a tilting plate on in a straight line, over the f-holes and out to every point of the edge', () => {
    const tilt = (x: number, y: number) => 0.02 * x - 0.007 * (y - 170);
    const field = buildField(points, points.map(([x, y]) => tilt(x, y)), SPACING);
    const scale = field(50, 60) / tilt(50, 60);
    for (const q of [...solvedCrossArching(p)!.top!.outline, ...points.map(([x, y]) => ({ x: x + 2, y: y - 1 }))]) {
      expect(field(q.x, q.y), `${q.x}, ${q.y}`).toBeCloseTo(scale * tilt(q.x, q.y), 6);
    }
  });

  it('reads a plate that doesn\'t move as still', () => {
    expect(buildField(points, points.map(() => 0), SPACING)(3, 170)).toBe(0);
  });
});

it('starts the bands alike on both sides, with nothing moving in the middle one', () => {
  const starts = calcBandStarts(MOTION_SCALE.length);
  expect(starts).toHaveLength(MOTION_SCALE.length - 1);
  starts.forEach((s, k) => expect(s).toBeCloseTo(-starts[starts.length - 1 - k], 9));
  const still = (MOTION_SCALE.length - 1) / 2;
  expect(starts[still - 1]).toBeLessThan(0);
  expect(starts[still]).toBeGreaterThan(0);
  expect(starts.at(-1)).toBeLessThan(1);
});

describe('the picture', () => {
  const modes: Mode[] = Array.from({ length: 8 }, (_, k) => ({ hz: 100 * (k + 1), shape: points.map(([x, y]) => Math.sin((k + 1) * y / 100) + x / 100) }));

  it('stands every mode whole on the page, clear of the others', () => {
    const svg = buildShapesSvg(design, options('top'), points, modes, SPACING);
    const [, width, height] = svg.match(/viewBox="0 0 (\d+) (\d+)"/)!.map(Number);
    const outline = solvedCrossArching(p)!.top!.outline;
    const xs = outline.map(q => q.x), ys = outline.map(q => q.y);
    const at = [...svg.matchAll(/translate\((\S+) (\S+)\)/g)].map(m => [Number(m[1]), Number(m[2])]);
    const boxes = at.map(([x, y]) => ({ left: x + Math.min(...xs), right: x + Math.max(...xs), top: y - Math.max(...ys), bottom: y - Math.min(...ys) }));
    expect(boxes).toHaveLength(modes.length);
    boxes.forEach((a, i) => {
      expect(Math.min(a.left, a.top), `mode ${i + 1}`).toBeGreaterThan(0);
      expect(a.right, `mode ${i + 1}`).toBeLessThan(width);
      expect(a.bottom, `mode ${i + 1}`).toBeLessThan(height);
      for (const b of boxes.slice(i + 1)) expect(a.right < b.left || b.right < a.left || a.bottom < b.top || b.bottom < a.top, `mode ${i + 1}`).toBe(true);
    });
  });

  it('reads as SVG whatever the design is called', () => {
    const svg = buildShapesSvg({ ...design, fileName: 'Tom & <Jerry>' }, options('back'), points, modes.slice(0, 1), SPACING);
    expect(svg).not.toMatch(/&(?!amp;|lt;)|<Jerry/);
  });
});

it('is never drawn over one already there, and says so before anything is solved', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cremona-cli-'));
  writeFileSync(join(dir, 'top.modes.svg'), 'mine');
  let refused: unknown;
  try {
    writeModes(design, options('top'), { dir, force: false }, {});
  } catch (e) {
    refused = (e as CliError).code;
  }
  expect(refused).toBe('outputExists');
  expect(readdirSync(dir)).toEqual(['top.modes.svg']);
});
