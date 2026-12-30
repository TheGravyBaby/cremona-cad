// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { outlineDistanceAt } from '../../../../helpers/math/vibeMath';
import { cubicBezierPoint } from '../../../../helpers/math/simpleGeometry';
import { samplePathToPolyline } from '../../../../helpers/math/pathMath';
import {
  calcBodyLandmarks, buildSurfaceContours, gougeAtY, crossArchKnotX, calcCrossArchKnots, calcCrossArchShape, buildCrossArchResolver, calcNearestCrossArchShape, rowAt, sectionAt,
  calcPlateInside, calcSectionRuns, solveCrossArching, solvedCrossArching, solveCrossArchSection, surfaceZAt,
} from './cross-arching-panel';
import { GraduationPanel, innerSurfaceZAt, solvedThicknessField } from '../graduation-panel/graduation-panel';
import { LongArchingPanel } from '../long-arching-panel/long-arching-panel';
import { calcChannelHalfWidth, channelProfileSlopeAt } from '../../../../helpers/math/archMath';
import { FlutingPanel, solvedFluting } from '../fluting-panel/fluting-panel';
import { PlateContourPanel } from '../plate-contour-panel/plate-contour-panel';
import { calcCornerPoints, CornersPanel, solveCorners } from '../corners-panel/corners-panel';
import { MainBoutsPanel } from '../main-bouts-panel/main-bouts-panel';
import { CrossArchParams, ViolinFamilyParams } from '../../violin-family-types';
import { CrossArchRow, PlateSurface } from '../../violin-family-solves';
import { DEFAULT_VIOLIN_FAMILY_PARAMS } from '../../violin-family-seed';

const blank = (): ViolinFamilyParams => JSON.parse(JSON.stringify(DEFAULT_VIOLIN_FAMILY_PARAMS));

const seeded = (p = blank()): ViolinFamilyParams => {
  MainBoutsPanel.seed(p);
  CornersPanel.seed(p);
  PlateContourPanel.seed(p);
  FlutingPanel.seed(p);
  LongArchingPanel.seed(p);
  return p;
};

const topSurface = (p: ViolinFamilyParams): PlateSurface => {
  const s = solveCrossArching(p)!;
  expect(s.failures).toEqual([]);
  return s.top!;
};

// a gouge that cuts 4mm wide at 1.2mm deep, and a wide station
// a channel 4 mm wide at 1.2 deep, the sweep that cut it 2.2667
const W = 4;
const D = 1.2;
const ARCH = 15;
const HALF = 100;
const row: CrossArchRow = { kind: 'knots', left: [{ x: 0.45, z: 0.6 }], right: [{ x: 0.45, z: 0.6 }], peak: 0.5, fromTakeoff: false };

describe('the cross arching solve', () => {
  it('never writes to the params', () => {
    const p = seeded();
    const snapshot = JSON.stringify(p);
    solveCrossArching(p);
    expect(JSON.stringify(p)).toBe(snapshot);
  });

  it('is nothing until the arching is seeded', () => {
    const p = blank();
    MainBoutsPanel.seed(p);
    CornersPanel.seed(p);
    PlateContourPanel.seed(p);
    FlutingPanel.seed(p);
    expect(solveCrossArching(p)).toBeNull();
  });

  it('hands back the same surface while the params it reads stand, and a new one once they move', () => {
    const p = seeded();
    const first = solvedCrossArching(p)!;
    expect(solvedCrossArching(p)!.top).toBe(first.top);
    p.arching!.top.cross.d += 5;
    const next = solvedCrossArching(p)!;
    expect(next.top).not.toBe(first.top);
    expect(next.back).toBe(first.back);
  });

  it('fails a crown off the plate, a point on the joint, a station outside the body and two on top of each other, naming the box', () => {
    const bad = (edit: (c: CrossArchParams) => void): string[] => {
      const p = seeded();
      edit(p.arching!.back.cross);
      const s = solveCrossArching(p)!;
      expect(s.back).toBeNull();
      expect(s.top).not.toBeNull();
      return s.failures.map(f => f.field!);
    };
    expect(bad(c => { c.pct = 200; })).toEqual(['arching.back.cross.pct']);
    expect(bad(c => { (c as any).d = null; })).toEqual(['arching.back.cross.d']);
    expect(bad(c => { c.type = 'spline'; c.peak = 20; })).toEqual(['arching.back.cross.peak']);
    expect(bad(c => { c.type = 'spline'; c.points[0].x = 50; })).toEqual(['arching.back.cross.points[0].x']);
    expect(bad(c => { c.type = 'spline'; c.points[0].z = 120; })).toEqual(['arching.back.cross.points[0].z']);
    expect(bad(c => { c.stations.push({ y: 400, d: 40, pct: 90, peak: 50, points: [] }); })).toEqual(['arching.back.cross.stations[0].y']);
    expect(bad(c => { c.stations.push({ y: 100, d: 40, pct: 90, peak: 50, points: [] }, { y: 100.2, d: 50, pct: 90, peak: 50, points: [] }); })).toEqual(['arching.back.cross.stations[0].y']);
    expect(bad(c => { c.stations.push({ y: 100, d: 40, pct: 90, peak: 50, points: [] }, { y: 200, d: 140, pct: 90, peak: 50, points: [] }); })).toEqual(['arching.back.cross.stations[1].d']);
  });

  it('reports a crown too full to land smoothly on its own plate, still drawn, and stops once it is eased', () => {
    const p = seeded();
    const cross = p.arching!.back.cross;
    const kinks = () => {
      const s = solveCrossArching(p)!;
      expect(s.back).not.toBeNull();
      expect(s.failures).toEqual([]);
      return s.kinks.length;
    };
    Object.assign(cross, { type: 'cycloid', d: 0, pct: 100 });
    expect(kinks()).toBe(0);
    cross.d = 100;
    expect(kinks()).toBe(1);
    Object.assign(cross, { type: 'spline', peak: 50, points: [{ x: 95, z: 50, mirror: true }] });
    expect(kinks()).toBe(1);
    cross.points[0].z = 10;
    expect(kinks()).toBe(0);
  });

  it('lists the five landmarks up the body in order, off the recipe', () => {
    const p = seeded();
    const marks = calcBodyLandmarks(p);
    expect(marks.map(m => m.code)).toEqual(['LB', 'LC', 'C', 'UC', 'UB']);
    for (let i = 1; i < marks.length; i++) expect(marks[i].y).toBeGreaterThan(marks[i - 1].y);
    expect(marks[1].y).toBe(Math.round(p.corners!.LCr.y));
    expect(marks[2].y).toBe(Math.round(p.bouts!.C0Y));
  });
});

describe('a section', () => {
  it('meets the channel tangentially on both sides, symmetric when the crown is', () => {
    const s = solveCrossArchSection(ARCH, HALF, W, D, row)!;
    for (const side of [s.left!, s.right!]) {
      expect(side.tangent).toBe(true);
      expect(channelProfileSlopeAt(side.contactS, W, D)).toBeCloseTo(side.slope, 9);
      expect(side.contactS).toBeGreaterThan(0);
      expect(side.contactS).toBeLessThan(calcChannelHalfWidth(W, D));
    }
    expect(s.left!.contactS).toBeCloseTo(s.right!.contactS, 9);
    for (const x of [10, 45, 80, 99]) expect(s.zAt(-x)).toBeCloseTo(s.zAt(x), 9);
    // crown at the arch height, the trough a full depth down, plate level past the cut
    expect(s.zAt(0)).toBeCloseTo(ARCH, 9);
    expect(s.zAt(HALF)).toBeCloseTo(-D, 9);
    expect(s.zAt(HALF + calcChannelHalfWidth(W, D))).toBeCloseTo(0, 9);
    // no seam where the arch hands over to the channel
    const xEnd = HALF - s.right!.contactS;
    expect(s.zAt(xEnd - 1e-6)).toBeCloseTo(s.zAt(xEnd + 1e-6), 6);
  });

  it('calls a landing tangent only where the drawn arch arrives at the slope of the channel', () => {
    for (const peak of [0.35, 0.42, 0.44, 0.46, 0.5]) for (const x of [0.6, 0.83, 0.95]) {
      const knots = [{ x, z: 0.5 }];
      const s = solveCrossArchSection(ARCH, 60, 8, D, { ...row, left: knots, right: knots, peak })!;
      for (const [side, landing, xEnd] of [[-1, s.left!, s.xEndLeft], [1, s.right!, s.xEndRight]] as const) {
        const arrival = (s.zAt(side * (xEnd - 1e-3)) - s.zAt(side * xEnd)) / 1e-3;
        const turn = Math.abs(Math.atan(arrival) - Math.atan(landing.slope));
        expect(landing.kink).toBeCloseTo(turn, 2);
        expect(landing.tangent).toBe(landing.kink === 0);
      }
    }
  });

  it('holds a point where it was put while an uneven crown lands its two sides apart', () => {
    const s = solveCrossArchSection(ARCH, HALF, W, D, {
      ...row, left: [{ x: 0.3, z: 0.9 }, { x: 0.6, z: 0.8 }], right: [{ x: 0.3, z: 0.9 }, { x: 0.6, z: 0.2 }],
    })!;
    expect(s.left!.contactS).not.toBeCloseTo(s.right!.contactS, 3);
    for (const side of [-1, 1] as const) expect(s.zAt(crossArchKnotX(s, side, 0.3))).toBeCloseTo(0.9 * ARCH, 9);
  });

  it('still solves with the crown below plate level, and meets the outer flank when a point dips under', () => {
    for (const archH of [-0.9, 0, 0.4]) {
      const s = solveCrossArchSection(archH, HALF, W, D, row)!;
      expect(s.zAt(0)).toBeCloseTo(archH, 9);
      expect(s.zAt(0)).toBeGreaterThan(s.zAt(HALF));
    }
    const dip = solveCrossArchSection(ARCH, HALF, W, D, { ...row, left: [{ x: 0.9, z: -0.1 }], right: [{ x: 0.9, z: -0.1 }] })!;
    for (const side of [dip.left!, dip.right!]) {
      expect(side.tangent).toBe(true);
      expect(side.contactS).toBeLessThan(0);
    }
    expect(solveCrossArchSection(ARCH, 1, W, D, row)).toBeNull();
  });

  it('ramps a crown between stations without overshooting either, the base anchoring both ends', () => {
    const cross: CrossArchParams = {
      type: 'spline', d: 40, pct: 90, peak: 50, points: [{ x: 83, z: 50, mirror: true }],
      stations: [{ y: 100, d: 40, pct: 90, peak: 50, points: [{ x: 83, z: 80, mirror: true }] }],
    };
    const resolve = buildCrossArchResolver(cross, 350);
    const at = (y: number) => {
      const r = resolve(y);
      if (r.kind !== 'knots') throw new Error('a spline crown resolves to knots');
      return r;
    };
    expect(at(0).right[0].z).toBeCloseTo(0.5, 9);
    expect(at(100).right[0].z).toBeCloseTo(0.8, 9);
    expect(at(350).right[0].z).toBeCloseTo(0.5, 9);
    for (const y of [25, 50, 75, 150, 250]) {
      const z = at(y).right[0].z;
      expect(z).toBeGreaterThanOrEqual(0.5 - 1e-9);
      expect(z).toBeLessThanOrEqual(0.8 + 1e-9);
    }
    expect(calcNearestCrossArchShape(cross, 120, 350)).toBe(cross.stations[0]);
    expect(calcNearestCrossArchShape(cross, 20, 350)).toBe(cross);
    // a point reads the same place on either side when mirrored, its own side otherwise
    const shape = calcCrossArchShape({ ...cross, points: [{ x: 30, z: 50, mirror: false }] }, 'spline');
    expect(calcCrossArchKnots(shape, -1)).toEqual([{ x: 0.4, z: 0.5 }]);
    expect(calcCrossArchKnots(shape, 1)).toEqual([]);
  });
});

describe('the surface', () => {
  const p = seeded();
  const surface = topSurface(p);

  it('cuts one constant channel section the whole way round, including through the corners', () => {
    const poly = samplePathToPolyline(solvedFluting(p)!.top!.center, 1);
    let checked = 0;
    for (let i = 0; i < poly.length; i += 7) {
      const z = surfaceZAt(surface, poly[i].x, poly[i].y);
      if (z === null) continue;
      checked++;
      expect(z).toBeCloseTo(-surface.gouge.depth, 6);
    }
    expect(checked).toBeGreaterThan(50);
  });

  it('leaves flat land outside the cut', () => {
    const q = seeded();
    const s = topSurface(q);
    const poly = samplePathToPolyline(solvedFluting(q)!.top!.center, 1);
    const w = calcChannelHalfWidth(s.gouge.width, s.gouge.depth);
    let checked = 0;
    for (let i = 0; i < poly.length; i += 23) {
      const prev = poly[(i - 1 + poly.length) % poly.length], next = poly[(i + 1) % poly.length];
      const tx = next.x - prev.x, ty = next.y - prev.y;
      const len = Math.hypot(tx, ty);
      if (len < 1e-9) continue;
      const nx = ty / len, ny = -tx / len;
      const mid = q.body.height / 2;
      const outward = Math.hypot(poly[i].x + nx, poly[i].y - mid) > Math.hypot(poly[i].x, poly[i].y - mid) ? 1 : -1;
      const z = surfaceZAt(s, poly[i].x + outward * nx * (w + 0.6), poly[i].y + outward * ny * (w + 0.6));
      if (z === null) continue;
      checked++;
      expect(z).toBeCloseTo(0, 6);
    }
    expect(checked).toBeGreaterThan(8);
  });

  it('answers everywhere inside the outline, a hooked corner\'s tip included, and nowhere outside it', () => {
    const s = topSurface(seeded());
    const poly = s.outline;
    let hooked = 0;
    for (let y = 0.25; y < DEFAULT_VIOLIN_FAMILY_PARAMS.body.height; y += 0.5) {
      const xs: number[] = [];
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        if ((a.y <= y) !== (b.y <= y)) xs.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x));
      }
      xs.sort((m, n) => m - n);
      if (xs.length > 2) hooked++;
      const row = rowAt(s, y);
      // the midpoint of every span between crossings: wood on the odd spans, air on the even
      for (let k = 0; k + 1 < xs.length; k++) {
        const z = surfaceZAt(s, (xs[k] + xs[k + 1]) / 2, y, row);
        if (k % 2 === 0) expect(z, `y=${y}`).not.toBeNull();
        else expect(z, `y=${y}`).toBeNull();
      }
      expect(surfaceZAt(s, xs[xs.length - 1] + 0.5, y, row)).toBeNull();
    }
    // the seeded corners run on past the rib corner, so a station through a tip clips the outline more than twice
    expect(hooked).toBeGreaterThan(0);
  });

  // the rounding stands outside the flat it replaces, wood the fluting edge never reaches: land
  it('reads a rounded corner\'s wood past its flat as land', () => {
    const q = seeded();
    q.plateContour!.upperRounding = 0.3;
    q.plateContour!.lowerRounding = 0.3;
    const s = topSurface(q);
    expect(s.outlinePieces.cubics.length).toBe(4);
    for (const [a, c1, c2, b] of s.outlinePieces.cubics) {
      const onCurve = cubicBezierPoint(a, c1, c2, b, 0.5);
      const onFlat = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      expect(surfaceZAt(s, (onFlat.x + 3 * onCurve.x) / 4, (onFlat.y + 3 * onCurve.y) / 4)).toBeCloseTo(0, 6);
    }
  });

  it('crowns on the centreline at the long arch\'s height and runs every station between the caps', () => {
    const la = surface.longArch!;
    let peak = -Infinity;
    for (let y = la.yStart; y <= la.yEnd; y += 1) {
      const row = rowAt(surface, y);
      expect(row.section, `section at ${y}`).not.toBeNull();
      const z = surfaceZAt(surface, 0, y, row);
      expect(z).not.toBeNull();
      peak = Math.max(peak, z!);
    }
    expect(peak).toBeCloseTo(p.arching!.top.long.height, 1);
  });

  it('splits a station into land, channel and arch runs that share their joins', () => {
    const runs = calcSectionRuns(surface, p.bouts!.C0Y);
    expect(runs.map(r => r.part)).toEqual(['land', 'channel', 'arch', 'channel', 'land']);
    for (let i = 1; i < runs.length; i++) expect(runs[i].pts[0]).toEqual(runs[i - 1].pts[runs[i - 1].pts.length - 1]);
    const arch = runs[2].pts;
    expect(Math.max(...arch.map(pt => pt.y))).toBeCloseTo(sectionAt(surface, p.bouts!.C0Y)!.archH, 2);
  });

  it('draws closed contours including the channel levels, every ring inside the plate', () => {
    const levels = buildSurfaceContours(p, surface, 1, 2).levels;
    expect(levels.some(l => l.level <= 0)).toBe(true);
    expect(levels.some(l => l.level > 0)).toBe(true);
    for (const { rings } of levels) {
      for (const ring of rings) {
        expect(ring[0]).toEqual(ring[ring.length - 1]);
        for (const pt of ring) expect(outlineDistanceAt(surface.flutingEdgePieces, pt)).toBeLessThan(p.body.width);
      }
    }
  }, 20_000);

  it('moves the dome with a crown set off the joint', () => {
    const q = seeded();
    q.arching!.top.cross.type = 'spline';
    q.arching!.top.cross.peak = 42;
    // the seeded points may kink under a crown moved this far, which is reported and still drawn
    const s = solveCrossArching(q)!.top!;
    const y = q.bouts!.C0Y;
    const section = sectionAt(s, y)!;
    expect(section.xPeak).toBeLessThan(0);
    expect(surfaceZAt(s, section.xPeak, y)!).toBeGreaterThan(surfaceZAt(s, -section.xPeak, y)!);
  });
});

describe('the arching of a cornerless body', () => {
  it('narrows the gouge over the same length as the channel tapers, and marks the center bout by its ends', () => {
    const p = blank();
    MainBoutsPanel.seed(p);
    CornersPanel.seed(p);
    p.corners!.cornerless = true;
    PlateContourPanel.seed(p);
    FlutingPanel.seed(p);
    LongArchingPanel.seed(p);
    const { width, cBoutWidth } = p.fluting!.top;
    const { gouge } = topSurface(p);
    expect(gougeAtY(gouge, gouge.lowerEase[0]).width).toBeCloseTo(width, 6);
    expect(gougeAtY(gouge, gouge.lowerEase[1]).width).toBeCloseTo(cBoutWidth, 6);
    expect(gougeAtY(gouge, gouge.upperEase[0]).width).toBeCloseTo(cBoutWidth, 6);
    expect(gougeAtY(gouge, gouge.upperEase[1]).width).toBeCloseTo(width, 6);

    const marks = new Map(calcBodyLandmarks(p).map(m => [m.code, m.y]));
    const ends = calcCornerPoints(p)!;
    expect(marks.get('LC')).toBe(Math.round(ends.lower.y));
    expect(marks.get('UC')).toBe(Math.round(ends.upper.y));
    expect(marks.get('C')).toBe(Math.round(solveCorners(p)!.C0!.y));
  });
});

describe('the graduated inside at a station', () => {
  const graduated = (): ViolinFamilyParams => {
    const p = seeded();
    GraduationPanel.seed(p);
    return p;
  };

  it('leaves the glue flat at its level and holds to the graduated surface between its readings', () => {
    const p = graduated();
    const { bouts, body } = p;
    for (const plate of ['top', 'back'] as const) {
      const surface = solvedCrossArching(p)![plate]!;
      const field = solvedThicknessField(p, plate)!;
      for (const y of [body.height * 0.2, bouts!.C0Y, body.height * 0.8]) {
        const { flatEnd, pts } = calcPlateInside(p, plate, surface, field, y);
        const flat = -p.arching![plate].thickness;
        expect(pts[0].x).toBeCloseTo(-flatEnd, 6);
        expect(pts[0].y).toBeCloseTo(flat, 6);
        expect(pts.at(-1)!.y).toBeCloseTo(flat, 6);
        for (const pt of pts.slice(1, -1)) {
          expect(Math.abs(pt.y - innerSurfaceZAt(surface, field, pt.x, y)!)).toBeLessThan(0.15);
        }
      }
    }
  });

  it('is flat right across over the end block', () => {
    const p = graduated();
    const surface = solvedCrossArching(p)!.top!;
    const inside = calcPlateInside(p, 'top', surface, solvedThicknessField(p, 'top')!, p.body.overhang + p.body.rib + 1);
    expect(inside).toEqual({ flatEnd: 0, pts: [] });
  });
});
