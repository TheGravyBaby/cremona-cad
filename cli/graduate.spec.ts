// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import { CliError, loadDesign } from './design';
import { applySteps, checkPlate, parseSteps, seedGraduation } from './graduate';
import { ViolinFamilyRecipe } from '../src/app/recipes/violin-family/violin-family-types';
import { calcZones, gridPoints, zonePoints } from '../src/app/recipes/violin-family/panels/graduation-panel/graduation-panel';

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

// a fresh copy each time, so one test's steps never reach another
const fresh = () => {
  const d = structuredClone(blank);
  return d.params;
};
const graduate = (words: string) => {
  const p = fresh();
  applySteps(p, 'top', parseSteps(words.split(' ')));
  return p;
};

describe('reading the steps', () => {
  it('reads each step with its value, in order', () => {
    expect(parseSteps(['layout', 'grid', '30', 'scale', '0.9', 'offset', '-0.2', 'zone', 'Lower edge=2.9', 'layout', 'zones'])).toEqual([
      { step: 'layout', style: 'grid', spacing: 30 },
      { step: 'scale', by: 0.9 },
      { step: 'offset', by: -0.2 },
      { step: 'zone', zone: 'Lower edge', thickness: 2.9 },
      { step: 'layout', style: 'zones' },
    ]);
  });

  it('refuses a step it does not know, a value that is not a number, and a size of zero or less', () => {
    expect(code(() => parseSteps([]))).toBe('needsStep');
    expect(code(() => parseSteps(['stretch', '2']))).toBe('unknownStep');
    expect(code(() => parseSteps(['scale']))).toBe('badStepValue');
    expect(code(() => parseSteps(['scale', 'big']))).toBe('badStepValue');
    expect(code(() => parseSteps(['scale', '0']))).toBe('badStepValue');
    expect(code(() => parseSteps(['layout', 'grid', '-5']))).toBe('badStepValue');
    expect(code(() => parseSteps(['layout', 'spiral']))).toBe('badStepValue');
    expect(code(() => parseSteps(['zone', 'Island']))).toBe('badStepValue');
    expect(code(() => checkPlate('ribs'))).toBe('noSuchPlate');
  });
});

describe('the steps', () => {
  it('lays out the points the panel lays', () => {
    const p = fresh();
    expect(graduate('layout zones').graduation!.top.points).toEqual(zonePoints(p, 'top'));
    expect(graduate('layout grid 30').graduation!.top.points).toEqual(gridPoints(p, 30, 'top'));
  });

  it('scales and offsets every reading, keeps every point where it was, and leaves the other plate alone', () => {
    const p = fresh();
    const { top, back } = p.graduation!;
    for (const [words, expected] of [['scale 0.9', (t: number) => t * 0.9], ['offset -0.2', (t: number) => t - 0.2]] as const) {
      const after = graduate(words).graduation!;
      expect(after.top.points.map(pt => [pt.x, pt.y])).toEqual(top.points.map(pt => [pt.x, pt.y]));
      after.top.points.forEach((pt, i) => expect(pt.thickness).toBeCloseTo(expected(top.points[i].thickness), 3));
      expect(after.back).toEqual(back);
    }
  });

  it('applies in order', () => {
    const t = fresh().graduation!.top.points[0].thickness;
    expect(graduate('scale 2 offset 1').graduation!.top.points[0].thickness).toBeCloseTo(t * 2 + 1, 3);
    expect(graduate('offset 1 scale 2').graduation!.top.points[0].thickness).toBeCloseTo((t + 1) * 2, 3);
  });

  it('comes back to where it started when an offset is taken back, and changes nothing at scale 1', () => {
    const p = fresh();
    expect(graduate('offset 0.3 offset -0.3').graduation).toEqual(p.graduation);
    expect(graduate('scale 1').graduation).toEqual(p.graduation);
  });

  it('sets a zone and only that zone, and both sides of a zone named without its side', () => {
    const p = fresh();
    const zones = calcZones(p, 'top');
    const island = graduate('layout zones zone Island=4.2').graduation!.top.points;
    expect(island.filter(pt => pt.thickness === 4.2).length).toBe(zones.filter(z => z.zone === 'Island').length);
    const edges = zones.filter(z => z.zone.startsWith('Lower edge '));
    expect(edges.length).toBeGreaterThan(1);
    const edged = applyZone(p, 'Lower edge=2.1');
    expect(edged.filter(pt => pt.thickness === 2.1).length).toBe(edges.length);
  });

  it('refuses a zone the plate does not have, a zone no reading sits on, and a reading at zero or less', () => {
    expect(code(() => graduate('layout zones zone Nowhere=3'))).toBe('noSuchZone');
    expect(code(() => graduate('layout grid 30 zone Island=3'))).toBe('zoneNotLaid');
    expect(code(() => graduate('offset -50'))).toBe('thicknessNotPositive');
  });
});

describe('a plate that does not draw', () => {
  it('keeps its readings when a layout or a zone is asked for, and can still be scaled', () => {
    const p = fresh();
    p.corners!.U3R = 0.1;
    const before = structuredClone(p.graduation);
    for (const words of [['layout', 'zones'], ['layout', 'grid', '30'], ['zone', 'Island=3']]) {
      expect(code(() => applySteps(p, 'top', parseSteps(words))), words.join(' ')).toBe('plateNotDrawn');
      expect(p.graduation).toEqual(before);
    }
    applySteps(p, 'top', parseSteps(['scale', '0.9']));
    expect(p.graduation!.top.points.length).toBe(before!.top.points.length);
  });
});

describe('a design with no graduation', () => {
  it('is seeded as opening the panel seeds it, and only once', () => {
    const p = fresh();
    const seeded = p.graduation;
    delete p.graduation;
    expect(seedGraduation(p)).toBe(true);
    expect(p.graduation).toEqual(seeded);
    expect(seedGraduation(p)).toBe(false);
  });
});

function applyZone(p: ReturnType<typeof fresh>, assignment: string) {
  const q = structuredClone(p);
  applySteps(q, 'top', parseSteps(['layout', 'zones', 'zone', assignment]));
  return q.graduation!.top.points;
}

describe('adding one reading', () => {
  it('reads the place and the thickness', () => {
    expect(parseSteps(['point', '-20,35.5=2.6'])).toEqual([{ step: 'point', x: -20, y: 35.5, thickness: 2.6 }]);
    expect(code(() => parseSteps(['point', '20=2.6']))).toBe('badStepValue');
    expect(code(() => parseSteps(['point', '20,30=0']))).toBe('badStepValue');
  });

  it('adds it, and refuses one off the plate or on top of another', () => {
    const p = fresh();
    seedGraduation(p);
    p.graduation!.top.points = [];
    const at = zonePoints(p, 'top')[0];
    const add = (x: number, y: number) => applySteps(p, 'top', [{ step: 'point', x, y, thickness: 2.6 }]);
    add(at.x, at.y);
    expect(p.graduation!.top.points).toEqual([{ x: at.x, y: at.y, thickness: 2.6 }]);
    expect(code(() => add(at.x + 1, at.y))).toBe('pointTooClose');
    expect(code(() => add(10000, 0))).toBe('pointOffPlate');
  });
});
