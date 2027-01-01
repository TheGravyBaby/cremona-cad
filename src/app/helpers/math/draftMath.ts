import { Pt, Circle, Line, Arc } from "../../models/types";
import {
  TURN, dist, angleFromCenter, pointOnCircle, angleWithinSweep, lineDirection,
  lineNormal, offsetLineByDistance, closestPointOnLine, stepAlong, dot, subVec, normalizeRadians, signedRadianDelta,
  lineFromTwoPoints, intersectLines, lineCircleIntersection, angleOnDrawnArc,
} from "./simpleGeometry";

// ===== Circles =====

// [] when P is inside or on C
export function tangentPointsFromExternalPoint(P: Pt, C: Circle): Pt[] {
  const d = dist(P, C);
  if (d <= C.r) return [];
  const baseAngle = angleFromCenter(C, P);
  const beta = Math.acos(C.r / d);
  return [
    pointOnCircle(C, baseAngle + beta),
    pointOnCircle(C, baseAngle - beta),
  ];
}

// pairs of tangent points [onC1, onC2], the two outer tangents then the two crossing ones. pairs that
// can't exist are left out
export function commonTangents(C1: Circle, C2: Circle): [Pt, Pt][] {
  const d = dist(C1, C2);
  if (d < 1e-9) return [];
  const u = { x: (C2.x - C1.x) / d, y: (C2.y - C1.y) / d };
  const out: [Pt, Pt][] = [];
  for (const s of [1, -1]) {
    const c = (C1.r - s * C2.r) / d;
    if (c * c > 1) continue;
    const h = Math.sqrt(1 - c * c);
    for (const k of [1, -1]) {
      const n = { x: c * u.x - k * h * u.y, y: c * u.y + k * h * u.x };
      out.push([
        { x: C1.x + C1.r * n.x, y: C1.y + C1.r * n.y },
        { x: C2.x + s * C2.r * n.x, y: C2.y + s * C2.r * n.y },
      ]);
    }
  }
  return out;
}

export function circleCircleIntersections(C1: Circle, C2: Circle, approx: boolean = true): Pt[] {
  const d = dist(C1, C2);

  // tight, scale-aware tolerance (tweak 1e-12 -> 1e-11 if you still see misses)
  const scale = Math.max(1, C1.r, C2.r, d);
  const eps = approx ? 1e-6 * scale : 0;

  // Only change: allow near-intersection by relaxing the bounds slightly
  if (d > C1.r + C2.r + eps) return [];
  if (d < Math.abs(C1.r - C2.r) - eps) return [];
  if (d <= eps) return [];

  const a = (C1.r * C1.r - C2.r * C2.r + d * d) / (2 * d);
  const h = Math.sqrt(Math.abs(C1.r * C1.r - a * a));

  const xm = C1.x + (a * (C2.x - C1.x)) / d;
  const ym = C1.y + (a * (C2.y - C1.y)) / d;

  const rx = -((C2.y - C1.y) * (h / d));
  const ry =  ((C2.x - C1.x) * (h / d));

  return [
    { x: xm + rx, y: ym + ry },
    { x: xm - rx, y: ym - ry },
  ];
}

// a circle of radius Pr tangent to line t (m = y/x slope) and circle Q. side (+1/-1) picks the side
// of t, near picks between the two solutions; null when none
export function solveTangentCircleAndLine(t: Line, Q: Circle, Pr: number, diff: boolean, side: 1 | -1, near: Pt): Circle | null {
  // we know that the line drawn from C center to the center of Q must have some properties
  // if diff, dist = P.r - Q.r; if sum, dist = P.r +  Q.r
  let PtoQ = diff ? Pr - Q.r : Pr + Q.r;

  // we know that the circle P must be tangent to the line, which means its
  // exists along a line parallel to our given line at some distance away, on the chosen side
  let normalToT = lineNormal(t)
  let parallelLine = offsetLineByDistance(t, side * Pr);

  // signed distance from t to Q's centre, so moving Q by it lands on parallelLine from either side
  let Qfoot = closestPointOnLine(Q, parallelLine).point
  let QtoT = dot(subVec(Qfoot, Q), normalToT)

  // scale-aware tolerance, so a tangent case isn't lost to float noise
  let discriminant = PtoQ * PtoQ - QtoT * QtoT;
  let scale = Math.max(1, Math.abs(PtoQ), Math.abs(QtoT));
  let eps = 1e-9 * scale * scale;
  if (discriminant < -eps) return null;
  let distanceAlongLine = Math.sqrt(Math.max(discriminant, 0));

  // two candidate centers, one each direction along the line, both carried across onto the
  // parallel line; near picks which one actually gets returned
  let alongT = lineDirection(t)
  let CxyPlus = stepAlong(stepAlong(Q, alongT, distanceAlongLine), normalToT, QtoT)
  let CxyMinus = stepAlong(stepAlong(Q, alongT, -distanceAlongLine), normalToT, QtoT)
  let Cxy = dist(CxyPlus, near) <= dist(CxyMinus, near) ? CxyPlus : CxyMinus;
  let C = new Circle(Cxy.x, Cxy.y, Pr)
  return C;
}


export function interceptCirclesAndPoint(L: Circle, P: Pt, Cr: number): Circle[] {
  // phi is the angle at L in the triangle of L, P and the wanted centre

  let LP = dist(L, P);
  let outside = LP > L.r
  let LrCr = outside ? Cr + L.r : Math.abs(L.r - Cr);

  // we can define and angle gamma from L to P
  let gamma = Math.atan2(P.y - L.y, P.x - L.x);

  // using law of cosines to find small angle phi, which relates
  // Cr^2 = LP^2 + CrLr^2 - 2*LP*CrLr*cos(phi)
  let cosPhi = (LP*LP + LrCr*LrCr - Cr*Cr) / (2 * LP * LrCr);

  // no such circle: return none, since acos would hand a NaN centre all the way to the SVG
  if (!Number.isFinite(cosPhi) || cosPhi < -1 || cosPhi > 1) return [];

  let phi = Math.acos(cosPhi);

  // we know that the angle theta, which is the angle from L to C is both the difference and the sum of these angles
  let thetaBig = gamma + phi;
  let thetaSmall = gamma - phi;

  // we can then find the two possible centers for C using these angles and the distance CrLr
  // the first is the one counterclockwise of the line from L to P
  let C1 = { x: L.x + LrCr * Math.cos(thetaBig), y: L.y + LrCr * Math.sin(thetaBig) };
  let C2 = { x: L.x + LrCr * Math.cos(thetaSmall), y: L.y + LrCr * Math.sin(thetaSmall) };

  let solutions = [ { ...C1, r: Cr }, { ...C2, r: Cr } ];


  return solutions;
}

export function interceptCirclesAndPointCompound(L: Circle, P: Pt, Cr1: number, Cr2: number, Ctheta: number): {C1: Circle, C2: Circle}[] {
  // C2 is tangent inside C1 at T (angle Ctheta), so its centre is C1 + (Cr1 - Cr2) along Ctheta.
  // dist(C1, P - offset) = Cr2 and dist(C1, L) = L.r ± Cr1 (+ when P is outside L): intersect them

  const offset: Pt = {
    x: (Cr1 - Cr2) * Math.cos(Ctheta),
    y: (Cr1 - Cr2) * Math.sin(Ctheta),
  };

  // Shift P back by the offset so we can solve for C1's center directly
  const Q: Pt = { x: P.x - offset.x, y: P.y - offset.y };

  const pInsideL = dist(L, P) < L.r;
  const C1locusRadius = pInsideL ? L.r - Cr1 : L.r + Cr1;
  const C1locus = new Circle(L.x, L.y, C1locusRadius);
  const C2locus = new Circle(Q.x, Q.y, Cr2);

  const C1centers = circleCircleIntersections(C1locus, C2locus);
  if (C1centers.length === 0) return [];

  return C1centers.map(c1Center => {
    const C1: Circle = { ...c1Center, r: Cr1 };
    const C2: Circle = {
      x: c1Center.x + offset.x,
      y: c1Center.y + offset.y,
      r: Cr2,
    };
    return { C1, C2 };
  });
}

// sweep is C2's signed turn (ccw +) from tangency with C1 to P. C1 sits a fixed distance from P and
// from L, so no search. first result is C1 ccw of L→P; equal radii have no handover
export function interceptCirclesAndPointCompoundBySweep(L: Circle, P: Pt, Cr1: number, Cr2: number, sweep: number): { C1: Circle; C2: Circle }[] {
  if (Math.abs(Cr1 - Cr2) < 1e-9) return [];
  const pInsideL = dist(L, P) < L.r;
  const R1 = pInsideL ? L.r - Cr1 : L.r + Cr1;
  if (R1 <= 0) return [];
  const k = Cr1 - Cr2;
  const w: Pt = { x: k + Cr2 * Math.cos(sweep), y: Cr2 * Math.sin(sweep) };
  const rho = Math.hypot(w.x, w.y);
  const psi = Math.atan2(w.y, w.x);

  return circleCircleIntersections(new Circle(L.x, L.y, R1), new Circle(P.x, P.y, rho)).map(c1 => {
    const theta = angleFromCenter(c1, P) - psi;
    return { C1: { ...c1, r: Cr1 }, C2: { ...pointOnCircle({ ...c1, r: k }, theta), r: Cr2 } };
  });
}

// good math provided here
// https://www.reddit.com/r/Geometry/comments/1k6slsb/how_do_i_create_this_orange_arc_so_that_it_is/
export function findJoiningCircleFromCircleAndPoint(U: Circle, P: Pt): Circle {

  const x = U.x - P.x;
  const y = Math.abs(U.y - P.y);

  // R=(x2+y2-r2)/(2(y-r))
  let Cr = (x*x + y*y - U.r*U.r) / (2 * (y - U.r));
  let Cx = P.x
  let CyPlus = P.y + Cr;
  let CyMinus = P.y - Cr

  // use the Cy value closest to the center of U
  let CyPlusDist = dist(U, {x: Cx, y: CyPlus});
  let CyMinusDist = dist(U, {x: Cx, y: CyMinus});

  let Cy = CyPlusDist < CyMinusDist ? CyPlus : CyMinus;

  return { x: Cx, y: Cy, r: Cr };
}

export function findJoiningCircleOfKnownRadius(U: Circle, R: number, max: boolean = true): Circle {
  // right triangle: (C.r - U.r)² = (C.r - b)² + U.x², with C at (0, Cy) and P at (0, Cy - C.r)


  let RadDiff = R - U.r
  let bPlus = R + Math.sqrt(RadDiff*RadDiff - U.x*U.x);
  let bMinus = R - Math.sqrt(RadDiff*RadDiff - U.x*U.x);
  let b = max ? Math.max(bPlus, bMinus) : Math.min(bPlus, bMinus);
  let Cy = U.y - b + R;

  return { x: 0, y: Cy, r: R };
}

export function inscribeCircleWithinCircle(outerCirle: Circle, innerCircleRadius: number, angle: number): Circle {
  const target = pointOnCircle(outerCirle, angle);
  const distToTarget = dist(target, outerCirle);
  const difference = distToTarget - innerCircleRadius;
  let centerForNewCircle = pointOnCircle({ ...outerCirle, r: difference }, angle);
  let innerCircle = { x: centerForNewCircle.x, y: centerForNewCircle.y, r: innerCircleRadius };
  return innerCircle;

}


// into is ±1 per axis, from the corner toward the side being rounded; null when radius <= 0
export function filletRightAngleCorner(P: Pt, into: Pt, radius: number): Arc | null {
  if (radius <= 0) return null;
  const center: Pt = { x: P.x + into.x * radius, y: P.y + into.y * radius };
  const vTangent: Pt = { x: P.x, y: center.y };
  const hTangent: Pt = { x: center.x, y: P.y };
  return new Arc(center.x, center.y, radius, angleFromCenter(center, vTangent), angleFromCenter(center, hTangent));
}

export type FilletPiece = { line: [Pt, Pt] } | { circle: Circle };

// lines run on past their ends, arcs are whole circles; pickA and pickB mark the parts to keep.
// takes the smooth run from pickA to pickB, the shortest round on ties, null if none
export function filletBetween(a: FilletPiece, b: FilletPiece, r: number, pickA: Pt, pickB: Pt):
  { center: Pt; atA: Pt; atB: Pt; ccw: boolean; sweep: number } | null {
  if (!(r > 0)) return null;
  type Offset = { line: Line } | { circle: Circle };
  const offsets = (p: FilletPiece): Offset[] => {
    if ('line' in p) {
      const line = lineFromTwoPoints(p.line[0], p.line[1]);
      return [{ line: offsetLineByDistance(line, r) }, { line: offsetLineByDistance(line, -r) }];
    }
    const c = p.circle;
    return [{ circle: { x: c.x, y: c.y, r: c.r + r } }, ...(c.r - r > 1e-9 ? [{ circle: { x: c.x, y: c.y, r: c.r - r } }] : [])];
  };
  const crossings = (u: Offset, v: Offset): Pt[] => {
    if ('line' in u && 'line' in v) {
      const p = intersectLines(u.line, v.line);
      return p ? [p] : [];
    }
    if ('line' in u) return lineCircleIntersection(u.line, (v as { circle: Circle }).circle);
    if ('line' in v) return lineCircleIntersection(v.line, u.circle);
    return circleCircleIntersections(u.circle, v.circle);
  };
  const touch = (p: FilletPiece, center: Pt): Pt => {
    if ('line' in p) return closestPointOnLine(center, lineFromTwoPoints(p.line[0], p.line[1])).point;
    return pointOnCircle(p.circle, angleFromCenter(p.circle, center));
  };
  // the way along a piece from one of its points to another, as its direction at `where`: a
  // line's own direction, an arc's shorter way round
  const travel = (p: FilletPiece, from: Pt, to: Pt, where: Pt): Pt | null => {
    if ('line' in p) {
      const d = { x: p.line[1].x - p.line[0].x, y: p.line[1].y - p.line[0].y };
      const along = (to.x - from.x) * d.x + (to.y - from.y) * d.y;
      if (Math.abs(along) < 1e-12) return null;
      const len = Math.hypot(d.x, d.y) * Math.sign(along);
      return { x: d.x / len, y: d.y / len };
    }
    const turn = normalizeRadians(angleFromCenter(p.circle, to) - angleFromCenter(p.circle, from) + TURN.half) - TURN.half;
    if (Math.abs(turn) < 1e-12) return null;
    const at = angleFromCenter(p.circle, where), s = Math.sign(turn);
    return { x: -Math.sin(at) * s, y: Math.cos(at) * s };
  };

  let best: { center: Pt; atA: Pt; atB: Pt; ccw: boolean; sweep: number } | null = null;
  for (const u of offsets(a)) for (const v of offsets(b)) for (const center of crossings(u, v)) {
    const atA = touch(a, center), atB = touch(b, center);
    const inA = travel(a, pickA, atA, atA), outB = travel(b, atB, pickB, atB);
    if (!inA || !outB) continue;
    const ccwTangent = (p: Pt) => { const q = angleFromCenter(center, p); return { x: -Math.sin(q), y: Math.cos(q) }; };
    const tA = ccwTangent(atA), tB = ccwTangent(atB);
    const s = Math.sign(inA.x * tA.x + inA.y * tA.y);
    if (s === 0 || s * (outB.x * tB.x + outB.y * tB.y) < 0.99) continue;
    const qA = angleFromCenter(center, atA), qB = angleFromCenter(center, atB);
    const sweep = normalizeRadians(s > 0 ? qB - qA : qA - qB);
    if (!best || sweep < best.sweep) best = { center, atA, atB, ccw: s > 0, sweep };
  }
  return best;
}


// loose center/radius/angles, not Arc: these sweep strictly ccw (see arcPathData), while Arc's
// start/end mean the minor sweep of pathFromArc

// angles ordered so the ccw sweep between them is the minor arc, or the major with preferLong
export function pickArcOrientation(a: number, b: number, preferLong: boolean): { startAngle: number; endAngle: number } {
  const span = normalizeRadians(b - a);
  const isMinor = span <= TURN.half;
  return isMinor === !preferLong ? { startAngle: a, endAngle: b } : { startAngle: b, endAngle: a };
}

/** A solved arc in the CCW convention arcPathData and ArcShape share — what every fit function
 * below returns, whatever constraints it solved from. */
export type ArcFit = { center: Pt; radius: number; startAngle: number; endAngle: number };

// the arc from start to end with its centre projected from centerHint onto their bisector; minor arc
// unless preferLong, null when the ends coincide
export function fitArcFromEndsAndCenter(start: Pt, end: Pt, centerHint: Pt, preferLong = false): ArcFit | null {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const chordSq = dx * dx + dy * dy;
  if (chordSq < 1e-12) return null;

  // bisector runs through the chord's midpoint along the chord turned 90°, so projecting onto it
  // is one dot product — no line-intersection needed
  const mid: Pt = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
  const t = ((centerHint.x - mid.x) * -dy + (centerHint.y - mid.y) * dx) / chordSq;
  const center: Pt = { x: mid.x - dy * t, y: mid.y + dx * t };

  const radius = dist(center, start);
  if (radius < 1e-6) return null;

  const { startAngle, endAngle } = pickArcOrientation(
    angleFromCenter(center, start), angleFromCenter(center, end), preferLong);
  return { center, radius, startAngle, endAngle };
}

// the arc leaving start along startTangent to end; null when end is on that line. preferOther takes
// the other arc, which kinks back at start
export function fitTangentArc(start: Pt, startTangent: number, end: Pt, preferOther = false): ArcFit | null {
  const tx = Math.cos(startTangent);
  const ty = Math.sin(startTangent);
  const nx = -ty; // normal to the tangent, rotated +90° (CCW)
  const ny = tx;

  const dx = start.x - end.x;
  const dy = start.y - end.y;
  const denom = 2 * (dx * nx + dy * ny);
  if (Math.abs(denom) < 1e-9) return null;

  const r = -(dx * dx + dy * dy) / denom;
  if (Math.abs(r) < 1e-6) return null;

  const center: Pt = { x: start.x + r * nx, y: start.y + r * ny };
  const radius = Math.abs(r);

  const startAngle = angleFromCenter(center, start);
  const endAngle = angleFromCenter(center, end);

  // r < 0 means ccw travel at start runs backwards from startTangent, so the angles swap;
  // preferOther inverts the choice
  const useAsIs = preferOther ? !(r > 0) : r > 0;
  return useAsIs
    ? { center, radius, startAngle, endAngle }
    : { center, radius, startAngle: endAngle, endAngle: startAngle };
}

// the arc from start to end passing through `through`, or the rest of the circle with preferOther;
// null when collinear or coincident
export function fitArcThroughPoints(start: Pt, end: Pt, through: Pt, preferOther = false): ArcFit | null {
  // relative to the points' spread: a fixed epsilon would reject a long arch, which is a flat arc
  const scale = Math.max(dist(start, end), dist(start, through), dist(end, through));
  if (scale < 1e-9) return null;

  // solved about `start`: far from the origin, the squared terms lose precision to cancellation
  const bx = end.x - start.x;
  const by = end.y - start.y;
  const cx = through.x - start.x;
  const cy = through.y - start.y;
  const d = 2 * (bx * cy - by * cx);
  if (Math.abs(d) < 1e-9 * scale * scale) return null;

  const b2 = bx * bx + by * by;
  const c2 = cx * cx + cy * cy;
  const center: Pt = {
    x: start.x + (cy * b2 - by * c2) / d,
    y: start.y + (bx * c2 - cx * b2) / d,
  };
  const radius = dist(center, start);
  if (radius < 1e-6) return null;

  const startAngle = angleFromCenter(center, start);
  const endAngle = angleFromCenter(center, end);
  const containsThrough = angleWithinSweep(angleFromCenter(center, through), startAngle, endAngle);
  return containsThrough === !preferOther
    ? { center, radius, startAngle, endAngle }
    : { center, radius, startAngle: endAngle, endAngle: startAngle };
}

// G1 chain step: arc leaving P along `travel` with given radius, turning by `sweep` (negative
// clockwise). keep |sweep| under 180°, since Arc's boundary angles can only name the minor span.
export function arcContinuingFrom(P: Pt, travel: number, radius: number, sweep: number): Arc {
  const start = travel - (Math.sign(sweep) || 1) * TURN.quarter;
  const cx = P.x - radius * Math.cos(start);
  const cy = P.y - radius * Math.sin(start);
  return new Arc(cx, cy, radius, start, start + sweep);
}

// closes a G1 chain: the arc from P along `travel` tangent to the line through A. an overshot chain
// closes as an inflection; null if parallel or past 180°
export function arcTangentToLine(P: Pt, travel: number, A: Pt, lineDir: Pt): Arc | null {
  const exit = Math.atan2(lineDir.y, lineDir.x);
  // exit point is P + r*(N(travel) - N(exit)); on the line, that's linear in r
  const nx = -Math.sin(travel) + Math.sin(exit);
  const ny = Math.cos(travel) - Math.cos(exit);
  const mx = -lineDir.y, my = lineDir.x;

  const denom = mx * nx + my * ny;
  if (Math.abs(denom) < 1e-9) return null;

  const r = (mx * (A.x - P.x) + my * (A.y - P.y)) / denom;
  const turn = normalizeRadians(exit - travel) - (r < 0 ? TURN.full : 0);
  if (Math.abs(turn) >= TURN.half) return null;
  return arcContinuingFrom(P, travel, Math.abs(r), turn);
}

// closes a G1 chain: a straight from A, then one arc onto target arriving along `exit`. null if
// parallel, past 180°, or the run goes backwards
export function arcBetweenTravels(
  A: Pt, travel: number, target: Pt, exit: number,
): { run: number; arc: Arc } | null {
  const d = normalizeRadians(exit - travel);
  const sweep = d > TURN.half ? d - TURN.full : d;

  const ux = Math.cos(travel), uy = Math.sin(travel);
  const ex = Math.sin(travel + sweep) - Math.sin(travel);
  const ey = Math.cos(travel) - Math.cos(travel + sweep);

  const denom = ux * ey - uy * ex;
  if (Math.abs(denom) < 1e-9) return null;

  const dx = target.x - A.x, dy = target.y - A.y;
  const run = (dx * ey - dy * ex) / denom;
  const radius = (dy * ux - dx * uy) / denom;

  // radius solved with the wrong sign relative to sweep means the major arc, not this one
  if (run < -1e-9 || Math.sign(radius) !== Math.sign(sweep)) return null;

  const P = { x: A.x + run * ux, y: A.y + run * uy };
  return { run, arc: arcContinuingFrom(P, travel, Math.abs(radius), sweep) };
}

// the biarcs leaving `start` heading `startTangent` and arriving at `end` heading `endTangent` are
// one family, B(p) in Kurnosenko, "Biarcs and bilens" (2013), worked with the chord on [-1, 1] and
// the headings off it within a half turn either way, as his parameter's sign depends on that
function calcBiarcFrame(start: Pt, startTangent: number, end: Pt, endTangent: number) {
  const chord = Math.atan2(end.y - start.y, end.x - start.x);
  const alpha = signedRadianDelta(startTangent - chord);
  const beta = signedRadianDelta(endTangent - chord);
  return {
    half: dist(start, end) / 2, c: Math.cos(chord), s: Math.sin(chord),
    mid: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 } as Pt,
    alpha, beta, omega: (alpha + beta) / 2, gamma: (alpha - beta) / 2,
  };
}

// the biarc at parameter p (eq. 18 of the source): p = 1 has the least curvature jump, negative p
// loops past the ends. null where the joint lands on an end or at infinity
export function solveBiarcAt(start: Pt, startTangent: number, end: Pt, endTangent: number, p: number): ArcFit[] | null {
  const { half, c, s, mid, gamma } = calcBiarcFrame(start, startTangent, end, endTangent);
  if (half < 1e-9 || !Number.isFinite(p) || Math.abs(p) < 1e-9 || Math.abs(p) > 1e9) return null;
  const f = p * p + 2 * p * Math.cos(gamma) + 1;
  const jx = (p * p - 1) / f;
  const jy = 2 * p * Math.sin(gamma) / f;
  if (!Number.isFinite(jx) || !Number.isFinite(jy) || Math.hypot(jx, jy) > 1e6) return null;
  const joint: Pt = { x: mid.x + half * (jx * c - jy * s), y: mid.y + half * (jx * s + jy * c) };

  const first = fitTangentArc(start, startTangent, joint);
  const second = fitTangentArc(end, endTangent + TURN.half, joint);
  return first && second ? [first, second] : null;
}

// exactly one member passes through any point but the ends (his eq. 22); null where that member
// collapses to one arc and a kink at an end
export function solveBiarcThrough(start: Pt, startTangent: number, end: Pt, endTangent: number, through: Pt): ArcFit[] | null {
  const { half, c, s, mid, alpha, beta, omega, gamma } = calcBiarcFrame(start, startTangent, end, endTangent);
  if (half < 1e-9) return null;
  const x = ((through.x - mid.x) * c + (through.y - mid.y) * s) / half;
  const y = (-(through.x - mid.x) * s + (through.y - mid.y) * c) / half;

  // which side of the joints' circle `through` falls on says which arc it lies on
  const r2 = x * x + y * y;
  const side = Math.sin(omega) * ((1 - r2) * Math.sin(gamma) - 2 * y * Math.cos(gamma));
  const p = side <= 0
    ? ((x + 1) ** 2 + y * y) * Math.sin(omega) / ((1 - r2) * Math.sin(alpha) - 2 * y * Math.cos(alpha))
    : ((1 - r2) * Math.sin(beta) + 2 * y * Math.cos(beta)) / (((x - 1) ** 2 + y * y) * Math.sin(omega));
  return solveBiarcAt(start, startTangent, end, endTangent, p);
}

// whether two arcs meet on their drawn spans away from their ends. A meeting at an end is a joint,
// even past a sliver of an arc
export function isArcCrossing(a: Arc, b: Arc): boolean {
  const ends = [a.start, a.end].map(t => pointOnCircle(a, t)).concat([b.start, b.end].map(t => pointOnCircle(b, t)));
  return circleCircleIntersections(a, b).some(q =>
    angleOnDrawnArc(a, angleFromCenter(a, q)) && angleOnDrawnArc(b, angleFromCenter(b, q)) && ends.every(e => dist(e, q) > 1e-6));
}

// whether a chain of arcs, each running on from the one before, crosses itself: any two that aren't
// neighbours crossing
export function isArcChainCrossed(chain: Arc[]): boolean {
  for (let i = 0; i < chain.length; i++) {
    for (let j = i + 2; j < chain.length; j++) if (isArcCrossing(chain[i], chain[j])) return true;
  }
  return false;
}

// control points slide toward where the tangents meet by sharpness (0–1); null where they never meet
export function calcCornerCubic(arc1: Arc, arc2: Arc, sharpness: number): [Pt, Pt, Pt, Pt] | null {
  const P1 = pointOnCircle(arc1, arc1.end);
  const P2 = pointOnCircle(arc2, arc2.end);
  // 1 for an arc drawn counterclockwise, -1 clockwise, as pathFromArc draws it
  const s1 = normalizeRadians(arc1.end - arc1.start) <= TURN.half ? 1 : -1;
  const s2 = normalizeRadians(arc2.end - arc2.start) <= TURN.half ? 1 : -1;
  const T1: Pt = { x: P1.x - s1 * Math.sin(arc1.end), y: P1.y + s1 * Math.cos(arc1.end) };
  const T2: Pt = { x: P2.x - s2 * Math.sin(arc2.end), y: P2.y + s2 * Math.cos(arc2.end) };
  const V = intersectLines(lineFromTwoPoints(P1, T1), lineFromTwoPoints(P2, T2));
  if (!V || !Number.isFinite(V.x) || !Number.isFinite(V.y)) return null;
  const t = Number.isFinite(sharpness) ? Math.max(0, Math.min(1, sharpness)) : 0.1;
  // near-parallel tangents can put V behind an endpoint and invert the corner, so keep V's
  // distance but always travel along the outward tangent, never against it
  const d1x = T1.x - P1.x, d1y = T1.y - P1.y;
  const d2x = T2.x - P2.x, d2y = T2.y - P2.y;
  const a = Math.abs((V.x - P1.x) * d1x + (V.y - P1.y) * d1y);
  const b = Math.abs((V.x - P2.x) * d2x + (V.y - P2.y) * d2y);
  return [P1, new Pt(P1.x + t * a * d1x, P1.y + t * a * d1y), new Pt(P2.x + t * b * d2x, P2.y + t * b * d2y), P2];
}

// ===== Runs =====
// a stretch of straights and arcs walked by distance from its start

export type Run = { length: number; at: (s: number) => Pt };

export const straightRun = (a: Pt, b: Pt): Run => {
  const length = dist(a, b);
  return { length, at: s => length > 0 ? new Pt(a.x + (b.x - a.x) * s / length, a.y + (b.y - a.y) * s / length) : a };
};

// counterclockwise walks the arc from start to end, clockwise from end back to start
export const arcRun = (a: Arc, direction: 'ccw' | 'cw'): Run => ({
  length: a.r * (a.end - a.start),
  at: s => pointOnCircle(a, direction === 'ccw' ? a.start + s / a.r : a.end - s / a.r),
});

export const joinedRun = (runs: Run[]): Run => {
  const last = runs.at(-1)!;
  return {
    length: runs.reduce((sum, run) => sum + run.length, 0),
    at: s => {
      for (const run of runs) {
        if (s <= run.length) return run.at(s);
        s -= run.length;
      }
      return last.at(last.length);
    },
  };
};

// how far along a run it first rises to height y, or `limit` where it hasn't by then
export function riseAlongRun(run: Run, y: number, limit: number): number {
  let hi = 0;
  while (hi < limit && run.at(hi).y < y) hi = Math.min(hi + 0.5, limit);
  let lo = Math.max(hi - 0.5, 0);
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (run.at(mid).y < y) lo = mid; else hi = mid;
  }
  return hi;
}
