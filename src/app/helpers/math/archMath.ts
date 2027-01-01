import { smoothstep, TURN } from './simpleGeometry';
import { makeC2SplineWithFlatKnot, makeMonotoneSpline } from './vibeMath';

// plate arching math: the gouge's channel, the arch curves, the landing on the channel, the crown.
// heights are relative to the plate's surface, negative into the wood

// half the channel's width at the plate's surface; 0 when nothing cuts it, including a channel no
// wider than twice its depth (past a semicircle, undercut)
export function calcChannelHalfWidth(width: number, depth: number): number {
  if (!(width > 0 && depth > 0) || width <= 2 * depth) return 0;
  return width / 2;
}

// the sweep radius of the gouge that cuts a channel this wide and deep: the circle through the
// chord's two ends and the trough
export function calcChannelSweep(width: number, depth: number): number {
  return (width * width / 4 + depth * depth) / (2 * depth);
}

// height against the plate's surface, s mm from the centreline: -depth at the trough, 0 at and
// beyond the edges. a true arc, which the arching lands on
export function channelProfileZAt(s: number, width: number, depth: number): number {
  let w = calcChannelHalfWidth(width, depth);
  if (w <= 0 || Math.abs(s) >= w) return 0;
  let R = calcChannelSweep(width, depth);
  return -depth + R - Math.sqrt(Math.max(R * R - s * s, 0));
}

// its slope, dz/ds: positive climbing away from the trough either way, so the inner flank reads
// straight
export function channelProfileSlopeAt(s: number, width: number, depth: number): number {
  let w = calcChannelHalfWidth(width, depth);
  if (w <= 0 || Math.abs(s) >= w) return 0;
  let R = calcChannelSweep(width, depth);
  let denom = Math.sqrt(Math.max(R * R - s * s, 0));
  return denom <= 0 ? 0 : s / denom;
}

// a in a(cosh(L / 2a) - 1) = H, by Newton on cosh u - 1 = rho u (u = L / 2a), convex, so any start
// past the crossing closes in. the last is kept: an arch is read at many points in a row
let lastCatenary: { H: number; L: number; a: number } | null = null;
export function solveCatenaryA(H: number, L: number): number {
  if (lastCatenary && lastCatenary.H === H && lastCatenary.L === L) return lastCatenary.a;
  let rho = (2 * H) / L;
  let u = Math.min(2 * rho, 2 * Math.log1p(2 * rho));
  let step: number;
  do {
    // cosh u - 1, written so a shallow arch keeps its digits
    let rise = 2 * Math.sinh(u / 2) ** 2;
    step = (rise - rho * u) / (Math.sinh(u) - rho);
    u -= step;
  } while (step > 1e-12 * u);
  let a = L / (2 * u);
  lastCatenary = { H, L, a };
  return a;
}

// arch height at s along a catenary arch of height hEff over span
export function catenaryZAt(hEff: number, span: number, s: number): number {
  if (hEff <= 0 || span <= 0 || s <= 0 || s >= span) return 0;
  let a = solveCatenaryA(hEff, span);
  return hEff + a - a * Math.cosh((s - span / 2) / a);
}

// x and z in [0, 1] at frac through the window; pct is the central share of the cusp-to-cusp arch
// kept. frac is linear in the generating angle, so samples crowd where it bends hardest
export function trochoidNorm(frac: number, d: number, pct: number): { x: number; z: number } {
  let t0 = (1 - pct) * TURN.half;
  let t1 = TURN.full - t0;
  let t = t0 + frac * (t1 - t0);
  let xRaw = (tt: number) => tt - d * Math.sin(tt);
  let x0 = xRaw(t0);
  let denom = xRaw(t1) - x0;
  let c0 = Math.cos(t0);
  return {
    x: denom !== 0 ? (xRaw(t) - x0) / denom : frac,
    z: (c0 - Math.cos(t)) / (c0 + 1),
  };
}

// inverts the x-map by bisection, since Newton stalls at the d = 1 cusps. 24 halvings give
// sub-micron z, and this runs per surface sample, so the count is a real cost
export function cycloidZAt(hEff: number, span: number, d: number, s: number, pct = 1): number {
  if (hEff <= 0 || span <= 0 || s <= 0 || s >= span) return 0;
  let t0 = (1 - pct) * TURN.half;
  let t1 = TURN.full - t0;
  let xRaw = (tt: number) => tt - d * Math.sin(tt);
  let x0 = xRaw(t0);
  let m = x0 + (s / span) * (xRaw(t1) - x0);
  let lo = t0;
  let hi = t1;
  for (let i = 0; i < 24; i++) {
    let t = (lo + hi) / 2;
    if (xRaw(t) < m) lo = t; else hi = t;
  }
  let t = (lo + hi) / 2;
  let c0 = Math.cos(t0);
  return ((c0 - Math.cos(t)) / (c0 + 1)) * hEff;
}

// a spline arch's control point in normalised full-span coordinates
export interface ArchSplineControlPoint {
  t: number;
  z: number;
  mirror?: boolean;
}

// ArchSplineKnot.source for the peak, which every spline has exactly one of
export const SPLINE_PEAK_SOURCE = -1;

// a spline knot and the index of its control point (or SPLINE_PEAK_SOURCE). a mirrored twin shares
// its origin's source, so a panel highlights both
export interface ArchSplineKnot {
  t: number;
  z: number;
  source: number;
}

// two knots closer than this collapse to the first; points and the peak are held off the ends
const SPLINE_KNOT_EPS = 1e-3;
const SPLINE_POINT_MARGIN = 0.005;
const SPLINE_PEAK_MARGIN = 0.02;

// interior knots over the full span: peak, points and mirrored twins, sorted by t. coincident knots
// collapse, the peak outranking, then the earlier point. the ends are not included
export function archSplineKnots(hEff: number, points: ArchSplineControlPoint[], peak = 0.5): ArchSplineKnot[] {
  let hold = (t: number, margin: number) => Math.min(Math.max(t, margin), 1 - margin);
  let raw = [{ t: hold(peak, SPLINE_PEAK_MARGIN), z: hEff, rank: 0, source: SPLINE_PEAK_SOURCE }];
  points.forEach((p, i) => {
    let t = hold(p.t, SPLINE_POINT_MARGIN);
    raw.push({ t, z: p.z, rank: 1, source: i });
    if (p.mirror) raw.push({ t: 1 - t, z: p.z, rank: 1, source: i });
  });
  raw.sort((a, b) => a.t - b.t || a.rank - b.rank);
  let knots: ArchSplineKnot[] = [];
  for (let k of raw) {
    if (knots.length && k.t - knots[knots.length - 1].t <= SPLINE_KNOT_EPS) continue;
    knots.push({ t: k.t, z: k.z, source: k.source });
  }
  return knots;
}

// z(s) over [0, span] for a spline arch, endZ the far end's height when it lands off the baseline
export function makeArchSplineZOf(hEff: number, span: number, points: ArchSplineControlPoint[], peak: number, endZ = 0): (s: number) => number {
  let knots = archSplineKnots(hEff, points, peak);
  let ys = [0, ...knots.map(k => k.t * span), span];
  let zs = [0, ...knots.map(k => k.z), endZ];
  return makeMonotoneSpline(ys, zs);
}

// arch height at s along a spline arch
export function splineZAt(hEff: number, span: number, points: ArchSplineControlPoint[], peak: number, s: number, endZ = 0): number {
  if (hEff <= 0 || span <= 0 || s <= 0) return 0;
  if (s >= span) return endZ;
  return makeArchSplineZOf(hEff, span, points, peak, endZ)(s);
}

// contactS is from the channel's centreline (0 the trough, negative on the outer flank); turn is the
// angle left in radians when the arch can't meet tangent
export interface ArchTakeoff {
  contactS: number;
  takeoffDepth: number;
  slope: number;
  tangent: boolean;
  kink: number;
}

// the arch's slope if made to land at contactS, takeoffDepth deep. supplied by the caller because the
// long and cross arches build their curves differently
export type ArchArrivalSlopeAt = (takeoffDepth: number, contactS: number) => number;

// how far from tangent a landing at s would be: the arch's arrival slope minus the channel's own.
// Zero is a tangent meeting
function calcSlopeMismatchAt(width: number, depth: number, arrivalSlopeAt: ArchArrivalSlopeAt, s: number): number {
  return arrivalSlopeAt(-channelProfileZAt(s, width, depth), s) - channelProfileSlopeAt(s, width, depth);
}

function buildTakeoffAt(width: number, depth: number, contactS: number, tangent: boolean, arrivalSlopeAt: ArchArrivalSlopeAt): ArchTakeoff {
  let takeoffDepth = -channelProfileZAt(contactS, width, depth);
  let slope = channelProfileSlopeAt(contactS, width, depth);
  let kink = tangent ? 0 : Math.abs(Math.atan(arrivalSlopeAt(takeoffDepth, contactS)) - Math.atan(slope));
  return { contactS, takeoffDepth, slope, tangent, kink };
}

// steps one flank from the trough until the mismatch changes sign, returning [s0, mismatch0, s1];
// `nearest` keeps the step closest to tangent
function scanFlankForSlopeCrossing(
  width: number, depth: number, arrivalSlopeAt: ArchArrivalSlopeAt, lo: number, hi: number, dir: 1 | -1, steps: number,
  nearest: { s: number; mag: number },
): [number, number, number] | null {
  let aS = dir * lo, aR = calcSlopeMismatchAt(width, depth, arrivalSlopeAt, aS);
  if (Math.abs(aR) < nearest.mag) { nearest.s = aS; nearest.mag = Math.abs(aR); }
  for (let i = 1; i <= steps; i++) {
    let s = dir * (lo + ((hi - lo) * i) / steps);
    let r = calcSlopeMismatchAt(width, depth, arrivalSlopeAt, s);
    if (Math.abs(r) < nearest.mag) { nearest.s = s; nearest.mag = Math.abs(r); }
    if (aR === 0) return [aS, aR, aS];
    if (aR * r < 0) return aS < s ? [aS, aR, s] : [s, r, aS];
    aS = s; aR = r;
  }
  return null;
}

// the arch height never changes: the contact slides along the flank, inner flank first, then outer.
// no crossing returns the closest approach, flagged: near the caps a miss would leave a seam
export function solveArchTakeoff(width: number, depth: number, arrivalSlopeAt: ArchArrivalSlopeAt, scanSteps = 32): ArchTakeoff | null {
  let w = calcChannelHalfWidth(width, depth);
  if (w <= 0) return null;
  // held just inside both ends: at 0 the channel is exactly flat, at w it has left the cut
  let lo = w * 1e-3, hi = w * (1 - 1e-3);
  let nearest = { s: lo, mag: Infinity };
  let crossing = scanFlankForSlopeCrossing(width, depth, arrivalSlopeAt, lo, hi, 1, scanSteps, nearest)
    ?? scanFlankForSlopeCrossing(width, depth, arrivalSlopeAt, lo, hi, -1, scanSteps, nearest);
  if (!crossing) return buildTakeoffAt(width, depth, nearest.s, false, arrivalSlopeAt);

  let [x0, r0, x1] = crossing;
  for (let i = 0; i < 60 && x1 - x0 > 1e-9; i++) {
    let mid = (x0 + x1) / 2;
    let rMid = calcSlopeMismatchAt(width, depth, arrivalSlopeAt, mid);
    if (r0 * rMid <= 0) x1 = mid; else { x0 = mid; r0 = rMid; }
  }
  return buildTakeoffAt(width, depth, (x0 + x1) / 2, true, arrivalSlopeAt);
}

// one side of the crown, a catenary from the top out to (xEnd, zEnd). rebuilt at every xEnd the
// search tries, since its shape depends on height over span
export function catenarySideZAt(archH: number, zEnd: number, xEnd: number, x: number): number {
  if (xEnd <= 0) return archH;
  let rise = archH - zEnd;
  return rise >= 0 ? zEnd + catenaryZAt(rise, 2 * xEnd, xEnd - Math.abs(x)) : zEnd - catenaryZAt(-rise, 2 * xEnd, xEnd - Math.abs(x));
}

// one authored knot of a crown, as fractions: x of the way out from the joint, z of the arch height
export interface CrownKnot {
  x: number;
  z: number;
}

// where one side of a crown ends: how far out, and how high there
export interface CrownEnd {
  xEnd: number;
  zEnd: number;
}

// the frame crown knots are measured in, taken from the uncarved wood so it never moves with a knot.
// fromTakeoff runs both axes to the takeoff instead; trough is the channel's lowest
export interface CrownFrame {
  innerEdge: number;
  lift: number;
  fromTakeoff: boolean;
  trough: number;
}

export function calcCrownKnotHeight(archH: number, frame: CrownFrame, end: CrownEnd, z: number): number {
  let datum = frame.fromTakeoff ? end.zEnd : (1 - frame.lift) * end.zEnd;
  return datum + z * (archH - datum);
}

// one side's knots placed in mm, signed by side, those landing on or past either end dropped
function placeCrownKnots(archH: number, frame: CrownFrame, knots: CrownKnot[], end: CrownEnd, side: 1 | -1, endL: CrownEnd, endR: CrownEnd): { x: number; z: number }[] {
  return knots
    .map(k => ({ x: side * k.x * (frame.fromTakeoff ? end.xEnd : frame.innerEdge), z: calcCrownKnotHeight(archH, frame, end, k.z) }))
    .filter(k => k.x > -endL.xEnd + 1e-6 && k.x < endR.xEnd - 1e-6);
}

// a knot landing on the crown is held this far clear rather than dropped: a dropped point is a
// step in the arrival slope
const CROWN_GAP = 1e-4;

// one spline across the full width, so the crown is an interior knot the monotone filter rounds
// smooth. two one-sided splines would meet in a ridge
export function buildCrownProfile(archH: number, xPeak: number, frame: CrownFrame, left: CrownKnot[], right: CrownKnot[], endL: CrownEnd, endR: CrownEnd): (x: number) => number {
  let inner = [...placeCrownKnots(archH, frame, left, endL, -1, endL, endR), ...placeCrownKnots(archH, frame, right, endR, 1, endL, endR)].sort((a, b) => a.x - b.x);

  let xs: number[] = [-endL.xEnd], zs: number[] = [endL.zEnd];
  for (let k of inner) if (k.x < xPeak) { xs.push(Math.min(k.x, xPeak - CROWN_GAP)); zs.push(k.z); }
  let crown = xs.length;
  xs.push(xPeak); zs.push(archH);
  for (let k of inner) if (k.x >= xPeak) { xs.push(Math.max(k.x, xPeak + CROWN_GAP)); zs.push(k.z); }
  xs.push(endR.xEnd); zs.push(endR.zEnd);

  // a centred crown is already curvature-continuous, its two flanks mirroring each other
  if (Math.abs(xPeak) < 1e-9) return makeMonotoneSpline(xs, zs);
  let smooth = makeC2SplineWithFlatKnot(xs, zs, crown);
  if (smooth && !isOutsideSpec(smooth, xs, zs, frame.trough)) return smooth;
  return makeMonotoneSpline(xs, zs);
}

// above the highest height or below the trough. sampled every millimetre: a sag fits between the
// quarter points of a long run into the channel
function isOutsideSpec(f: (x: number) => number, xs: number[], zs: number[], trough: number): boolean {
  let ceiling = Math.max(...zs) + 1e-4;
  let floor = Math.min(...zs, trough) - 1e-4;
  for (let i = 0; i < xs.length - 1; i++) {
    let n = Math.max(4, Math.ceil(xs[i + 1] - xs[i]));
    for (let j = 1; j < n; j++) {
      let v = f(xs[i] + (j / n) * (xs[i + 1] - xs[i]));
      if (v > ceiling || v < floor) return true;
    }
  }
  return false;
}

// how far a station's chord describes the plate (distance to the nearest channel over half chord).
// near the caps the channel is ahead, not beside, so the crown's offset must be gone by then
const CHORD_TRUST_LO = 0.15;
const CHORD_TRUST_FULL = 0.5;
const CROWN_OFFSET_BAND = 0.2;

export function calcChordTrust(chordFrac: number): number {
  return smoothstep(chordFrac, CHORD_TRUST_LO, CHORD_TRUST_FULL);
}

export function calcCrownOffsetTrust(chordFrac: number): number {
  return smoothstep(chordFrac, CHORD_TRUST_FULL, CHORD_TRUST_FULL + CROWN_OFFSET_BAND);
}
