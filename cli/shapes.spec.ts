// @vitest-environment node
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CliError, loadDesign } from './design';
import { readMeshOptions } from './mesh';
import { calcPoints, Mode, surveyInstrument, writeModes } from './modes';
import { buildField, buildInstrumentSvg, buildShapesSvg, calcBandStarts } from './shapes';
import { MOTION_SCALE } from '../src/app/theme/palettes';
import { solvedFemInstrument, solvedFemNeck } from '../src/app/recipes/violin-family/panels/export-3d-panel/export-3d-panel';
import { solvedCrossArching } from '../src/app/recipes/violin-family/panels/cross-arching-panel/cross-arching-panel';

const SPACING = 5;
const design = loadDesign('blank');
const p = design.params;
const options = (part: 'top' | 'back', flags: Record<string, string | boolean> = {}) => readMeshOptions(p, part, flags);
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

describe('the picture of the whole instrument', () => {
  const survey = surveyInstrument(p, solvedFemInstrument(p, 8, false, false)!, solvedFemNeck(p, 8)!);
  const moving = (move: (q: number[]) => [number, number, number]): Mode => ({ hz: 100, shape: survey.points.map(move) });
  const draw = (...modes: Mode[]) => buildInstrumentSvg(design, survey.points, survey.parts!, modes, SPACING);
  const loop = (svg: string, id: string): number[][] => {
    const numbers = svg.match(new RegExp(`<path d="([^"]*)" id="${id}"`))![1].match(/-?[\d.]+/g)!.map(Number);
    return numbers.flatMap((v, i) => (i % 2 ? [] : [[v, numbers[i + 1]]]));
  };
  // how far each point of an outline is drawn from where it rests
  const shifts = (svg: string, piece: string) => {
    const rest = loop(svg, `${piece}-rest`), bent = loop(svg, `${piece}-1`);
    expect(bent).toHaveLength(rest.length);
    return bent.map(([x, y], i) => [x - rest[i][0], y - rest[i][1]]);
  };

  it('slides every outline alike when the whole of it slides, and colours none of it', () => {
    const svg = draw(moving(() => [0.3, 0, 0]));
    const [far] = shifts(svg, 'top')[0];
    expect(far).toBeGreaterThan(1);
    for (const piece of ['top', 'back', 'neck']) {
      for (const [x, y] of shifts(svg, piece)) {
        expect(Math.abs(x - far), piece).toBeLessThan(0.25);
        expect(Math.abs(y), piece).toBeLessThan(0.15);
      }
    }
    expect(svg).not.toContain(`fill="${MOTION_SCALE.at(-1)}"`);
  });

  it('leaves the outlines of the front and back where they rest when it moves only in and out', () => {
    const svg = draw(moving(([, y]) => [0, 0, Math.sin(y / 100)]));
    for (const piece of ['top', 'back', 'neck']) expect(Math.max(...shifts(svg, piece).flat().map(Math.abs)), piece).toBeLessThan(0.15);
    expect(svg).toContain(`fill="${MOTION_SCALE.at(-1)}"`);
  });

  it('draws one that doesn\'t move, with a number at every point and every id its own', () => {
    const svg = draw(moving(() => [0, 0, 0]), moving(() => [0, 0, 0]));
    expect(svg).not.toMatch(/NaN|Infinity|undefined/);
    const ids = [...svg.matchAll(/ id="([^"]+)"/g)].map(m => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
    for (const [, used] of svg.matchAll(/#([\w-]+)[")]/g)) if (!/^[0-9a-f]{6}$/i.test(used)) expect(ids).toContain(used);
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
