// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { CliError, loadDesign } from './design';
import { LONG, readCut, readSection, readStep } from './section';

const blank = () => loadDesign('blank').params;
const codeOf = (act: () => unknown) => {
  try {
    act();
  } catch (e) {
    return (e as CliError).code;
  }
  return null;
};

describe('a cut through a plate', () => {
  const p = blank();

  it('crosses the long cut at the same height, inside and out', () => {
    for (const plate of ['top', 'back'] as const) {
      const along = readSection(p, plate, LONG, 40).points.find(q => q.at === 120)!;
      const across = readSection(p, plate, 120, 40).points.find(q => q.at === 0)!;
      expect(across).toEqual({ ...along, at: 0 });
    }
  });

  it('mirrors across the joint, runs edge to edge and peaks at the arch height', () => {
    const { peak, points, landings } = readSection(p, 'back', 120, 10);
    expect(peak.at).toBeCloseTo(0, 6);
    for (const [i, q] of points.entries()) {
      const twin = points[points.length - 1 - i];
      expect(q.at).toBeCloseTo(-twin.at, 1);
      expect(q.outside).toBeCloseTo(twin.outside, 1);
    }
    expect(points[0].outside).toBeCloseTo(0, 1);
    expect(landings).toMatchObject({ bass: { kink: 0 }, treble: { kink: 0 } });
    expect(readSection(p, 'back', LONG, 40).peak.height).toBeCloseTo(p.arching!.back.long.height, 1);
  });

  it('reads the same peak and fullness whatever the step', () => {
    const [coarse, fine] = [50, 3].map(step => readSection(p, 'top', 120, step));
    expect(coarse).toEqual({ ...fine, points: coarse.points });
  });

  it('has an inside out to both edges', () => {
    for (const plate of ['top', 'back'] as const) {
      for (const cut of [LONG, 60, 300] as const) {
        const { points } = readSection(p, plate, cut, 60);
        for (const end of [points[0], points.at(-1)!]) expect(end.inside!).toBeCloseTo(end.outside - end.thickness!, 1);
      }
    }
  });

  it('has no wood in an f-hole', () => {
    const eye = p.fHoles!.LEye;
    const { points } = readSection(p, 'top', eye.y, 1);
    const inHole = points.filter(q => Math.abs(Math.abs(q.at) - eye.x) < eye.r - 1);
    expect(inHole.length).toBeGreaterThan(0);
    for (const q of inHole) expect(q).toMatchObject({ inside: null, thickness: null });
    expect(points.find(q => q.at === 0)!.inside).not.toBeNull();
  });

  it('tells a fuller arch from a leaner one, and a landing that kinks from one that does not', () => {
    const read = (d: number, pct: number) => {
      const q = blank();
      Object.assign(q.arching!.top.cross, { type: 'cycloid', d, pct, stations: [] });
      return readSection(q, 'top', q.bouts!.C0Y, 20);
    };
    const [lean, full] = [read(0, 100), read(100, 100)];
    expect(full.fullness!).toBeGreaterThan(lean.fullness!);
    expect(lean.landings!.bass!.kink).toBe(0);
    // a full cycloid comes down steeper than the channel's flank
    expect(full.landings!.bass!.kink).toBeGreaterThan(1);
    expect(full.landings!.treble!.kink).toBeCloseTo(full.landings!.bass!.kink, 1);
  });

  it('gives the arch alone before the plate is graduated', () => {
    const q = blank();
    delete q.graduation;
    for (const at of readSection(q, 'top', LONG, 40).points) expect(at).toMatchObject({ inside: null, thickness: null });
  });

  it('refuses a cut that is not on the body, and an arch that does not draw', () => {
    expect(codeOf(() => readCut(undefined))).toBe('needsCut');
    expect(codeOf(() => readCut('joint'))).toBe('noSuchCut');
    expect(codeOf(() => readStep('0'))).toBe('badOption');
    expect(codeOf(() => readSection(p, 'top', p.body.height + 1, 5))).toBe('cutOffBody');
    expect(codeOf(() => readSection(p, 'top', -3, 5))).toBe('cutOffBody');
    const q = blank();
    q.arching!.top.long.height = -1;
    expect(codeOf(() => readSection(q, 'top', LONG, 5))).toBe('sectionNotDrawn');
  });
});
