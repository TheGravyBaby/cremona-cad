import { Arc, Pt, Pt3D, Circle } from "../../models/types";
import { TURN, angleOnDrawnArc, angleWithinSweep, clamp, closestPointOnSegment, cubicBezierPoint, normalizeRadians, pointOnCircle } from "./simpleGeometry";

// ===== Polyline nearest-point index =====
// Built for dense batch queries (contour grids, wireframe strips, STL export) where a single
// O(N) distance-to-polyline scan per query would make the whole sweep quadratic.

/** Distance from a point to a closed polyline (last point connects back to the first). */
export function distPointToPolyline(p: Pt, poly: Pt[]): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const d = closestPointOnSegment(p, poly[i], poly[(i + 1) % poly.length]).dist;
    if (d < best) best = d;
  }
  return best;
}

/**
 * Uniform-grid spatial index over a closed polyline's segments. A single
 * distance query is O(N); dense batch queries (contour grids, wireframe
 * strips, STL export) make that quadratic, so they should build this once
 * and query cells instead of scanning every segment.
 */
export interface PolylineIndex {
  poly: Pt[];
  cellSize: number;
  minX: number;
  minY: number;
  cols: number;
  rows: number;
  /** Per-cell lists of segment start indices (segment i runs poly[i] → poly[(i+1) % n]). */
  cells: number[][];
}

export function buildPolylineIndex(poly: Pt[], cellSize = 6): PolylineIndex {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const pt of poly) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }
  const cols = poly.length ? Math.max(1, Math.ceil((maxX - minX) / cellSize)) : 1;
  const rows = poly.length ? Math.max(1, Math.ceil((maxY - minY) / cellSize)) : 1;
  const cells: number[][] = Array.from({ length: cols * rows }, () => []);
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const i0 = Math.min(cols - 1, Math.max(0, Math.floor((Math.min(a.x, b.x) - minX) / cellSize)));
    const i1 = Math.min(cols - 1, Math.max(0, Math.floor((Math.max(a.x, b.x) - minX) / cellSize)));
    const j0 = Math.min(rows - 1, Math.max(0, Math.floor((Math.min(a.y, b.y) - minY) / cellSize)));
    const j1 = Math.min(rows - 1, Math.max(0, Math.floor((Math.max(a.y, b.y) - minY) / cellSize)));
    for (let cj = j0; cj <= j1; cj++) {
      for (let ci = i0; ci <= i1; ci++) cells[cj * cols + ci].push(i);
    }
  }
  return { poly, cellSize, minX, minY, cols, rows, cells };
}

// squared distance from `p` to cell (x, y)'s box: a cell farther than the best segment found
// can hold nothing nearer, so its segments are never measured
function cellGapSq(idx: PolylineIndex, p: Pt, x: number, y: number): number {
  const left = idx.minX + x * idx.cellSize, bottom = idx.minY + y * idx.cellSize;
  const dx = Math.max(left - p.x, 0, p.x - left - idx.cellSize);
  const dy = Math.max(bottom - p.y, 0, p.y - bottom - idx.cellSize);
  return dx * dx + dy * dy;
}

/**
 * The first Chebyshev ring around cell (ci, cj) that can contain any in-bounds cell — the
 * Chebyshev distance from that cell to the grid box, and 0 for a query already inside it.
 *
 * Rings below this one lie entirely outside the grid, so scanning them finds nothing while
 * still costing O(r) bounds checks each. The early-out in the scans below can't fire while
 * `best` is Infinity, so without this a distant query walks every empty ring in between.
 */
export function ringReachingGrid(ci: number, cj: number, cols: number, rows: number): number {
  const outX = Math.max(0 - ci, ci - (cols - 1), 0);
  const outY = Math.max(0 - cj, cj - (rows - 1), 0);
  return Math.max(outX, outY);
}

/**
 * Same result as `distPointToPolyline`, but resolved via the index: cells are
 * scanned ring by ring outward from the query point, stopping once every
 * unscanned cell is provably farther than the best segment found. A cell at
 * Chebyshev ring r is at least (r−1)·cellSize away, so after scanning ring r
 * the search ends when best ≤ r·cellSize.
 */
export function distPointToPolylineIndexed(p: Pt, idx: PolylineIndex): number {
  const { poly, cellSize, minX, minY, cols, rows, cells } = idx;
  const ci = Math.floor((p.x - minX) / cellSize);
  const cj = Math.floor((p.y - minY) / cellSize);
  // Farthest ring that can still contain grid cells, even for off-grid query points.
  const maxRing = Math.max(ci, cols - 1 - ci, cj, rows - 1 - cj);
  let best = Infinity;

  const scanCell = (x: number, y: number): void => {
    if (cells[y * cols + x].length === 0 || cellGapSq(idx, p, x, y) >= best * best) return;
    for (const i of cells[y * cols + x]) {
      const d = closestPointOnSegment(p, poly[i], poly[(i + 1) % poly.length]).dist;
      if (d < best) best = d;
    }
  };
  const scanRow = (y: number, x0: number, x1: number): void => {
    if (y < 0 || y >= rows) return;
    for (let x = Math.max(x0, 0), xe = Math.min(x1, cols - 1); x <= xe; x++) scanCell(x, y);
  };
  const scanCol = (x: number, y0: number, y1: number): void => {
    if (x < 0 || x >= cols) return;
    for (let y = Math.max(y0, 0), ye = Math.min(y1, rows - 1); y <= ye; y++) scanCell(x, y);
  };

  for (let r = ringReachingGrid(ci, cj, cols, rows); r <= maxRing; r++) {
    if (r === 0) {
      if (ci >= 0 && ci < cols && cj >= 0 && cj < rows) scanCell(ci, cj);
    } else {
      scanRow(cj - r, ci - r, ci + r);
      scanRow(cj + r, ci - r, ci + r);
      scanCol(ci - r, cj - r + 1, cj + r - 1);
      scanCol(ci + r, cj - r + 1, cj + r - 1);
    }
    if (best <= r * cellSize) break;
  }
  return best;
}

/**
 * Like {@link distPointToPolylineIndexed}, but also returns the closest point
 * itself — needed when the direction to the loop (not just the distance) matters,
 * e.g. sampling the arch surface's slope in the fluting channel's transverse
 * direction. Same outward ring scan and early-out bound.
 */
export function closestPointToPolylineIndexed(p: Pt, idx: PolylineIndex): { dist: number; point: Pt; index: number } {
  const { poly, cellSize, minX, minY, cols, rows, cells } = idx;
  const ci = Math.floor((p.x - minX) / cellSize);
  const cj = Math.floor((p.y - minY) / cellSize);
  const maxRing = Math.max(ci, cols - 1 - ci, cj, rows - 1 - cj);
  let best = Infinity;
  let bestPt: Pt = poly[0] ?? p;
  let bestIndex = 0;

  const scanCell = (x: number, y: number): void => {
    if (cells[y * cols + x].length === 0 || cellGapSq(idx, p, x, y) >= best * best) return;
    for (const i of cells[y * cols + x]) {
      const r = closestPointOnSegment(p, poly[i], poly[(i + 1) % poly.length]);
      if (r.dist < best) { best = r.dist; bestPt = r.point; bestIndex = i; }
    }
  };
  const scanRow = (y: number, x0: number, x1: number): void => {
    if (y < 0 || y >= rows) return;
    for (let x = Math.max(x0, 0), xe = Math.min(x1, cols - 1); x <= xe; x++) scanCell(x, y);
  };
  const scanCol = (x: number, y0: number, y1: number): void => {
    if (x < 0 || x >= cols) return;
    for (let y = Math.max(y0, 0), ye = Math.min(y1, rows - 1); y <= ye; y++) scanCell(x, y);
  };

  for (let r = ringReachingGrid(ci, cj, cols, rows); r <= maxRing; r++) {
    if (r === 0) {
      if (ci >= 0 && ci < cols && cj >= 0 && cj < rows) scanCell(ci, cj);
    } else {
      scanRow(cj - r, ci - r, ci + r);
      scanRow(cj + r, ci - r, ci + r);
      scanCol(ci - r, cj - r + 1, cj + r - 1);
      scanCol(ci + r, cj - r + 1, cj + r - 1);
    }
    if (best <= r * cellSize) break;
  }
  return { dist: best, point: bestPt, index: bestIndex };
}

/** Running length along an open polyline: `cum[i]` is how far poly[i] is from poly[0]. */
export function polylineCumulativeLengths(poly: Pt[]): number[] {
  const cum = [0];
  for (let i = 1; i < poly.length; i++) cum.push(cum[i - 1] + Math.hypot(poly[i].x - poly[i - 1].x, poly[i].y - poly[i - 1].y));
  return cum;
}

/** The nearest point of an open polyline to `p`, given as its length along the polyline. */
export function projectOntoPolyline(p: Pt, poly: Pt[], cum: number[]): { s: number; dist: number } {
  let best = { s: 0, dist: poly.length ? Math.hypot(p.x - poly[0].x, p.y - poly[0].y) : Infinity };
  for (let i = 0; i < poly.length - 1; i++) {
    const r = closestPointOnSegment(p, poly[i], poly[i + 1]);
    if (r.dist < best.dist) {
      best = { s: cum[i] + Math.hypot(r.point.x - poly[i].x, r.point.y - poly[i].y), dist: r.dist };
    }
  }
  return best;
}

/** The run of an open polyline from `a` to `b` along it, both clamped: the point at `a`, the vertices between, the point at `b`. */
export function polylineSlice(poly: Pt[], cum: number[], a: number, b: number): Pt[] {
  const total = cum[cum.length - 1];
  const lo = clamp(a, 0, total), hi = clamp(b, 0, total);
  const out = [pointAtPolylineLength(poly, cum, lo)];
  for (let i = 0; i < poly.length; i++) if (cum[i] > lo && cum[i] < hi) out.push(poly[i]);
  out.push(pointAtPolylineLength(poly, cum, hi));
  return out;
}

/** The point `s` along an open polyline, clamped to its ends. */
export function pointAtPolylineLength(poly: Pt[], cum: number[], s: number): Pt {
  const total = cum[cum.length - 1];
  const t = clamp(s, 0, total);
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= t) lo = mid; else hi = mid;
  }
  const span = cum[hi] - cum[lo];
  const f = span > 0 ? (t - cum[lo]) / span : 0;
  return { x: poly[lo].x + (poly[hi].x - poly[lo].x) * f, y: poly[lo].y + (poly[hi].y - poly[lo].y) * f };
}

// the curve's direction at each sample, off the samples either side, set against the way to `p`
// by `measure` — whose sign changes then mark where the two line up the way that was asked for
function samplesAgainstPoint(p: Pt, poly: Pt[], measure: (vx: number, vy: number, dx: number, dy: number) => number): number[] {
  const n = poly.length, out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const q = poly[i], a = poly[Math.max(0, i - 1)], b = poly[Math.min(n - 1, i + 1)];
    out[i] = measure(q.x - p.x, q.y - p.y, b.x - a.x, b.y - a.y);
  }
  return out;
}

/**
 * Where a line from `p` just touches a sampled curve: the places the curve's own direction lines
 * up with the way back to `p`, found as sign changes of their cross product and placed between
 * the two samples by interpolating it. A point on the curve itself isn't reported — the cross
 * product only touches zero there, it doesn't change sign.
 */
export function tangentPointsFromPointToPolyline(p: Pt, poly: Pt[]): Pt[] {
  if (poly.length < 3) return [];
  return signChanges(poly, samplesAgainstPoint(p, poly, (vx, vy, dx, dy) => vx * dy - vy * dx));
}

/**
 * Where a line from `p` meets a sampled curve square: the same search as the tangent one, on the
 * dot product instead. Not a per-segment projection test — seen from near its centre of
 * curvature, a whole run of a curve's segments would each pass that, the true foot among them.
 * Needs samples close together along straight stretches too, so a corner's chord doesn't stand in
 * for the edges either side of it.
 */
export function perpendicularFeetOnPolyline(p: Pt, poly: Pt[]): Pt[] {
  if (poly.length < 3) return [];
  return signChanges(poly, samplesAgainstPoint(p, poly, (vx, vy, dx, dy) => vx * dx + vy * dy));
}

function signChanges(poly: Pt[], f: number[]): Pt[] {
  const n = poly.length;
  const out: Pt[] = [];
  for (let i = 0; i < n - 1; i++) {
    if (f[i] === 0) continue;
    // a zero on a sample only counts if the sign really changes across it
    if (f[i + 1] === 0) {
      if (i + 2 < n && f[i + 2] !== 0 && Math.sign(f[i + 2]) !== Math.sign(f[i])) out.push(poly[i + 1]);
      continue;
    }
    if (Math.sign(f[i]) === Math.sign(f[i + 1])) continue;
    const t = f[i] / (f[i] - f[i + 1]);
    out.push({ x: poly[i].x + (poly[i + 1].x - poly[i].x) * t, y: poly[i].y + (poly[i + 1].y - poly[i].y) * t });
  }
  return out;
}

/** The stretch of an open polyline from length `a` to length `b`, walked in that order — so
 * `b < a` comes back reversed. */
export function slicePolyline(poly: Pt[], cum: number[], a: number, b: number): Pt[] {
  const lo = Math.min(a, b), hi = Math.max(a, b);
  const out = [pointAtPolylineLength(poly, cum, lo)];
  for (let i = 0; i < poly.length; i++) {
    if (cum[i] > lo && cum[i] < hi) out.push(poly[i]);
  }
  out.push(pointAtPolylineLength(poly, cum, hi));
  return b < a ? out.reverse() : out;
}

// ===== Cubic spans =====
// A curve drawn as cubic Béziers end to end, each [from, c1, c2, to]. Built as the Hermite span of
// a function between two of its points, so a curve that is a cubic in its own parameter comes back
// exactly, and one that isn't is fair and passes through its ends on their tangents. A run of spans
// is walked by t, rising by one a span.

export type CubicSpan = [Pt3D, Pt3D, Pt3D, Pt3D];

// f from a to b as one cubic, leaving and arriving along f's own tangents, each read from points a
// hair inside the span and carried out to the end: a corner at either end is taken from the side
// the span lies on, and a step there costs only the end point
export function calcHermiteSpan(f: (s: number) => Pt3D, a: number, b: number): CubicSpan {
  const h = (b - a) * 1e-5;
  const from = f(a), to = f(b);
  const [a1, a2, a3] = [f(a + h), f(a + 2 * h), f(a + 3 * h)];
  const [b1, b2, b3] = [f(b - h), f(b - 2 * h), f(b - 3 * h)];
  // the differences stand 1.5 and 2.5 steps in; the tangent at the end is the line through them
  const k = (b - a) / 3 / h;
  const lead = (p1: number, p2: number, p3: number) => (2.5 * (p2 - p1) - 1.5 * (p3 - p2)) * k;
  return [
    from,
    new Pt3D(from.x + lead(a1.x, a2.x, a3.x), from.y + lead(a1.y, a2.y, a3.y), from.z + lead(a1.z, a2.z, a3.z)),
    new Pt3D(to.x + lead(b1.x, b2.x, b3.x), to.y + lead(b1.y, b2.y, b3.y), to.z + lead(b1.z, b2.z, b3.z)),
    to,
  ];
}

// f from a to b as Hermite spans, each halved until it keeps within tolMm of f at its quarters
export function calcFittedSpans(f: (s: number) => Pt3D, a: number, b: number, tolMm: number, maxDepth = 8): CubicSpan[] {
  const span = calcHermiteSpan(f, a, b);
  const strays = [0.25, 0.5, 0.75].some(u => {
    const on = f(a + (b - a) * u), got = cubicPointAt(span, u);
    return Math.hypot(on.x - got.x, on.y - got.y, on.z - got.z) > tolMm;
  });
  if (!strays || maxDepth <= 0) return [span];
  const mid = (a + b) / 2;
  return [...calcFittedSpans(f, a, mid, tolMm, maxDepth - 1), ...calcFittedSpans(f, mid, b, tolMm, maxDepth - 1)];
}

export function calcLineSpan(a: Pt3D, b: Pt3D): CubicSpan {
  return [a, new Pt3D(a.x + (b.x - a.x) / 3, a.y + (b.y - a.y) / 3, a.z + (b.z - a.z) / 3), new Pt3D(a.x + 2 * (b.x - a.x) / 3, a.y + 2 * (b.y - a.y) / 3, a.z + 2 * (b.z - a.z) / 3), b];
}

// a circle's arc counterclockwise from one angle to the other, a span to each quarter turn or less,
// in the plane z = 0
export function calcArcSpans(c: Circle, from: number, to: number): CubicSpan[] {
  const n = Math.max(1, Math.ceil(Math.abs(to - from) / TURN.quarter - 1e-9));
  const step = (to - from) / n;
  const k = 4 / 3 * Math.tan(step / 4) * c.r;
  return Array.from({ length: n }, (_, i) => {
    const a = from + step * i, b = a + step;
    return [
      new Pt3D(c.x + c.r * Math.cos(a), c.y + c.r * Math.sin(a), 0),
      new Pt3D(c.x + c.r * Math.cos(a) - k * Math.sin(a), c.y + c.r * Math.sin(a) + k * Math.cos(a), 0),
      new Pt3D(c.x + c.r * Math.cos(b) + k * Math.sin(b), c.y + c.r * Math.sin(b) - k * Math.cos(b), 0),
      new Pt3D(c.x + c.r * Math.cos(b), c.y + c.r * Math.sin(b), 0),
    ];
  });
}

export function cubicPointAt(span: CubicSpan, u: number): Pt3D {
  const v = 1 - u;
  const [w0, w1, w2, w3] = [v * v * v, 3 * v * v * u, 3 * v * u * u, u * u * u];
  const [p0, p1, p2, p3] = span;
  return new Pt3D(w0 * p0.x + w1 * p1.x + w2 * p2.x + w3 * p3.x, w0 * p0.y + w1 * p1.y + w2 * p2.y + w3 * p3.y, w0 * p0.z + w1 * p1.z + w2 * p2.z + w3 * p3.z);
}

// the span between u0 and u1 as a cubic of its own, the same curve
export function sliceCubic(span: CubicSpan, u0: number, u1: number): CubicSpan {
  const split = ([p0, p1, p2, p3]: CubicSpan, u: number): [CubicSpan, CubicSpan] => {
    const ab = lerpPt3D(p0, p1, u), bc = lerpPt3D(p1, p2, u), cd = lerpPt3D(p2, p3, u);
    const abc = lerpPt3D(ab, bc, u), bcd = lerpPt3D(bc, cd, u);
    const mid = lerpPt3D(abc, bcd, u);
    return [[p0, ab, abc, mid], [mid, bcd, cd, p3]];
  };
  const head = u1 < 1 ? split(span, u1)[0] : span;
  return u0 > 0 && u1 > 1e-12 ? split(head, u0 / u1)[1] : head;
}

function lerpPt3D(a: Pt3D, b: Pt3D, t: number): Pt3D {
  return new Pt3D(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
}

export function spansPointAt(spans: CubicSpan[], t: number): Pt3D {
  const i = clamp(Math.floor(t), 0, spans.length - 1);
  return cubicPointAt(spans[i], t - i);
}

// the run between t = a and t = b, each span it crosses cut to it
export function sliceSpans(spans: CubicSpan[], a: number, b: number): CubicSpan[] {
  const out: CubicSpan[] = [];
  for (let i = Math.max(Math.floor(a), 0); i < Math.min(Math.ceil(b), spans.length); i++) {
    const u0 = Math.max(a - i, 0), u1 = Math.min(b - i, 1);
    if (u1 - u0 > 1e-12) out.push(sliceCubic(spans[i], u0, u1));
  }
  return out;
}

// where spans that only rise or only fall first pass height y, as t, or null where they never do
export function spansParamAtY(spans: CubicSpan[], y: number): number | null {
  for (let i = 0; i < spans.length; i++) {
    const ya = spans[i][0].y, yb = spans[i][3].y;
    if (ya === yb || (ya - y) * (yb - y) > 0) continue;
    let lo = 0, hi = 1;
    for (let k = 0; k < 50; k++) {
      const mid = (lo + hi) / 2;
      if ((cubicPointAt(spans[i], mid).y < y) === (yb > ya)) lo = mid; else hi = mid;
    }
    return i + (lo + hi) / 2;
  }
  return null;
}

export function spansPointAtY(spans: CubicSpan[], y: number): Pt3D | null {
  const t = spansParamAtY(spans, y);
  return t === null ? null : spansPointAt(spans, t);
}

// the part of spans that only rise or only fall at or above height y, or at or below it
export function clipSpansAtY(spans: CubicSpan[], y: number, keep: 'above' | 'below'): CubicSpan[] {
  if (!spans.length) return [];
  const first = spans[0][0].y;
  const rising = spans[spans.length - 1][3].y > first;
  const t = spansParamAtY(spans, y);
  if (t === null) return (keep === 'above' ? first >= y : first <= y) ? spans : [];
  return (keep === 'below') === rising ? sliceSpans(spans, 0, t) : sliceSpans(spans, t, spans.length);
}

// where a closed polyline crosses the line y = const, the x of each crossing sorted ascending.
// Half-open on each edge, so a vertex exactly on the line counts once. With `closed` off the
// polyline is a run, its last point not joined back to its first
export function polylineCrossingsAtY(poly: Pt[], y: number, closed = true): number[] {
  const xs: number[] = [];
  for (let i = 0; i < poly.length - (closed ? 0 : 1); i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    if ((a.y <= y) !== (b.y <= y)) xs.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x));
  }
  return xs.sort((m, n) => m - n);
}

// half width of the run of a loop that x = 0 sits in, bounded by the crossings either side of it.
// Where the outline turns a corner it runs nearly flat and a line clips it more than once, leaving
// a sliver out at the tip that isn't part of the run across the middle. With every crossing on one
// side, the furthest
export function calcHalfChord(xs: number[]): number | null {
  if (!xs.length) return null;
  const right = xs.find(x => x >= 0);
  const left = xs.filter(x => x <= 0).pop();
  return right === undefined || left === undefined ? Math.max(Math.abs(xs[0]), Math.abs(xs[xs.length - 1])) : Math.max(-left, right);
}

// whether x lies inside a loop, by the parity of the crossings past it
export function isInsideCrossings(x: number, xs: number[]): boolean {
  let count = 0;
  for (const c of xs) if (c > x) count++;
  return count % 2 === 1;
}

// inside or on the loop: a corner whose tip hooks back past its flank still counts its tip
export function isOnOrInsideCrossings(x: number, xs: number[]): boolean {
  for (const c of xs) if (Math.abs(c - x) <= 1e-9) return true;
  return isInsideCrossings(x, xs);
}

// an outline as the pieces it was drawn from, in no order: arcs the short way round, as pathFromArc
// draws them, straights, and cubics. What's read off it is exact, where a sampled polyline cuts
// every curve across its chords
export interface OutlinePieces {
  arcs: Arc[];
  lines: [Pt, Pt][];
  cubics: [Pt, Pt, Pt, Pt][];
}

// where the line y = const crosses an outline, the x of each crossing sorted ascending. Each piece
// is cut where it turns back in y, and each run between counted as polylineCrossingsAtY counts an
// edge, half-open on its ends: a joint on the line counts once, and a piece only touching the line
// counts twice or not at all, so the crossings still pair off inside from outside
export function outlineCrossingsAtY(o: OutlinePieces, y: number): number[] {
  let xs: number[] = [];
  for (let [a, b] of o.lines) {
    if ((a.y <= y) !== (b.y <= y)) xs.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x));
  }
  for (let arc of o.arcs) {
    // the drawn span, counterclockwise from `from`, cut at its top and bottom: each run between
    // keeps to one side of the centre, rising or falling
    let sweep = normalizeRadians(arc.end - arc.start);
    let from = sweep <= TURN.half ? arc.start : arc.end;
    let span = sweep <= TURN.half ? sweep : TURN.full - sweep;
    let cuts = [0, span];
    for (let turn of [TURN.quarter, -TURN.quarter]) {
      let at = normalizeRadians(turn - from);
      if (at > 0 && at < span) cuts.push(at);
    }
    cuts.sort((m, n) => m - n);
    for (let i = 0; i + 1 < cuts.length; i++) {
      let y0 = arc.y + arc.r * Math.sin(from + cuts[i]);
      let y1 = arc.y + arc.r * Math.sin(from + cuts[i + 1]);
      if ((y0 <= y) === (y1 <= y)) continue;
      let side = Math.sign(Math.cos(from + (cuts[i] + cuts[i + 1]) / 2));
      let v = clamp((y - arc.y) / arc.r, -1, 1);
      xs.push(arc.x + side * arc.r * Math.sqrt(1 - v * v));
    }
  }
  for (let [a, c1, c2, b] of o.cubics) {
    // the cubic's height is a cubic in t, turning where its derivative's quadratic is 0
    let qa = -a.y + 3 * c1.y - 3 * c2.y + b.y;
    let qb = 2 * (a.y - 2 * c1.y + c2.y);
    let qc = c1.y - a.y;
    let turns = Math.abs(qa) > 1e-12
      ? (qb * qb - 4 * qa * qc >= 0 ? [(-qb - Math.sqrt(qb * qb - 4 * qa * qc)) / (2 * qa), (-qb + Math.sqrt(qb * qb - 4 * qa * qc)) / (2 * qa)] : [])
      : Math.abs(qb) > 1e-12 ? [-qc / qb] : [];
    let cuts = [0, ...turns.filter(t => t > 0 && t < 1).sort((m, n) => m - n), 1];
    for (let i = 0; i + 1 < cuts.length; i++) {
      let below = cubicBezierPoint(a, c1, c2, b, cuts[i]).y <= y;
      if (below === (cubicBezierPoint(a, c1, c2, b, cuts[i + 1]).y <= y)) continue;
      let lo = cuts[i], hi = cuts[i + 1];
      for (let k = 0; k < 50; k++) {
        let mid = (lo + hi) / 2;
        if ((cubicBezierPoint(a, c1, c2, b, mid).y <= y) === below) lo = mid; else hi = mid;
      }
      xs.push(cubicBezierPoint(a, c1, c2, b, (lo + hi) / 2).x);
    }
  }
  return xs.sort((m, n) => m - n);
}

// how far a point lies from the nearest piece of an outline: exact on arcs and straights, and on a
// cubic sampled, then narrowed onto its nearest point. An arc is passed over where its whole
// circle lies no nearer than the best so far
export function outlineDistanceAt(o: OutlinePieces, pt: Pt): number {
  let best = Infinity;
  for (let [a, b] of o.lines) best = Math.min(best, closestPointOnSegment(pt, a, b).dist);
  for (let arc of o.arcs) {
    let toCircle = Math.abs(Math.hypot(pt.x - arc.x, pt.y - arc.y) - arc.r);
    if (toCircle >= best) continue;
    if (angleOnDrawnArc(arc, Math.atan2(pt.y - arc.y, pt.x - arc.x))) best = toCircle;
    else best = Math.min(best, Math.hypot(pt.x - arc.x - arc.r * Math.cos(arc.start), pt.y - arc.y - arc.r * Math.sin(arc.start)), Math.hypot(pt.x - arc.x - arc.r * Math.cos(arc.end), pt.y - arc.y - arc.r * Math.sin(arc.end)));
  }
  for (let [a, c1, c2, b] of o.cubics) {
    let samples = 24;
    let nearest = 0, nearestD = Infinity;
    for (let i = 0; i <= samples; i++) {
      let q = cubicBezierPoint(a, c1, c2, b, i / samples);
      let d = Math.hypot(q.x - pt.x, q.y - pt.y);
      if (d < nearestD) { nearestD = d; nearest = i; }
    }
    // golden section either side of the nearest sample
    let lo = Math.max(0, nearest - 1) / samples, hi = Math.min(samples, nearest + 1) / samples;
    let g = (Math.sqrt(5) - 1) / 2;
    for (let k = 0; k < 40; k++) {
      let m1 = hi - g * (hi - lo), m2 = lo + g * (hi - lo);
      let q1 = cubicBezierPoint(a, c1, c2, b, m1), q2 = cubicBezierPoint(a, c1, c2, b, m2);
      if (Math.hypot(q1.x - pt.x, q1.y - pt.y) < Math.hypot(q2.x - pt.x, q2.y - pt.y)) hi = m2; else lo = m1;
    }
    let q = cubicBezierPoint(a, c1, c2, b, (lo + hi) / 2);
    best = Math.min(best, nearestD, Math.hypot(q.x - pt.x, q.y - pt.y));
  }
  return best;
}

// the box holding an outline, exact: each arc reaches furthest at its ends or where its drawn span
// passes due right, up, left or down of its centre, and each straight at its ends. Arcs read the
// short way round, as the outline draws them, where arcsBounds reads them counterclockwise
export function outlineBounds(o: OutlinePieces): { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number } {
  let reach = o.lines.flat();
  for (let arc of o.arcs) {
    reach.push(pointOnCircle(arc, arc.start), pointOnCircle(arc, arc.end));
    for (let angle of [0, TURN.quarter, TURN.half, -TURN.quarter]) if (angleOnDrawnArc(arc, angle)) reach.push(pointOnCircle(arc, angle));
  }
  for (let [a, c1, c2, b] of o.cubics) {
    reach.push(a, b);
    // where each axis turns: its derivative's quadratic at 0
    for (let k of ['x', 'y'] as const) {
      let qa = -a[k] + 3 * c1[k] - 3 * c2[k] + b[k];
      let qb = 2 * (a[k] - 2 * c1[k] + c2[k]);
      let qc = c1[k] - a[k];
      let disc = qb * qb - 4 * qa * qc;
      let turns = Math.abs(qa) > 1e-12
        ? (disc >= 0 ? [(-qb - Math.sqrt(disc)) / (2 * qa), (-qb + Math.sqrt(disc)) / (2 * qa)] : [])
        : Math.abs(qb) > 1e-12 ? [-qc / qb] : [];
      for (let t of turns) if (t > 0 && t < 1) reach.push(cubicBezierPoint(a, c1, c2, b, t));
    }
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let pt of reach) {
    minX = Math.min(minX, pt.x); maxX = Math.max(maxX, pt.x);
    minY = Math.min(minY, pt.y); maxY = Math.max(maxY, pt.y);
  }
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

// the graph of f from x0 to x1 as a polyline, halved where a chord's middle strays more than tolMm
// off the curve, so the points crowd where it bends and thin where it runs straight. It starts in
// pieces no longer than maxStepMm, so a bump narrower than that can't hide under a chord that
// happens to meet it at the middle
export function calcGraphSamples(f: (x: number) => number, x0: number, x1: number, tolMm: number, maxStepMm: number, maxDepth = 12): Pt[] {
  let pts = [new Pt(x0, f(x0))];
  let halve = (a: Pt, b: Pt, depth: number): void => {
    let mid = new Pt((a.x + b.x) / 2, f((a.x + b.x) / 2));
    if (depth < maxDepth && Math.abs(mid.y - (a.y + b.y) / 2) > tolMm) {
      halve(a, mid, depth + 1);
      halve(mid, b, depth + 1);
    } else pts.push(b);
  };
  let n = Math.max(1, Math.ceil((x1 - x0) / maxStepMm));
  for (let i = 1; i <= n; i++) {
    let x = i === n ? x1 : x0 + (x1 - x0) * i / n;
    halve(pts[pts.length - 1], new Pt(x, f(x)), 0);
  }
  return pts;
}

// ===== Surface development =====
// A flat template laid over a curved surface, as a card is: its spine runs along y and the card
// bends across it, so a point's template coordinates are its surface length along the spine and
// then across the section at its own height. Exact on a cylinder; on a dome the two routes to a
// point disagree by second order in the patch's size over the surface's radii, a few tenths of a
// millimetre across an f-hole. zAt returning null is off the surface, read as level with the last
// height found.

// surface length of the plan segment a→b, the heights read off zAt every stepMm, or at `steps`
// even steps whatever its length: a count that holds still as b moves keeps the length smooth in b
export function liftedLength(zAt: (x: number, y: number) => number | null, a: Pt, b: Pt, stepMm = 0.25, steps?: number): number {
  const plan = Math.hypot(b.x - a.x, b.y - a.y);
  const n = steps ?? Math.max(1, Math.ceil(plan / stepMm));
  let len = 0, prevZ = zAt(a.x, a.y) ?? 0;
  for (let i = 1; i <= n; i++) {
    const z = zAt(a.x + (b.x - a.x) * i / n, a.y + (b.y - a.y) * i / n) ?? prevZ;
    len += Math.hypot(plan / n, z - prevZ);
    prevZ = z;
  }
  return len;
}

// the development as a map from plan to card over a patch: the card bent over the surface along
// the spine x = spine.x, `spine` mapping to itself and every other point sitting its surface
// distances along and across from it, signed as in plan. The spine is walked once over the patch's
// height and each point reads its distance along off it; across, every point takes the same count
// of steps out from the spine, so the map is smooth and a curve carried through it keeps tangents
// that can be read off it
export function buildSurfaceDevelopment(
  zAt: (x: number, y: number) => number | null, reach: { minX: number; maxX: number; minY: number; maxY: number }, spine: Pt, stepMm = 0.25,
): (pt: Pt) => Pt {
  const y0 = Math.min(reach.minY, spine.y), y1 = Math.max(reach.maxY, spine.y);
  const across = Math.max(1, Math.ceil(Math.max(Math.abs(reach.minX - spine.x), Math.abs(reach.maxX - spine.x)) / stepMm));
  const n = Math.max(1, Math.ceil((y1 - y0) / stepMm));
  const cum = [0];
  let prevZ = zAt(spine.x, y0) ?? 0;
  for (let i = 1; i <= n; i++) {
    const z = zAt(spine.x, y0 + (y1 - y0) * i / n) ?? prevZ;
    cum.push(cum[i - 1] + Math.hypot((y1 - y0) / n, z - prevZ));
    prevZ = z;
  }
  const along = (y: number): number => {
    const f = y1 > y0 ? (y - y0) / (y1 - y0) * n : 0;
    const i = clamp(Math.floor(f), 0, n - 1);
    return cum[i] + (cum[i + 1] - cum[i]) * (f - i);
  };
  const v0 = along(spine.y);
  return pt => {
    const foot = new Pt(spine.x, pt.y);
    const u = Math.sign(pt.x - spine.x) * liftedLength(zAt, foot, pt, stepMm, across);
    return new Pt(spine.x + u, spine.y + along(pt.y) - v0);
  };
}

// The fair curve a thin even strip takes bent through pins, as cubic Bézier spans [from, c1, c2, to].
// A spline parametrised by length along the strip with free ends (no bend past the end pins),
// or wrapped round for a loop. Each pass re-fits against the length the last pass actually ran
// between pins, which moves it off the chord-length first guess towards the strip's own shape.
export function battenBeziers(pins: Pt[], closed: boolean): [Pt, Pt, Pt, Pt][] {
  const pts = pins.filter((p, i) => i === 0 || Math.hypot(p.x - pins[i - 1].x, p.y - pins[i - 1].y) > 1e-9);
  if (closed && pts.length > 1 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 1e-9) pts.pop();
  if (pts.length < 2) return [];
  const loop = closed && pts.length >= 3;
  const spans = loop ? pts.length : pts.length - 1;
  const knot = (i: number) => pts[i % pts.length];
  if (spans === 1) {
    const [a, b] = pts;
    return [[a, { x: a.x + (b.x - a.x) / 3, y: a.y + (b.y - a.y) / 3 }, { x: a.x + 2 * (b.x - a.x) / 3, y: a.y + 2 * (b.y - a.y) / 3 }, b]];
  }

  const slopes = (h: number[], values: number[]): number[] => {
    const delta = h.map((hi, i) => (values[(i + 1) % values.length] - values[i]) / hi);
    if (!loop) return naturalSplineSlopes(h, delta);
    const n = values.length;
    const rows = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    const rhs = new Array<number>(n).fill(0);
    for (let i = 0; i < n; i++) {
      const prev = (i + n - 1) % n;
      rows[i][prev] += 1 / h[prev];
      rows[i][i] += 2 * (1 / h[prev] + 1 / h[i]);
      rows[i][(i + 1) % n] += 1 / h[i];
      rhs[i] = 3 * (delta[prev] / h[prev] + delta[i] / h[i]);
    }
    return solveDense(rows, rhs) ?? new Array<number>(n).fill(0);
  };

  let h = Array.from({ length: spans }, (_, i) => Math.hypot(knot(i + 1).x - knot(i).x, knot(i + 1).y - knot(i).y));
  let beziers: [Pt, Pt, Pt, Pt][] = [];
  for (let pass = 0; pass < 4; pass++) {
    const mx = slopes(h, pts.map(p => p.x)), my = slopes(h, pts.map(p => p.y));
    beziers = h.map((hi, i) => {
      const j = (i + 1) % pts.length;
      const a = knot(i), b = knot(i + 1);
      return [a, { x: a.x + mx[i] * hi / 3, y: a.y + my[i] * hi / 3 }, { x: b.x - mx[j] * hi / 3, y: b.y - my[j] * hi / 3 }, b];
    });
    h = beziers.map(([a, c1, c2, b]) => {
      let len = 0, prev = a;
      for (let k = 1; k <= 16; k++) {
        const p = cubicBezierPoint(a, c1, c2, b, k / 16);
        len += Math.hypot(p.x - prev.x, p.y - prev.y);
        prev = p;
      }
      return len;
    });
  }
  return beziers;
}

/** Piecewise cubic Hermite through `zs` with knot slopes `m` — the shared tail of both splines below. */
export function hermiteEvaluator(
  ys: number[], zs: number[], h: number[], m: number[],
): (y: number) => number {
  const n = ys.length - 1;
  return (y: number): number => {
    let i = 0;
    while (i < n - 1 && ys[i + 1] <= y) i++;
    const hi = h[i];
    const t  = (y - ys[i]) / hi;
    const t2 = t * t;
    const t3 = t2 * t;
    // Cubic Hermite basis on the unit interval.
    return (2 * t3 - 3 * t2 + 1) * zs[i]
         + (t3 - 2 * t2 + t) * hi * m[i]
         + (-2 * t3 + 3 * t2) * zs[i + 1]
         + (t3 - t2) * hi * m[i + 1];
  };
}

/**
 * Knot slopes of the natural cubic spline through the data — the C² choice, the
 * unfiltered half of {@link makeMonotoneSpline}. Takes the interval widths `h`
 * and secants `delta` the caller already computed.
 *
 * Enforcing C² across every knot gives one linear equation per knot, closed at
 * the two ends by the natural condition z''= 0. In slope form that system is
 * tridiagonal and strictly diagonally dominant, so the Thomas algorithm solves
 * it in one forward sweep and one back-substitution with no pivoting.
 */
export function naturalSplineSlopes(h: number[], delta: number[]): number[] {
  const n = h.length;
  const sub  = new Array<number>(n + 1).fill(0); // below the diagonal
  const diag = new Array<number>(n + 1).fill(0);
  const sup  = new Array<number>(n + 1).fill(0); // above the diagonal
  const rhs  = new Array<number>(n + 1).fill(0);

  // Natural end: 2·m₀ + m₁ = 3·δ₀, and its mirror at the far end.
  diag[0] = 2 / h[0];   sup[0] = 1 / h[0];   rhs[0] = 3 * delta[0] / h[0];
  for (let i = 1; i < n; i++) {
    sub[i]  = 1 / h[i - 1];
    diag[i] = 2 * (1 / h[i - 1] + 1 / h[i]);
    sup[i]  = 1 / h[i];
    rhs[i]  = 3 * (delta[i - 1] / h[i - 1] + delta[i] / h[i]);
  }
  sub[n] = 1 / h[n - 1];   diag[n] = 2 / h[n - 1];   rhs[n] = 3 * delta[n - 1] / h[n - 1];

  for (let i = 1; i <= n; i++) {
    const w = sub[i] / diag[i - 1];
    diag[i] -= w * sup[i - 1];
    rhs[i]  -= w * rhs[i - 1];
  }
  const m = new Array<number>(n + 1).fill(0);
  m[n] = rhs[n] / diag[n];
  for (let i = n - 1; i >= 0; i--) m[i] = (rhs[i] - sup[i] * m[i + 1]) / diag[i];
  return m;
}

/**
 * Hyman's monotonicity filter: clips each slope to the largest magnitude that
 * still keeps its two adjoining segments monotone, and to zero at a local
 * extremum (where the secants change sign, or either one is flat).
 *
 * The bound is Fritsch–Carlson's sufficient condition — with every slope held to
 * 3·min(|δₗ|, |δᵣ|), both ends of any segment sit within 3·|δ| of it, which is
 * what rules out an interior overshoot. Slopes already inside the bound pass
 * through untouched, so a curve whose natural fit never overshot keeps its full
 * C² continuity; only the knots that would have rung are dropped to C¹.
 */
export function hymanFilterSlopes(m: number[], h: number[], delta: number[]): number[] {
  const n = h.length;
  const out = m.slice();
  for (let i = 0; i <= n; i++) {
    // The ends have one secant, so it stands in for both — matching the interior
    // rule's behaviour of clipping to 3× the only secant that constrains it.
    const dL = delta[i > 0 ? i - 1 : 0];
    const dR = delta[i < n ? i : n - 1];
    if (dL * dR <= 0) { out[i] = 0; continue; }
    const bound = 3 * Math.min(Math.abs(dL), Math.abs(dR));
    out[i] = Math.sign(dL) * Math.min(Math.abs(out[i]), bound);
    if (out[i] * dL <= 0) out[i] = 0;
  }
  return out;
}

/**
 * Gauss–Jordan with partial pivoting. Dense on purpose: the pinned-slope row
 * destroys the tridiagonal structure the natural spline enjoys, and a cross
 * arch carries a handful of knots, so the cubic cost is nothing next to the
 * clarity of not maintaining a special-cased banded solver.
 */
export function solveDense(rows: number[][], rhs: number[]): number[] | null {
  const n = rhs.length;
  const m = rows.map((r, i) => [...r, rhs[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
    }
    if (Math.abs(m[pivot][col]) < 1e-12) return null;
    [m[col], m[pivot]] = [m[pivot], m[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = m[r][col] / m[col][col];
      if (f === 0) continue;
      for (let k = col; k <= n; k++) m[r][k] -= f * m[col][k];
    }
  }
  return m.map((r, i) => r[n] / r[i]);
}

/**
 * The same curve *before* the monotonicity filter: a natural cubic spline, C²
 * at every knot rather than only where the filter left it alone.
 *
 * The filter is not free, and what it costs is exactly curvature continuity —
 * it buys the no-overshoot guarantee by clamping knot slopes, and a clamped
 * slope is a knot where the second derivative steps. On a flat graph that is
 * invisible. On a rendered surface it is a crease running along the locus of
 * that knot, because specular shading reads curvature, and it is why an
 * asymmetric cross arch shows a line down its ridge while a symmetric one does
 * not: with symmetric data the filter has nothing to clamp.
 *
 * The trade is real and the caller must be able to live with it. A natural
 * spline through steep or unevenly spaced data can rise above the knots it
 * passes through. Check the result against the knots before trusting it.
 */
export function makeNaturalSpline(ys: number[], zs: number[]): (y: number) => number {
  const n = ys.length - 1;
  if (n < 1) return () => zs[0] ?? 0;

  const h: number[]     = ys.slice(0, n).map((v, i) => ys[i + 1] - v);
  const delta: number[] = h.map((hi, i) => (zs[i + 1] - zs[i]) / hi);
  return hermiteEvaluator(ys, zs, h, naturalSplineSlopes(h, delta));
}

/**
 * 1-D shape-preserving cubic spline: given strictly-increasing `ys[]` and values
 * `zs[]`, returns z(y). Never overshoots the data, and is curvature-continuous
 * everywhere it can be.
 *
 * A plain natural cubic spline buys its C² continuity by rising above the knots
 * it passes through, turning three equal-height knots after a steep rise into a
 * hump-dip-hump ripple. Fritsch–Carlson (PCHIP) fixes that by deriving every
 * slope from the neighbouring secants, but only ever achieves C¹ — curvature
 * *steps* at each knot, which on a domed profile (a cross arch) reads as a
 * string of little bumps and dips no amount of control-point nudging removes.
 *
 * So: take the natural spline's C² slopes, then pass them through Hyman's
 * monotonicity filter (see {@link hymanFilterSlopes}). The filter only engages
 * where a natural spline would actually have overshot, so a flat run stays
 * genuinely flat and a dome comes out fully curvature-continuous.
 *
 * Reference: Hyman (1983), "Accurate Monotonicity Preserving Cubic Interpolation",
 * SIAM J. Sci. Stat. Comput. 4(4).
 */
export function makeMonotoneSpline(ys: number[], zs: number[]): (y: number) => number {
  const n = ys.length - 1;
  if (n < 1) return () => zs[0] ?? 0;

  const h: number[]     = ys.slice(0, n).map((v, i) => ys[i + 1] - v);
  const delta: number[] = h.map((hi, i) => (zs[i + 1] - zs[i]) / hi);
  return hermiteEvaluator(ys, zs, h, hymanFilterSlopes(naturalSplineSlopes(h, delta), h, delta));
}

/**
 * Cubic spline through the data, C² at *every* knot, with the slope at knot
 * `flat` pinned to zero — a curvature-continuous curve with a genuine smooth
 * extremum exactly where the caller asked for one.
 *
 * The two conditions fight over the same freedom, and understanding why is the
 * whole design. A cubic Hermite has one slope unknown per knot; C² at each
 * interior knot plus one condition per end uses every one of them. Adding
 * `m[flat] = 0` is one equation too many, which is exactly why
 * {@link makeMonotoneSpline} cannot have both: its filter pins the slope and
 * *drops* C² there, leaving a curvature step that a rendered surface shows as a
 * crease along that knot.
 *
 * The room is made by giving up one end condition instead. That keeps C²
 * everywhere and the pinned slope, and costs only the natural (z''= 0)
 * behaviour at one end — no discontinuity, since an end condition sets how the
 * curve leaves the data rather than joining two pieces of it.
 *
 * Which end, though, is a choice the data does not make, and choosing one would
 * make a symmetric problem come out asymmetric. So it is solved both ways and
 * averaged. Both solutions satisfy every C² equation and the pinned slope, and
 * those are linear, so the average satisfies them too — it differs only in
 * meeting the average of the two end conditions. Symmetric data therefore gives
 * a symmetric curve, and the centred case comes out bit-identical to the
 * monotone spline.
 *
 * No overshoot guarantee whatsoever: that is what the filter was buying. The
 * caller must check the result and fall back.
 *
 * Returns null when the data is too short to constrain (fewer than two
 * intervals) or the system is singular.
 */
export function makeC2SplineWithFlatKnot(
  ys: number[], zs: number[], flat: number,
): ((y: number) => number) | null {
  const n = ys.length - 1;
  if (n < 2 || flat <= 0 || flat >= n) return null;

  const h: number[] = ys.slice(0, n).map((v, i) => ys[i + 1] - v);
  const delta: number[] = h.map((hi, i) => (zs[i + 1] - zs[i]) / hi);

  // C² at every interior knot, the pinned slope, and one end condition.
  const solveWith = (naturalAtStart: boolean): number[] | null => {
    const rows: number[][] = [];
    const rhs: number[] = [];
    if (naturalAtStart) {
      const r = new Array<number>(n + 1).fill(0);
      r[0] = 2; r[1] = 1;
      rows.push(r); rhs.push(3 * delta[0]);
    }
    for (let i = 1; i < n; i++) {
      const r = new Array<number>(n + 1).fill(0);
      r[i - 1] = h[i];
      r[i] = 2 * (h[i - 1] + h[i]);
      r[i + 1] = h[i - 1];
      rows.push(r); rhs.push(3 * (h[i] * delta[i - 1] + h[i - 1] * delta[i]));
    }
    if (!naturalAtStart) {
      const r = new Array<number>(n + 1).fill(0);
      r[n - 1] = 1; r[n] = 2;
      rows.push(r); rhs.push(3 * delta[n - 1]);
    }
    const pin = new Array<number>(n + 1).fill(0);
    pin[flat] = 1;
    rows.push(pin); rhs.push(0);
    return solveDense(rows, rhs);
  };

  const a = solveWith(true);
  const b = solveWith(false);
  if (!a || !b) return null;
  const m = a.map((v, i) => (v + b[i]) / 2);
  if (m.some(v => !Number.isFinite(v))) return null;
  return hermiteEvaluator(ys, zs, h, m);
}

/** Where a ray from `from` heading `angle` first crosses a polyline, and the index of the vertex
 * that ends the segment it crosses. Null when it never does. */
export function rayPolylineIntersection(from: Pt, angle: number, polyline: Pt[]): { point: Pt; index: number } | null {
  const dx = Math.cos(angle), dy = Math.sin(angle);
  let nearest = Infinity;
  let hit: { point: Pt; index: number } | null = null;
  for (let i = 1; i < polyline.length; i++) {
    const a = polyline[i - 1], b = polyline[i];
    const ex = b.x - a.x, ey = b.y - a.y;
    const cross = dx * ey - dy * ex;
    if (Math.abs(cross) < 1e-12) continue;
    const alongRay = ((a.x - from.x) * ey - (a.y - from.y) * ex) / cross;
    const alongSegment = ((a.x - from.x) * dy - (a.y - from.y) * dx) / cross;
    if (alongRay <= 0 || alongRay >= nearest || alongSegment < 0 || alongSegment > 1) continue;
    nearest = alongRay;
    hit = { point: { x: from.x + dx * alongRay, y: from.y + dy * alongRay }, index: i };
  }
  return hit;
}

// ===== Oblique projection =====

// an orthographic view of x, y, z points rotated about `yPivot` on the y axis, Z then X then Y, the
// three matrices pre-multiplied into two rows so a point costs six multiplies. At zero rotation it is
// the plan view. zAmp is folded into the matrix so the three rotations stay geometrically coherent
export function buildProjection(
  yOffset: number, yPivot: number,
  rotXDeg: number, rotYDeg: number, rotZDeg: number,
  zAmp = 1, xOffset = 0,
): (x: number, y: number, z: number) => [number, number] {
  const rx = rotXDeg * TURN.degree, ry = rotYDeg * TURN.degree, rz = rotZDeg * TURN.degree;
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);

  // rows 0 and 1 of Ry * Rx * Rz; row 2 is depth and drops out of an orthographic view
  const m00 =  cy * cz + sy * sz * sx;
  const m01 = -cy * sz + sy * cz * sx;
  const m02 =  sy * cx * zAmp;
  const m10 =  sz * cx;
  const m11 =  cz * cx;
  const m12 = -sx * zAmp;

  const yCenter = yOffset + yPivot;

  return (x: number, y: number, z: number): [number, number] => {
    const py = y - yPivot;
    return [
      xOffset + m00 * x + m01 * py + m02 * z,
      yCenter + m10 * x + m11 * py + m12 * z,
    ];
  };
}

// the box holding every arc and point given. An arc reaches furthest out at one of its ends, or
// where its sweep passes due right, up, left or down of its centre, so each arc offers at most six
// candidates and the box is exact however many arcs there are. Arcs read counterclockwise from
// start to end, as arcReach reads them. A straight between two arcs' ends is held by them; one with
// a free end passes that end in `points`
export function arcsBounds(arcs: Arc[], points: Pt[] = []): { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number } {
  let reach = [...points];
  for (let arc of arcs) {
    reach.push(pointOnCircle(arc, arc.start), pointOnCircle(arc, arc.end));
    for (let angle of [0, TURN.quarter, TURN.half, -TURN.quarter]) if (angleWithinSweep(angle, arc.start, arc.end)) reach.push(pointOnCircle(arc, angle));
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let pt of reach) {
    minX = Math.min(minX, pt.x); maxX = Math.max(maxX, pt.x);
    minY = Math.min(minY, pt.y); maxY = Math.max(maxY, pt.y);
  }
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

// the bounding box of 3D points through a projection, in the projection's own coordinates
export function projectedBounds(proj: (x: number, y: number, z: number) => [number, number], pts: Iterable<Pt3D>): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const pt of pts) {
    const [sx, sy] = proj(pt.x, pt.y, pt.z);
    if (sx < minX) minX = sx;
    if (sx > maxX) maxX = sx;
    if (sy < minY) minY = sy;
    if (sy > maxY) maxY = sy;
  }
  return { minX, minY, maxX, maxY };
}

// the polyline with every vertex dropped that lies within `tol` of the chord between the kept
// vertices either side of it (Douglas-Peucker, run on a stack): the ends always stay
export function simplifyPolyline3D(pts: Pt3D[], tol: number): Pt3D[] {
  const n = pts.length;
  if (n < 3) return pts.slice();
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  const tol2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const A = pts[a], B = pts[b];
    const ux = B.x - A.x, uy = B.y - A.y, uz = B.z - A.z;
    const len2 = ux * ux + uy * uy + uz * uz;
    let worst = -1, worstD = tol2;
    for (let i = a + 1; i < b; i++) {
      const P = pts[i];
      const px = P.x - A.x, py = P.y - A.y, pz = P.z - A.z;
      const t = len2 > 0 ? clamp((px * ux + py * uy + pz * uz) / len2, 0, 1) : 0;
      const dx = px - t * ux, dy = py - t * uy, dz = pz - t * uz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > worstD) { worstD = d2; worst = i; }
    }
    if (worst < 0) continue;
    keep[worst] = 1;
    stack.push([a, worst], [worst, b]);
  }
  const out: Pt3D[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[i]);
  return out;
}

// each row of a cost table matched to a distinct column, the total cost least, rows no more than
// columns; returns each row's column. The Hungarian method with potentials, O(rows² · columns)
export function minCostAssignment(cost: number[][]): number[] {
  const n = cost.length, m = n ? cost[0].length : 0;
  if (n > m) throw new Error('minCostAssignment: more rows than columns');
  const u = new Float64Array(n + 1), v = new Float64Array(m + 1);
  const owner = new Int32Array(m + 1), way = new Int32Array(m + 1);
  for (let i = 1; i <= n; i++) {
    owner[0] = i;
    let j0 = 0;
    const minv = new Float64Array(m + 1).fill(Infinity);
    const used = new Uint8Array(m + 1);
    do {
      used[j0] = 1;
      const i0 = owner[j0];
      let delta = Infinity, j1 = 0;
      for (let j = 1; j <= m; j++) {
        if (used[j]) continue;
        const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
        if (minv[j] < delta) { delta = minv[j]; j1 = j; }
      }
      for (let j = 0; j <= m; j++) {
        if (used[j]) { u[owner[j]] += delta; v[j] -= delta; }
        else minv[j] -= delta;
      }
      j0 = j1;
    } while (owner[j0] !== 0);
    do {
      const j1 = way[j0];
      owner[j0] = owner[j1];
      j0 = j1;
    } while (j0);
  }
  const out = new Array<number>(n).fill(-1);
  for (let j = 1; j <= m; j++) if (owner[j]) out[owner[j] - 1] = j - 1;
  return out;
}

// a reading of some value at a spot on the plane
export interface Reading { x: number; y: number; v: number }

// the thin-plate spline through scattered readings: the surface of least bending that passes
// through every one, a plane plus an r² log r bump at each reading, as a contour map is drawn
// between survey points. Exact on each reading and smooth between them, with no bullseyes; it can
// rise past the readings between them, which a caller can hold. The system depends on the sites
// alone, so it is factored once and each set of values is then fitted in O(n²), as a survey is
// refitted while its stations stand and their readings change. Null for fewer than three sites or
// two at one spot
export function thinPlateSplineFitter(sites: Pt[]): ((values: number[]) => (x: number, y: number) => number) | null {
  const n = sites.length;
  if (n < 3) return null;
  // the spline is the same at any scale, so it is fitted over a unit box to keep the solve well conditioned
  const xs = sites.map(s => s.x), ys = sites.map(s => s.y);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const scale = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 1e-9);
  const px = Float64Array.from(xs, x => (x - cx) / scale), py = Float64Array.from(ys, y => (y - cy) / scale);
  const bump = (r2: number): number => r2 > 0 ? 0.5 * r2 * Math.log(r2) : 0;
  // n bump rows and three plane rows: the bumps carry no plane between them, so their weights sum
  // to nothing and have no moment
  const m = n + 3;
  const a = new Float64Array(m * m);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) a[i * m + j] = bump((px[i] - px[j]) ** 2 + (py[i] - py[j]) ** 2);
    a[i * m + n] = a[n * m + i] = 1;
    a[i * m + n + 1] = a[(n + 1) * m + i] = px[i];
    a[i * m + n + 2] = a[(n + 2) * m + i] = py[i];
  }
  const lu = luDecompose(a, m);
  if (!lu) return null;
  return values => {
    const rhs = new Float64Array(m);
    for (let i = 0; i < n; i++) rhs[i] = values[i];
    const w = luSolve(lu, rhs);
    return (x, y) => {
      const qx = (x - cx) / scale, qy = (y - cy) / scale;
      let v = w[n] + w[n + 1] * qx + w[n + 2] * qy;
      for (let i = 0; i < n; i++) {
        const dx = qx - px[i], dy = qy - py[i], r2 = dx * dx + dy * dy;
        if (r2 > 0) v += w[i] * 0.5 * r2 * Math.log(r2);
      }
      return v;
    };
  };
}

// LU factors of a dense n×n matrix (row-major, overwritten) with partial pivoting; null when singular
interface LU { lu: Float64Array; perm: Int32Array; n: number }

function luDecompose(a: Float64Array, n: number): LU | null {
  const perm = new Int32Array(n);
  for (let i = 0; i < n; i++) perm[i] = i;
  for (let k = 0; k < n; k++) {
    let pivot = k;
    for (let i = k + 1; i < n; i++) if (Math.abs(a[i * n + k]) > Math.abs(a[pivot * n + k])) pivot = i;
    if (Math.abs(a[pivot * n + k]) < 1e-12) return null;
    if (pivot !== k) {
      for (let j = 0; j < n; j++) { const t = a[k * n + j]; a[k * n + j] = a[pivot * n + j]; a[pivot * n + j] = t; }
      const t = perm[k]; perm[k] = perm[pivot]; perm[pivot] = t;
    }
    const d = a[k * n + k];
    for (let i = k + 1; i < n; i++) {
      const f = a[i * n + k] / d;
      if (f === 0) continue;
      a[i * n + k] = f;
      for (let j = k + 1; j < n; j++) a[i * n + j] -= f * a[k * n + j];
    }
  }
  return { lu: a, perm, n };
}

function luSolve({ lu, perm, n }: LU, b: Float64Array): Float64Array {
  const x = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = b[perm[i]];
    for (let j = 0; j < i; j++) s -= lu[i * n + j] * x[j];
    x[i] = s;
  }
  for (let i = n - 1; i >= 0; i--) {
    let s = x[i];
    for (let j = i + 1; j < n; j++) s -= lu[i * n + j] * x[j];
    x[i] = s / lu[i * n + i];
  }
  return x;
}
