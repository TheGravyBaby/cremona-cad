// @vitest-environment node
import {
  arcsBounds, buildPolylineIndex, OutlinePieces, outlineBounds, outlineCrossingsAtY, outlineDistanceAt, polylineCrossingsAtY, calcArcSpans, calcGraphSamples, calcHermiteSpan, clipSpansAtY, cubicPointAt, distPointToPolyline, distPointToPolylineIndexed,
  sliceCubic, spansPointAtY,
  makeC2SplineWithFlatKnot, makeMonotoneSpline,
} from './vibeMath';
import { Arc, Circle, Pt, Pt3D } from '../../models/types';
import { pointOnCircle, TURN } from './simpleGeometry';
import { pathFromSpans } from './pathMath';

describe('makeMonotoneSpline', () => {
  /**
   * Size of the second-derivative jump across the knot at `y`, where `gapL`/`gapR`
   * are the widths of the segments meeting there.
   *
   * A straight second difference across `y` would mostly measure d²'s drift
   * *within* each segment, so instead each side is extrapolated to the knot:
   * within a segment the spline is a cubic, so d² is exactly linear and a
   * two-point extrapolation is exact. Both stencils stay well inside their own
   * segment, and a central second difference is likewise exact for a cubic.
   */
  const curvatureJumpAt = (f: (y: number) => number, y: number, gapL: number, gapR: number): number => {
    const d2 = (at: number, e: number): number => (f(at - e) - 2 * f(at) + f(at + e)) / (e * e);
    const limitFrom = (gap: number, dir: -1 | 1): number => {
      const near = d2(y + dir * 0.2 * gap, 0.05 * gap);
      const far  = d2(y + dir * 0.4 * gap, 0.05 * gap);
      return 2 * near - far;
    };
    return Math.abs(limitFrom(gapR, 1) - limitFrom(gapL, -1));
  };

  const sampleMax = (f: (y: number) => number, lo: number, hi: number): number => {
    let max = -Infinity;
    for (let i = 0; i <= 4000; i++) max = Math.max(max, f(lo + (hi - lo) * i / 4000));
    return max;
  };
  const sampleMin = (f: (y: number) => number, lo: number, hi: number): number => {
    let min = Infinity;
    for (let i = 0; i <= 4000; i++) min = Math.min(min, f(lo + (hi - lo) * i / 4000));
    return min;
  };

  // The reason this interpolant is a filtered natural spline rather than plain
  // PCHIP: a domed cross-arch profile has to come out curvature-continuous, or
  // it reads as a string of little bumps no control-point nudging can remove.
  it('is curvature-continuous through a domed profile the limiter never touches', () => {
    const ys = [0, 0.12, 0.28, 0.40, 0.50, 0.60, 0.72, 0.88, 1];
    const zs = [0, 0.45, 0.86, 0.98, 1.00, 0.98, 0.86, 0.45, 0];
    const f = makeMonotoneSpline(ys, zs);

    for (let i = 1; i < ys.length - 1; i++) {
      expect(curvatureJumpAt(f, ys[i], ys[i] - ys[i - 1], ys[i + 1] - ys[i])).toBeLessThan(1e-6);
    }
  });

  it('holds a run of equal values genuinely flat after a steep rise', () => {
    // The long-arch case that motivated filtering in the first place: a 15mm
    // peak with control points also at 15mm must give a flat, not a ripple.
    const ys = [0, 106.8, 178, 249.2, 356];
    const f = makeMonotoneSpline(ys, [0, 15, 15, 15, 0]);

    expect(sampleMax(f, 0, 356)).toBeCloseTo(15, 9);
    for (let y = 106.8; y <= 249.2; y += 2) expect(f(y)).toBeCloseTo(15, 9);
  });

  it('never overshoots the data, including where a natural spline would ring', () => {
    const cases: [number[], number[]][] = [
      [[0, 10, 20, 60, 100], [0, 14, 15, 15, 0]],       // steep rise into a flat
      [[0, 1, 2, 3, 4, 5], [0, 0, 0, 1, 1, 1]],         // monotone staircase
      [[0, 0.05, 0.08, 0.5, 1], [0, 0.9, 1, 0.6, 0]],   // peak jammed near an edge
      [[0, 0.30, 0.32, 0.5, 1], [0, 0.4, 0.95, 1, 0]],  // near-coincident knots
    ];
    for (const [ys, zs] of cases) {
      const f = makeMonotoneSpline(ys, zs);
      const lo = ys[0], hi = ys[ys.length - 1];
      expect(sampleMax(f, lo, hi)).toBeLessThanOrEqual(Math.max(...zs) + 1e-9);
      expect(sampleMin(f, lo, hi)).toBeGreaterThanOrEqual(Math.min(...zs) - 1e-9);
    }
  });

  it('interpolates its knots exactly', () => {
    const ys = [0, 0.2, 0.5, 0.8, 1];
    const zs = [0, 0.85, 1, 0.85, 0];
    const f = makeMonotoneSpline(ys, zs);
    ys.forEach((y, i) => expect(f(y)).toBeCloseTo(zs[i], 9));
  });

  // Cross-arch control points store z as a fraction of a per-station hEff, so
  // splineZAt(1, 1, ...) * hEff has to equal a direct evaluation at that hEff.
  it('is homogeneous of degree 1 in its values', () => {
    const ys = [0, 0.12, 0.4, 0.5, 0.75, 1];
    const zs = [0, 0.45, 0.98, 1, 0.7, 0];
    const unit = makeMonotoneSpline(ys, zs);
    const scaled = makeMonotoneSpline(ys, zs.map(z => z * 17.5));
    for (let i = 0; i <= 200; i++) {
      const y = i / 200;
      expect(scaled(y)).toBeCloseTo(unit(y) * 17.5, 9);
    }
  });
});

describe('distPointToPolylineIndexed', () => {
  it('matches the brute-force distance for varied loops, cell sizes, and query points', () => {
    // Deterministic LCG so any failure reproduces.
    let seed = 42;
    const rand = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;

    for (let trial = 0; trial < 5; trial++) {
      // Lobed closed loop, roughly violin-outline sized (mm).
      const n = 50 + Math.floor(rand() * 400);
      const poly = Array.from({ length: n }, (_, i) => {
        const a = (i / n) * 2 * Math.PI;
        const r = 50 + 30 * Math.sin(3 * a) + rand() * 5;
        return { x: 100 + r * Math.cos(a), y: 180 + 1.8 * r * Math.sin(a) };
      });

      for (const cellSize of [2, 6, 25]) {
        const idx = buildPolylineIndex(poly, cellSize);
        for (let q = 0; q < 200; q++) {
          // Spans interior, exterior, and points outside the index grid entirely.
          const pt = { x: rand() * 500 - 150, y: rand() * 700 - 170 };
          expect(distPointToPolylineIndexed(pt, idx)).toBeCloseTo(distPointToPolyline(pt, poly), 9);
        }
      }
    }
  });

  it('returns Infinity for an empty polyline, matching the brute force', () => {
    expect(distPointToPolylineIndexed({ x: 3, y: 4 }, buildPolylineIndex([]))).toBe(Infinity);
  });
});

describe('makeC2SplineWithFlatKnot', () => {
  /** One-sided second derivatives at `x`, each measured wholly on its own side. */
  const curvatures = (f: (x: number) => number, x: number, h = 1e-3): [number, number] => {
    const side = (dir: 1 | -1) =>
      (f(x + dir * h) - 2 * f(x + dir * 2 * h) + f(x + dir * 3 * h)) / (h * h);
    return [side(-1), side(1)];
  };

  const xs = [-100, -60, -10, 55, 100];
  const zs = [0, 9, 15, 9, 0];

  it('is curvature-continuous at the pinned knot, where a monotone spline is not', () => {
    // The whole reason this exists. Both curves have a flat maximum at the same
    // place; only one joins its two flanks without a curvature step, and on a
    // rendered surface that step is a crease along the knot.
    const smooth = makeC2SplineWithFlatKnot(xs, zs, 2)!;
    const [sl, sr] = curvatures(smooth, -10);
    expect(Math.abs(sl - sr) / Math.abs(sr)).toBeLessThan(0.01);

    const [ml, mr] = curvatures(makeMonotoneSpline(xs, zs), -10);
    expect(Math.abs(ml - mr) / Math.abs(mr)).toBeGreaterThan(0.2);
  });

  it('puts a genuine flat maximum at the pinned knot', () => {
    const f = makeC2SplineWithFlatKnot(xs, zs, 2)!;
    expect(f(-10)).toBeCloseTo(15, 9);
    const slope = (f(-10 + 1e-4) - f(-10 - 1e-4)) / 2e-4;
    expect(Math.abs(slope)).toBeLessThan(1e-6);
    for (let x = -100; x <= 100; x += 0.25) expect(f(x)).toBeLessThanOrEqual(15 + 1e-9);
  });

  it('is C2 at every other knot too, not just the pinned one', () => {
    const f = makeC2SplineWithFlatKnot(xs, zs, 2)!;
    for (const x of [-60, 55]) {
      const [l, r] = curvatures(f, x);
      expect(Math.abs(l - r) / Math.max(Math.abs(l), Math.abs(r))).toBeLessThan(0.01);
    }
  });

  it('keeps symmetric data symmetric', () => {
    // Made by averaging the two ways of freeing up an end condition. Picking one
    // would tilt a problem that has no reason to be tilted.
    const sym = makeC2SplineWithFlatKnot([-100, -50, 0, 50, 100], [0, 9, 15, 9, 0], 2)!;
    for (const x of [7, 23, 61, 94]) expect(sym(x)).toBeCloseTo(sym(-x), 9);
  });

  it('returns null when there is nothing to constrain', () => {
    expect(makeC2SplineWithFlatKnot([0, 1], [0, 1], 0)).toBeNull();
    expect(makeC2SplineWithFlatKnot([0, 1, 2], [0, 1, 0], 0)).toBeNull(); // pinned at an end
    expect(makeC2SplineWithFlatKnot([0, 1, 2], [0, 1, 0], 2)).toBeNull();
  });
});

describe('calcGraphSamples', () => {
  it('keeps a curve within tolerance, ends exact, crowding where it bends', () => {
    const r = 50;
    const f = (x: number) => Math.sqrt(r * r - x * x);
    const pts = calcGraphSamples(f, -0.95 * r, 0.95 * r, 0.02, 10);
    expect(pts[0].x).toBe(-0.95 * r);
    expect(pts.at(-1)!.x).toBe(0.95 * r);
    for (let k = 0; k + 1 < pts.length; k++) {
      const [a, b] = [pts[k], pts[k + 1]];
      expect(b.x).toBeGreaterThan(a.x);
      for (let i = 1; i < 10; i++) {
        const x = a.x + (b.x - a.x) * i / 10;
        expect(Math.abs(f(x) - (a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x)))).toBeLessThan(0.025);
      }
    }
    const steps = pts.slice(1).map((pt, k) => pt.x - pts[k].x);
    expect(steps[0]).toBeLessThan(steps[steps.length >> 1]);
  });

  it('leaves a straight line at the longest step', () => {
    expect(calcGraphSamples(x => 2 * x + 1, 0, 35, 0.01, 10)).toHaveLength(5);
  });
});

describe('cubic spans', () => {
  it('take a cubic back exactly from its own Hermite span', () => {
    const f = (s: number) => new Pt3D(s * s * s - 2 * s, 3 * s, s * s);
    const span = calcHermiteSpan(f, -1, 2);
    for (let k = 0; k <= 10; k++) {
      const u = k / 10, exact = f(-1 + 3 * u), got = cubicPointAt(span, u);
      expect(Math.hypot(got.x - exact.x, got.y - exact.y, got.z - exact.z)).toBeLessThan(1e-6);
    }
  });

  it('slice a span into the same curve, its ends where they were asked for', () => {
    const span = calcHermiteSpan(s => new Pt3D(Math.cos(s), Math.sin(s), s), 0, 2);
    const part = sliceCubic(span, 0.2, 0.7);
    for (let k = 0; k <= 10; k++) {
      const u = k / 10, a = cubicPointAt(part, u), b = cubicPointAt(span, 0.2 + 0.5 * u);
      expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(1e-12);
    }
  });

  it('lay arcs on their circle and clip rising spans at a height', () => {
    const c = new Circle(3, -2, 10);
    const spans = calcArcSpans(c, -Math.PI / 2, Math.PI / 2);
    expect(spans).toHaveLength(2);
    for (const span of spans) for (let k = 0; k <= 10; k++) {
      const pt = cubicPointAt(span, k / 10);
      expect(Math.abs(Math.hypot(pt.x - c.x, pt.y - c.y) - c.r)).toBeLessThan(0.003);
    }
    const below = clipSpansAtY(spans, 1, 'below');
    expect(below.at(-1)![3].y).toBeCloseTo(1, 9);
    expect(spansPointAtY(spans, 1)!.y).toBeCloseTo(1, 9);
    expect(clipSpansAtY(spans, 1, 'above')[0][0].y).toBeCloseTo(1, 9);
  });

  it('write a span that runs straight as a line', () => {
    const line = calcHermiteSpan(s => new Pt3D(2 * s, s, 0), 0, 5);
    const bend = calcHermiteSpan(s => new Pt3D(s, s * s, 0), 0, 5);
    expect(pathFromSpans([line, bend])).toMatch(/^M \S+ \S+ L \S+ \S+ C /);
  });
});

describe('arcsBounds', () => {
  const h = Math.SQRT2;

  it('reaches out to each compass point an arc sweeps past, and to its ends where it stops short', () => {
    const b = arcsBounds([new Arc(0, 0, 2, -TURN.eighth, 3 * TURN.eighth)]);
    expect([b.minX, b.maxX, b.minY, b.maxY]).toEqual([-h, 2, -h, 2].map(v => expect.closeTo(v, 12)));
  });

  it('reads an arc counterclockwise from start to end, the long way when that passes a half turn', () => {
    const b = arcsBounds([new Arc(0, 0, 2, TURN.eighth, -TURN.eighth)]);
    expect([b.minX, b.maxX, b.minY, b.maxY]).toEqual([-2, h, -2, 2].map(v => expect.closeTo(v, 12)));
  });

  it('takes in loose points and every arc together', () => {
    const b = arcsBounds([new Arc(0, 0, 1, 0, TURN.quarter), new Arc(5, 0, 1, TURN.half, TURN.full)], [new Pt(2, 4)]);
    expect([b.minX, b.maxX, b.minY, b.maxY]).toEqual([0, 6, -1, 4].map(v => expect.closeTo(v, 12)));
    expect(b.width).toBeCloseTo(b.maxX - b.minX, 12);
    expect(b.height).toBeCloseTo(b.maxY - b.minY, 12);
  });
});

describe('outline pieces', () => {
  // a D: a half circle on the right, a straight slanting in off its top, and a flatter arc bulging
  // out on the left down to a straight back along the bottom
  const left = { x: 4, y: -2, r: Math.hypot(10, 8), from: Math.atan2(8, -10), to: Math.atan2(-8, -10) + TURN.full };
  const D: OutlinePieces = {
    arcs: [new Arc(0, 0, 10, -TURN.quarter, TURN.quarter), new Arc(left.x, left.y, left.r, left.from, left.to)],
    lines: [[new Pt(0, 10), new Pt(-6, 6)], [new Pt(-6, -10), new Pt(0, -10)]],
  };
  // the D walked round finely, each piece off its own formula
  const fine = [
    ...Array.from({ length: 3001 }, (_, i) => pointOnCircle(D.arcs[0], -TURN.quarter + TURN.half * i / 3000)),
    ...Array.from({ length: 601 }, (_, i) => new Pt(-6 * i / 600, 10 - 4 * i / 600)),
    ...Array.from({ length: 3001 }, (_, i) => pointOnCircle(D.arcs[1], left.from + (left.to - left.from) * i / 3000)),
    ...Array.from({ length: 601 }, (_, i) => new Pt(-6 + 6 * i / 600, -10)),
  ];

  it('crosses a station where the drawn outline does, an even count at every height', () => {
    for (let y = -9.95; y < 10; y += 0.37) {
      const xs = outlineCrossingsAtY(D, y);
      expect(xs.length % 2, `y ${y}`).toBe(0);
      expect(xs.length, `y ${y}`).toBe(2);
      const sampled = polylineCrossingsAtY(fine, y, false);
      xs.forEach((x, i) => expect(x, `y ${y}`).toBeCloseTo(sampled[i], 2));
    }
  });

  it('counts a joint on the station once, and a top it only touches twice or not at all', () => {
    const circle: OutlinePieces = { arcs: [0, 1, 2, 3].map(i => new Arc(0, 0, 5, i * TURN.quarter, (i + 1) * TURN.quarter)), lines: [] };
    expect(outlineCrossingsAtY(circle, 0)).toEqual([-5, 5].map(v => expect.closeTo(v, 12)));
    expect(outlineCrossingsAtY(circle, 5).length % 2).toBe(0);
    expect(outlineCrossingsAtY(circle, -5).length % 2).toBe(0);
    expect(outlineCrossingsAtY(circle, 5.01)).toEqual([]);
  });

  it('reads an arc the short way round, as pathFromArc draws it', () => {
    const minor: OutlinePieces = { arcs: [new Arc(0, 0, 5, TURN.quarter, -TURN.quarter)], lines: [] };
    expect(outlineCrossingsAtY(minor, 0)).toEqual([expect.closeTo(-5, 12)]);
    expect(outlineDistanceAt(minor, new Pt(5, 0))).toBeCloseTo(Math.SQRT2 * 5, 9);
    const b = outlineBounds(minor);
    expect([b.minX, b.maxX, b.minY, b.maxY]).toEqual([-5, 0, -5, 5].map(v => expect.closeTo(v, 12)));
  });

  it('boxes the outline round everything the drawn outline reaches and no further', () => {
    const b = outlineBounds(D);
    const xs = fine.map(q => q.x), ys = fine.map(q => q.y);
    expect(b.minX).toBeCloseTo(Math.min(...xs), 4);
    expect(b.maxX).toBeCloseTo(Math.max(...xs), 4);
    expect(b.minY).toBeCloseTo(Math.min(...ys), 4);
    expect(b.maxY).toBeCloseTo(Math.max(...ys), 4);
    expect(b.minX).toBeLessThanOrEqual(Math.min(...xs) + 1e-9);
  });

  it('measures the distance to the nearest piece, no further than the drawn outline\'s nearest point', () => {
    for (const pt of [new Pt(0, 0), new Pt(14, 3), new Pt(-11, 0), new Pt(-9, 9), new Pt(-3, 12), new Pt(5, -2)]) {
      const sampled = Math.min(...fine.map(q => Math.hypot(q.x - pt.x, q.y - pt.y)));
      const exact = outlineDistanceAt(D, pt);
      expect(exact).toBeLessThanOrEqual(sampled + 1e-9);
      expect(exact).toBeGreaterThan(sampled - 0.01);
    }
  });
});
