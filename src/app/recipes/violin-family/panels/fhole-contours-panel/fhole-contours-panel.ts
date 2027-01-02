import { Component } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { circleCircleIntersections, inscribeCircleWithinCircle, solveTangentCircleAndLine } from '../../../../helpers/math/draftMath';
import {
  angleFromCenter, arcOnSide, calcHalfSweep, circleOnSide, closestPointOnLine, dist, lineCircleIntersectionWithTolerance, lineDirection, lineFromPointAndAngle, lineNormal,
  normalizeRadians, placeCircleOnPointAtAngle, pointOnCircle, ptOnSide, roundToHundredth, roundToQuarter, signedDistanceFromPtToLine, signedRadianDelta, stepAlong, TURN, vecAtAngle,
} from '../../../../helpers/math/simpleGeometry';
import { pathFromArc, pathFromArcLongWay, pathFromLine, pathFromPolyline, pathsBounds, transformPath } from '../../../../helpers/math/pathMath';
import { unifyConnectedSvgPaths } from '../../../../helpers/math/pathVibes';
import {
  renderArcFromArc, renderArcFromArcFancy, renderArcHalo, renderCircle, renderPath, renderPointHalo, renderSegment, renderSegmentHalo, renderSheetMarks,
  renderSideSolveFailures,
} from '../../../../helpers/renderFuncs';
import { SheetMark } from '../../../../helpers/sheetDraft';
import { DraftError, needFields, readFailure, reportFailures } from '../../../../helpers/validators';
import { needsAboveZero, needsZeroOrMore, tipPastStem, tooLarge, tooSmall } from '../../../../docs/messages';
import { Arc, arcFromCircle, Circle, Line, Pt, Side } from '../../../../models/types';
import { NumberStepperDirective } from '../../../../shared/number-stepper';
import { SidePicker } from '../../../../shared/side-picker';
import { STROKE_WEIGHT } from '../../../../theme/palettes';
import { PanelPalette, ThemeService } from '../../../../theme/theme.service';
import { FholeContourParams, FholeCutParams, FholePlacementParams, FholeStemParams, RenderLayer, ViolinFamilyParams, ViolinFamilyToggleKey, ViolinFamilyViewFlags } from '../../violin-family-types';
import { isMirrored, leftSide, setMirrored } from '../../violin-family-sides';
import { SidedPanelBase } from '../panel-component-base';
import { solvedPlateContour } from '../plate-contour-panel/plate-contour-panel';
import { FholeArcKey, FholeContoursSolve } from '../../violin-family-solves';
import { FHOLE_SEED_RATIOS, FholeRatios } from '../../violin-family-seed';
import { FholeNotch, calcFholeNotches, renderFholeBounds, renderFholeNotches, renderFholePlate, renderFlutingEdgeGuide, calcStemEdgePoints } from '../fhole-placement-panel/fhole-placement-panel';

// The f-hole's curves, drawn between the eyes and the stem the placement panel sets:
//   U1, L1  the shoulders, from each eye round to the end of the hole
//   U2, L2  the arms, from the shoulders toward the stem (U21 and L21 when an arm is split in two)
//   U3, L3  the wings, back from each tip toward the stem
//   S1–S4   the join arcs: the four that round the arms and wings onto the stem

export type FholeHighlightKey = FholeArcKey | 'UCut' | 'LCut' | 'UTip' | 'LTip' | 'UEyeCut' | 'LEyeCut' | 'join';

@Component({
  selector: 'app-vf-f-hole-contours-panel',
  imports: [FormsModule, NumberStepperDirective, SidePicker],
  templateUrl: './fhole-contours-panel.html',
  styleUrls: ['../../../../sidebar.css', '../../violin-family.css'],
})
export class FHoleContoursPanel extends SidedPanelBase<'fHoleContours', FholeHighlightKey> {
  static readonly renderToggles: readonly ViolinFamilyToggleKey[] = ['showMeasurements', 'showModuleArcs', 'showBounds', 'showFlutingEdge'];
  protected readonly pal = ThemeService.getPalette('orchid');
  protected readonly stage = 'fHoleContours';

  // a split arm is seeded halfway along the plain one with the same radius, so turning it on moves nothing
  static seed(p: ViolinFamilyParams): void {
    if (p.fHoleContours || !p.fHoles) return;
    let f = p.fHoles;
    let r = FHOLE_SEED_RATIOS;
    let span = dist(f.UEye, f.LEye);
    p.fHoleContours = {
      U1R: Math.round(span * r.U1toEyeSpan),
      U1End: r.U1End,
      U2R: Math.round(span * r.U2toEyeSpan),
      U21DoubleArc: false,
      U21R: Math.round(span * r.U2toEyeSpan),
      U2Sweep: 0,
      U3R: Math.round(span * r.U3toEyeSpan),
      U3Angle: r.U3Angle,
      UCut: { angleOnEye: r.UCutAt, slope: r.UCutSlope, length: roundToQuarter(f.UEye.r * r.UCuttoUEye) },
      L1R: Math.round(span * r.L1toEyeSpan),
      L1End: r.L1End,
      L2R: Math.round(span * r.L2toEyeSpan),
      L21DoubleArc: false,
      L21R: Math.round(span * r.L2toEyeSpan),
      L2Sweep: 0,
      L3R: Math.round(span * r.L3toEyeSpan),
      L3Angle: r.L3Angle,
      LCut: { angleOnEye: r.LCutAt, slope: r.LCutSlope, length: roundToQuarter(f.LEye.r * r.LCuttoLEye) },
      stemArcR: Math.round(span * r.StoEyeSpan),
    };
    let s = solveFholeContours(p)!;
    if (s.U2) p.fHoleContours.U2Sweep = roundToHundredth(calcHalfSweep(s.U2) / TURN.degree);
    if (s.L2) p.fHoleContours.L2Sweep = roundToHundredth(calcHalfSweep(s.L2) / TURN.degree);
    // sides already split on the placement panel: the left takes its own contours now
    if (!isMirrored(p)) setMirrored(p, false);
  }

  // what the last draw solved, one solve for both sides while they are mirrored
  s!: Record<Side, FholeContoursSolve>;

  reportSolveFailures(): void {
    reportFholeFailures(this.s);
  }

  protected buildCanvasLayers(): RenderLayer[] {
    let p = this.params;
    let left = leftSide(p);
    let right = solveFholeContours(p)!;
    let shown: Side = this.sideMode === 'left' ? 'left' : 'right';
    this.s = { right, left: left === p ? right : solveFholeContours(left)! };
    this.shownFailures = this.s[shown].failures;
    let layers: RenderLayer[] = [renderFholePlate(p, solvedPlateContour(p), this.pal, null, true)];
    if (this.flags.showFlutingEdge) layers.push(renderFlutingEdgeGuide(p));
    for (let [side, q] of [['right', p], ['left', left]] as const) {
      let s = this.s[side];
      let editing = this.isEditing(side);
      if (this.flags.showBounds) layers.push(renderFholeBounds(q.fHoles!, side, this.pal));
      if (q.fHoles!.notches) layers.push(renderFholeNotches(q.fHoles!, s.LTip, side, editing ? this.pal.ink(2) : this.pal.neutral));
      layers.push(
        renderFholeContours(q, s, side, this.pal, this.flags, editing, editing ? this.highlightedPart : null),
        renderSideSolveFailures(s.failures, side, this.pal.alert),
      );
    }
    if (this.flags.showMeasurements) {
      let hole = defineFholePaths(p)[shown];
      let marks = buildFholeAngleMarks(this.sideParams.fHoles!, this.sideFields, this.s[shown], shown);
      if (hole) marks.push(buildFholeLengthMark(pathsBounds([hole]), shown));
      layers.push(renderSheetMarks(marks, this.pal.neutral, this.bodyScale));
    }
    return layers;
  }
}

// one hole's curves. Each end is tried alone, so a bad one leaves the other three drawn
export function solveFholeContours(p: ViolinFamilyParams): FholeContoursSolve | null {
  if (!p.fHoles || !p.fHoleContours) return null;
  let s: FholeContoursSolve = {
    U1: null, U2: null, U21: null, U3: null, L1: null, L2: null, L21: null, L3: null, S1: null, S2: null, S3: null, S4: null,
    UTip: null, LTip: null, path: null, failures: [],
  };

  try { solveUpperArm(p, s); } catch (e) { s.failures.push(readFailure(e, 'Upper arm')); }
  try { solveUpperWing(p, s); } catch (e) { s.failures.push(readFailure(e, 'Upper wing')); }
  try { solveLowerArm(p, s); } catch (e) { s.failures.push(readFailure(e, 'Lower arm')); }
  try { solveLowerWing(p, s); } catch (e) { s.failures.push(readFailure(e, 'Lower wing')); }

  // a half-solved hole won't close
  if (!s.failures.length) s.path = defineFholePath(p, s, false);
  return s;
}

// from the upper eye, over the top and down onto the stem's outer edge: U1, U2, S2
function solveUpperArm(p: ViolinFamilyParams, s: FholeContoursSolve): void {
  let { UEye, URise, stem } = p.fHoles!;
  let { U1R, U1End, U2R, U21DoubleArc, U21R, U2Sweep, stemArcR } = p.fHoleContours!;
  needFields('F-hole Placement', 'fHoles.UEye', UEye);
  needFields('F-hole Placement', 'fHoles', { URise });
  needFields('Upper arm', 'fHoleContours', { U1R, U1End, U2R, stemArcR });
  if (U21DoubleArc) needFields('Upper arm', 'fHoleContours', { U21R, U2Sweep });
  if (!(UEye.r > 0)) throw new DraftError(needsAboveZero('F-hole Placement', 'upper eye radius'), 'fHoles.UEye.r');
  if (U1R <= UEye.r) throw new DraftError(tooSmall('Upper arm', 'U1 radius'), 'fHoleContours.U1R');
  let { outer, inward } = solveStemEdges(stem);

  // U1 leaves the eye and ends where it's told to, with the hole's top as far up the stem as the rise
  let top = stem.angle * TURN.degree;
  let split = U21DoubleArc ? { r: U21R, after: U2Sweep * TURN.degree } : null;
  let U1 = solveShoulder(UEye, URise, top, U1R, U1End * TURN.degree, U2R, split);
  if (!U1) throw buildRiseMiss('upper rise', 'fHoles.URise', UEye, URise, top, U1R);
  s.U1 = U1;

  // U2 sits inside U1, touching it where U1 ends
  let U2 = arcFromCircle(inscribeCircleWithinCircle(U1, U2R, U1.end), U1.end);
  let U21: Arc | null = null;
  if (U21DoubleArc) {
    // U2 turns through its sweep, then U21 sits inside it the same way
    U2.end = U2.start - U2Sweep * TURN.degree;
    U21 = arcFromCircle(inscribeCircleWithinCircle(U2, U21R, U2.end), U2.end);
    s.U2 = U2;
  }

  // S2 touches the last of those arcs and the stem's outer edge
  let last = U21 ?? U2;
  let S2 = solveTangentCircleAndLine(outer, last, stemArcR, true, inward, stem.center);
  if (!S2 || S2.r < last.r) throw buildStemMiss(p, 'Upper arm', U21 ? 'U21' : 'U2', last, pointOnCircle(last, last.start), outer, inward);

  // we are just kissing the line, sometimes we miss due to floating points
  let landing = lineCircleIntersectionWithTolerance(outer, S2)[0];
  last.end = angleFromCenter(S2, last);
  s.U2 = U2;
  s.U21 = U21;
  s.S2 = arcFromCircle(S2, last.end, angleFromCenter(S2, landing));
}

// from the upper eye, out along the cut to the tip, and back onto the stem's inner edge: U3, S1
function solveUpperWing(p: ViolinFamilyParams, s: FholeContoursSolve): void {
  let { UEye, stem } = p.fHoles!;
  let { U3R, U3Angle, UCut, stemArcR } = p.fHoleContours!;
  needFields('F-hole Placement', 'fHoles.UEye', UEye);
  needFields('Upper wing', 'fHoleContours', { U3R, U3Angle, stemArcR });
  needFields('Upper wing', 'fHoleContours.UCut', UCut);
  if (!(UCut.length >= 0)) throw new DraftError(needsZeroOrMore('Upper wing', 'wing length'), 'fHoleContours.UCut.length');
  let { inner, inward } = solveStemEdges(stem);

  // the cut is a straight line from the eye
  let cutStart = pointOnCircle(UEye, UCut.angleOnEye * TURN.degree);
  let tip = stepAlong(cutStart, vecAtAngle(UCut.slope * TURN.degree), UCut.length);
  if (inward * signedDistanceFromPtToLine(tip, inner) <= 0) throw new DraftError(tipPastStem('Upper wing', 'upper eye'), 'fHoleContours.UCut.length', [], [[cutStart, tip]]);
  s.UTip = tip;

  // U3 ends at the tip, with its tangent there standing at the wing angle off the cut
  let U3End = (UCut.slope + 90 - U3Angle) * TURN.degree;
  let U3 = placeCircleOnPointAtAngle(U3R, tip, U3End);

  // S1 touches U3 and the stem's inner edge
  let S1 = solveTangentCircleAndLine(inner, U3, stemArcR, true, inward, stem.center);
  if (!S1 || S1.r < U3.r) throw buildStemMiss(p, 'Upper wing', 'U3', U3, tip, inner, inward);

  let join = circleCircleIntersections(S1, U3)[0];
  let landing = lineCircleIntersectionWithTolerance(inner, S1)[0];
  s.U3 = arcFromCircle(U3, angleFromCenter(U3, join), U3End);
  s.S1 = arcFromCircle(S1, angleFromCenter(S1, landing), angleFromCenter(S1, join));
}

// the upper arm turned upside down, landing on the stem's inner edge: L1, L2, S3
function solveLowerArm(p: ViolinFamilyParams, s: FholeContoursSolve): void {
  let { LEye, LRise, stem } = p.fHoles!;
  let { L1R, L1End, L2R, L21DoubleArc, L21R, L2Sweep, stemArcR } = p.fHoleContours!;
  needFields('F-hole Placement', 'fHoles.LEye', LEye);
  needFields('F-hole Placement', 'fHoles', { LRise });
  needFields('Lower arm', 'fHoleContours', { L1R, L1End, L2R, stemArcR });
  if (L21DoubleArc) needFields('Lower arm', 'fHoleContours', { L21R, L2Sweep });
  if (!(LEye.r > 0)) throw new DraftError(needsAboveZero('F-hole Placement', 'lower eye radius'), 'fHoles.LEye.r');
  if (L1R <= LEye.r) throw new DraftError(tooSmall('Lower arm', 'L1 radius'), 'fHoleContours.L1R');
  let { inner, outward } = solveStemEdges(stem);

  let top = (stem.angle + 180) * TURN.degree;
  let split = L21DoubleArc ? { r: L21R, after: L2Sweep * TURN.degree } : null;
  let L1 = solveShoulder(LEye, LRise, top, L1R, L1End * TURN.degree, L2R, split);
  if (!L1) throw buildRiseMiss('lower rise', 'fHoles.LRise', LEye, LRise, top, L1R);
  s.L1 = L1;

  let L2 = arcFromCircle(inscribeCircleWithinCircle(L1, L2R, L1.end), L1.end);
  let L21: Arc | null = null;
  if (L21DoubleArc) {
    L2.end = L2.start - L2Sweep * TURN.degree;
    L21 = arcFromCircle(inscribeCircleWithinCircle(L2, L21R, L2.end), L2.end);
    s.L2 = L2;
  }

  let last = L21 ?? L2;
  let S3 = solveTangentCircleAndLine(inner, last, stemArcR, true, outward, stem.center);
  if (!S3 || S3.r < last.r) throw buildStemMiss(p, 'Lower arm', L21 ? 'L21' : 'L2', last, pointOnCircle(last, last.start), inner, outward);

  let landing = lineCircleIntersectionWithTolerance(inner, S3)[0];
  last.end = angleFromCenter(S3, last);
  s.L2 = L2;
  s.L21 = L21;
  s.S3 = arcFromCircle(S3, last.end, angleFromCenter(S3, landing));
}

// the upper wing turned upside down, landing on the stem's outer edge: L3, S4
function solveLowerWing(p: ViolinFamilyParams, s: FholeContoursSolve): void {
  let { LEye, stem } = p.fHoles!;
  let { L3R, L3Angle, LCut, stemArcR } = p.fHoleContours!;
  needFields('F-hole Placement', 'fHoles.LEye', LEye);
  needFields('Lower wing', 'fHoleContours', { L3R, L3Angle, stemArcR });
  needFields('Lower wing', 'fHoleContours.LCut', LCut);
  if (!(LCut.length >= 0)) throw new DraftError(needsZeroOrMore('Lower wing', 'wing length'), 'fHoleContours.LCut.length');
  let { outer, outward } = solveStemEdges(stem);

  let cutStart = pointOnCircle(LEye, LCut.angleOnEye * TURN.degree);
  let tip = stepAlong(cutStart, vecAtAngle(LCut.slope * TURN.degree), LCut.length);
  if (outward * signedDistanceFromPtToLine(tip, outer) <= 0) throw new DraftError(tipPastStem('Lower wing', 'lower eye'), 'fHoleContours.LCut.length', [], [[cutStart, tip]]);
  s.LTip = tip;

  let L3End = (LCut.slope - 90 + L3Angle) * TURN.degree;
  let L3 = placeCircleOnPointAtAngle(L3R, tip, L3End);

  let S4 = solveTangentCircleAndLine(outer, L3, stemArcR, true, outward, stem.center);
  if (!S4 || S4.r < L3.r) throw buildStemMiss(p, 'Lower wing', 'L3', L3, tip, outer, outward);

  let join = circleCircleIntersections(S4, L3)[0];
  let landing = lineCircleIntersectionWithTolerance(outer, S4)[0];
  s.L3 = arcFromCircle(L3, angleFromCenter(L3, join), L3End);
  s.S4 = arcFromCircle(S4, angleFromCenter(S4, landing), angleFromCenter(S4, join));
}

// the arc from the eye round to where the shoulder ends. `top` is the direction the rise is measured
// in, up the stem for U1 and down it for L1
export function solveShoulder(eye: Circle, rise: number, top: number, r: number, end: number, armR: number, split: { r: number; after: number } | null): Arc | null {
  // work along the stem and across it, so its lean doesn't matter
  let up = vecAtAngle(top);
  let across = vecAtAngle(top - TURN.quarter);

  // how far the shoulder, and then the arm, stops short of the top. Below zero it has gone over
  let shoulderShort = signedRadianDelta(end - top);
  let armShort = split ? shoulderShort - split.after : 0;

  // how high the arm's centre stands above the shoulder's, and the split arm's above the arm's
  let armUp = (r - armR) * Math.cos(shoulderShort);
  let splitUp = split ? (armR - split.r) * Math.cos(armShort) : 0;

  // the arc that goes over the top touches the rise, which sets the height of the shoulder's centre
  let height = eye.r + rise;
  let centerUp: number;
  if (shoulderShort <= 0) centerUp = height - r;
  else if (armShort <= 0) centerUp = height - armR - armUp;
  else centerUp = height - split!.r - splitUp - armUp;

  // the eye touches the shoulder from inside, so their centres are r - eye.r apart. That is the long
  // side of a right triangle, with centerUp and centerAcross the other two
  let apart = r - eye.r;
  if (apart <= 0 || Math.abs(centerUp) > apart) return null;
  let centerAcross = Math.sqrt(apart * apart - centerUp * centerUp);
  let center = stepAlong(stepAlong(eye, up, centerUp), across, centerAcross);

  // an arc is drawn the short way round, so it can't turn past a half circle
  let start = angleFromCenter(center, eye);
  if (normalizeRadians(start - end) > TURN.half) return null;
  return new Arc(center.x, center.y, r, start, signedRadianDelta(end));
}

// the stem's two edges as lines, and which side of them faces the centre of the instrument. A line's
// normal swaps sides as the stem passes upright, so that is read off it
function solveStemEdges(stem: FholeStemParams): { inner: Line; outer: Line; inward: 1 | -1; outward: 1 | -1 } {
  needFields('F-hole Placement', 'fHoles.stem.center', stem.center);
  needFields('F-hole Placement', 'fHoles.stem', { width: stem.width, angle: stem.angle });
  let edges = calcStemEdgePoints(stem);
  let inner = lineFromPointAndAngle(edges.inner, stem.angle * TURN.degree);
  let outer = lineFromPointAndAngle(edges.outer, stem.angle * TURN.degree);
  let facesCenter = lineNormal(outer).x < 0;
  return { inner, outer, inward: facesCenter ? 1 : -1, outward: facesCenter ? -1 : 1 };
}

// both holes' outlines, null where one doesn't close
export function defineFholePaths(p: ViolinFamilyParams): Record<Side, string | null> {
  let left = leftSide(p);
  let s = solveFholeContours(p);
  let leftS = left === p ? s : solveFholeContours(left);
  return { right: s?.path ?? null, left: leftS?.path ? defineFholePath(left, leftS, true) : null };
}

// the solved arcs joined into one closed outline, or null while any is missing. `flip` mirrors it
export function defineFholePath(p: ViolinFamilyParams, s: FholeContoursSolve, flip: boolean, renderEyes = true): string | null {
  const f = p.fHoles!;
  const k = p.fHoleContours!;
  const needed = [s.U1, s.U2, s.U3, s.L1, s.L2, s.L3, s.S1, s.S2, s.S3, s.S4, ...(k.U21DoubleArc ? [s.U21] : []), ...(k.L21DoubleArc ? [s.L21] : [])];
  if (needed.some(arc => !arc) || !s.UTip || !s.LTip) return null;
  const upperCutAngle = k.UCut.angleOnEye * TURN.degree;
  const lowerCutAngle = k.LCut.angleOnEye * TURN.degree;

  const upperEyeJoin = circleCircleIntersections(f.UEye, s.U1!)[0];
  const upperEyeArc = new Arc(f.UEye.x, f.UEye.y, f.UEye.r, angleFromCenter(f.UEye, upperEyeJoin), upperCutAngle);
  const upperCutPt = pointOnCircle(f.UEye, upperCutAngle);

  const lowerEyeJoin = circleCircleIntersections(f.LEye, s.L1!)[0];
  const lowerEyeArc = new Arc(f.LEye.x, f.LEye.y, f.LEye.r, angleFromCenter(f.LEye, lowerEyeJoin), lowerCutAngle);
  const lowerCutPt = pointOnCircle(f.LEye, lowerCutAngle);

  const outerStemTop = pointOnCircle(s.S2!, s.S2!.end);
  const outerStemBottom = pointOnCircle(s.S4!, s.S4!.start);
  const innerStemTop = pointOnCircle(s.S1!, s.S1!.start);
  const innerStemBottom = pointOnCircle(s.S3!, s.S3!.end);
  const notches = f.notches ? calcFholeNotches(f, s.LTip) : null;

  const paths = [
    renderEyes ? pathFromArcLongWay(upperEyeArc) : pathFromArc(upperEyeArc),
    pathFromArc(s.U1!),
    pathFromArc(s.U2!),
    ...(k.U21DoubleArc ? [pathFromArc(s.U21!)] : []),
    pathFromArc(s.S2!),
    pathFromPolyline([outerStemTop, ...(notches?.outer ? calcNotchOnRun(notches.outer, outerStemTop, outerStemBottom) : []), outerStemBottom]),
    pathFromArc(s.S4!),
    pathFromArc(s.L3!),
    ...(k.LCut.length > 0 ? [pathFromLine(s.LTip, lowerCutPt)] : []),
    renderEyes ? pathFromArcLongWay(lowerEyeArc) : pathFromArc(lowerEyeArc),
    pathFromArc(s.L1!),
    pathFromArc(s.L2!),
    ...(k.L21DoubleArc ? [pathFromArc(s.L21!)] : []),
    pathFromArc(s.S3!),
    pathFromPolyline([innerStemBottom, ...(notches ? calcNotchOnRun(notches.inner, innerStemBottom, innerStemTop) : []), innerStemTop]),
    pathFromArc(s.S1!),
    pathFromArc(s.U3!),
    ...(k.UCut.length > 0 ? [pathFromLine(s.UTip, upperCutPt)] : []),
  ];

  const path = unifyConnectedSvgPaths(paths);
  return flip ? transformPath(path, [-1, 0, 0, 1, 0, 0]) : path;
}

// a notch's three points, in the order the run passes them. One too wide for the run shrinks to fit,
// and one centred off the run isn't cut
function calcNotchOnRun(n: FholeNotch, from: Pt, to: Pt): Pt[] {
  const lo = Math.min(from.y, to.y), hi = Math.max(from.y, to.y);
  if (n.apex.y < lo || n.apex.y > hi) return [];
  const k = Math.min(1, (hi - n.apex.y) / (n.top.y - n.apex.y), (n.apex.y - lo) / (n.apex.y - n.bottom.y));
  const m = new Pt((n.top.x + n.bottom.x) / 2, (n.top.y + n.bottom.y) / 2);
  const v = [n.top, n.apex, n.bottom].map(pt => new Pt(m.x + (pt.x - m.x) * k, m.y + (pt.y - m.y) * k));
  return from.y > to.y ? v : v.reverse();
}

// one side's hole, in the panel's inks on the side being edited and grey on the other
export const renderFholeContours = (
  p: ViolinFamilyParams,
  s: FholeContoursSolve,
  side: Side,
  pal: PanelPalette,
  flags: Pick<ViolinFamilyViewFlags, 'showModuleArcs'>,
  currentModule: boolean,
  highlighted: { key: FholeHighlightKey; color: string } | null,
) => (g: any, ui: any): void => {
  let f = p.fHoles!;
  let k = p.fHoleContours!;
  let showArcs = currentModule && flags.showModuleArcs;
  let upper = pal.ink(1);
  let upperFaint = pal.ink(1).faint(3);
  let upperWing = pal.ink(1).faint(-3);
  let lower = pal.ink(0);
  let lowerFaint = pal.ink(0).faint(3);
  let lowerSecond = pal.ink(0).faint(-2);
  let lowerWing = pal.ink(0).faint(-3);
  let stem = pal.ink(2);

  if (highlighted) {
    if (highlighted.key === 'UCut' || highlighted.key === 'LCut') {
      let tip = highlighted.key === 'UCut' ? s.UTip : s.LTip;
      let cutStart = highlighted.key === 'UCut' ? pointOnCircle(f.UEye, k.UCut.angleOnEye * TURN.degree) : pointOnCircle(f.LEye, k.LCut.angleOnEye * TURN.degree);
      if (tip) renderSegmentHalo(ptOnSide(cutStart, side), ptOnSide(tip, side), highlighted.color)(g, ui);
    }
    else if (highlighted.key === 'UTip') {
      if (s.UTip) renderPointHalo(ptOnSide(s.UTip, side), highlighted.color)(g, ui);
    }
    else if (highlighted.key === 'LTip') {
      if (s.LTip) renderPointHalo(ptOnSide(s.LTip, side), highlighted.color)(g, ui);
    }
    else if (highlighted.key === 'UEyeCut') renderPointHalo(ptOnSide(pointOnCircle(f.UEye, k.UCut.angleOnEye * TURN.degree), side), highlighted.color)(g, ui);
    else if (highlighted.key === 'LEyeCut') renderPointHalo(ptOnSide(pointOnCircle(f.LEye, k.LCut.angleOnEye * TURN.degree), side), highlighted.color)(g, ui);
    else if (highlighted.key === 'join') {
      if (s.S1) renderArcHalo(arcOnSide(s.S1, side), highlighted.color)(g, ui);
      if (s.S2) renderArcHalo(arcOnSide(s.S2, side), highlighted.color)(g, ui);
      if (s.S3) renderArcHalo(arcOnSide(s.S3, side), highlighted.color)(g, ui);
      if (s.S4) renderArcHalo(arcOnSide(s.S4, side), highlighted.color)(g, ui);
    }
    else {
      let arc = s[highlighted.key];
      if (arc) renderArcHalo(arcOnSide(arc, side), highlighted.color)(g, ui);
    }
  }

  if (showArcs) {
    if (s.U1) renderArcFromArcFancy(arcOnSide(s.U1, side), upperFaint)(g, ui);
    if (s.U2) renderArcFromArcFancy(arcOnSide(s.U2, side), upper)(g, ui);
    if (k.U21DoubleArc && s.U21) renderArcFromArcFancy(arcOnSide(s.U21, side), upperFaint)(g, ui);
    if (s.U3) renderArcFromArcFancy(arcOnSide(s.U3, side), upperWing)(g, ui);
    if (s.S2) renderArcFromArcFancy(arcOnSide(s.S2, side), stem)(g, ui);
    if (s.S1) renderArcFromArcFancy(arcOnSide(s.S1, side), stem)(g, ui);
    if (s.L1) renderArcFromArcFancy(arcOnSide(s.L1, side), lowerFaint)(g, ui);
    if (s.L2) renderArcFromArcFancy(arcOnSide(s.L2, side), lower)(g, ui);
    if (k.L21DoubleArc && s.L21) renderArcFromArcFancy(arcOnSide(s.L21, side), lowerSecond)(g, ui);
    if (s.L3) renderArcFromArcFancy(arcOnSide(s.L3, side), lowerWing)(g, ui);
    if (s.S4) renderArcFromArcFancy(arcOnSide(s.S4, side), stem)(g, ui);
    if (s.S3) renderArcFromArcFancy(arcOnSide(s.S3, side), stem)(g, ui);
  }

  let upperTrace = currentModule ? upper : pal.neutral;
  let upperFaintTrace = currentModule ? upperFaint : pal.neutral;
  let upperWingTrace = currentModule ? upperWing : pal.neutral;
  let lowerTrace = currentModule ? lower : pal.neutral;
  let lowerFaintTrace = currentModule ? lowerFaint : pal.neutral;
  let lowerSecondTrace = currentModule ? lowerSecond : pal.neutral;
  let lowerWingTrace = currentModule ? lowerWing : pal.neutral;
  let stemTrace = currentModule ? stem : pal.neutral;
  let cutTrace = currentModule ? pal.ink(3) : pal.neutral;
  let runTrace = currentModule ? pal.ink(2).faint(3) : pal.neutral;

  if (s.U1) renderArcFromArc(arcOnSide(s.U1, side), upperFaintTrace, STROKE_WEIGHT.trace)(g, ui);
  if (s.U2) renderArcFromArc(arcOnSide(s.U2, side), upperTrace, STROKE_WEIGHT.trace)(g, ui);
  if (k.U21DoubleArc && s.U21) renderArcFromArc(arcOnSide(s.U21, side), upperFaintTrace, STROKE_WEIGHT.trace)(g, ui);
  if (s.U3) renderArcFromArc(arcOnSide(s.U3, side), upperWingTrace, STROKE_WEIGHT.trace)(g, ui);
  if (s.S2) renderArcFromArc(arcOnSide(s.S2, side), stemTrace, STROKE_WEIGHT.trace)(g, ui);
  if (s.S1) renderArcFromArc(arcOnSide(s.S1, side), stemTrace, STROKE_WEIGHT.trace)(g, ui);
  if (s.L1) renderArcFromArc(arcOnSide(s.L1, side), lowerFaintTrace, STROKE_WEIGHT.trace)(g, ui);
  if (s.L2) renderArcFromArc(arcOnSide(s.L2, side), lowerTrace, STROKE_WEIGHT.trace)(g, ui);
  if (k.L21DoubleArc && s.L21) renderArcFromArc(arcOnSide(s.L21, side), lowerSecondTrace, STROKE_WEIGHT.trace)(g, ui);
  if (s.L3) renderArcFromArc(arcOnSide(s.L3, side), lowerWingTrace, STROKE_WEIGHT.trace)(g, ui);
  if (s.S4) renderArcFromArc(arcOnSide(s.S4, side), stemTrace, STROKE_WEIGHT.trace)(g, ui);
  if (s.S3) renderArcFromArc(arcOnSide(s.S3, side), stemTrace, STROKE_WEIGHT.trace)(g, ui);

  if (s.UTip) renderSegment(ptOnSide(pointOnCircle(f.UEye, k.UCut.angleOnEye * TURN.degree), side), ptOnSide(s.UTip, side), cutTrace, STROKE_WEIGHT.trace)(g, ui);
  if (s.LTip) renderSegment(ptOnSide(pointOnCircle(f.LEye, k.LCut.angleOnEye * TURN.degree), side), ptOnSide(s.LTip, side), cutTrace, STROKE_WEIGHT.trace)(g, ui);

  if (s.S2 && s.S4) renderSegment(ptOnSide(pointOnCircle(s.S2, s.S2.end), side), ptOnSide(pointOnCircle(s.S4, s.S4.start), side), runTrace, STROKE_WEIGHT.trace)(g, ui);
  if (s.S1 && s.S3) renderSegment(ptOnSide(pointOnCircle(s.S1, s.S1.start), side), ptOnSide(pointOnCircle(s.S3, s.S3.end), side), runTrace, STROKE_WEIGHT.trace)(g, ui);

  renderFholeEye(f.UEye, s.U1, k.UCut.angleOnEye, side, upperTrace)(g, ui);
  renderFholeEye(f.LEye, s.L1, k.LCut.angleOnEye, side, lowerTrace)(g, ui);
};

// the eye from its shoulder round to its cut, or a whole circle while the shoulder isn't drawn
const renderFholeEye = (circle: Circle, shoulder: Arc | null, angleOnEye: number, side: Side, color: string) => (g: any, ui: any): void => {
  if (!shoulder) {
    renderCircle(circleOnSide(circle, side), color)(g, ui);
    return;
  }
  let joinPt = circleCircleIntersections(circle, shoulder)[0];
  let eyeArc = new Arc(circle.x, circle.y, circle.r, angleFromCenter(circle, joinPt), angleOnEye * TURN.degree);
  renderArcFromArc(arcOnSide(eyeArc, side), color, STROKE_WEIGHT.trace, true)(g, ui);
};

// a hole's length, outside it. The figure stands above the middle, clear of the plate's edge where it
// crosses the line
export function buildFholeLengthMark(b: ReturnType<typeof pathsBounds>, side: Side): SheetMark {
  let outer = side === 'left' ? b.minX : b.maxX;
  return { kind: 'dimension', from: new Pt(outer, b.minY), to: new Pt(outer, b.maxY), offset: side === 'left' ? 9 : -9, textAt: 0.66 };
}

// the angle fields marked on the hole: each cut's place on its eye, its slope from level, and the
// wing against the cut. `k` holds the side's own values as typed
export function buildFholeAngleMarks(f: FholePlacementParams, k: FholeContourParams, s: FholeContoursSolve, side: Side): SheetMark[] {
  let up: 1 | -1 = side === 'left' ? -1 : 1;
  let down: 1 | -1 = side === 'left' ? 1 : -1;
  // the figures all lead off toward the joint, where the plate is clear
  return [
    ...buildCutAngleMarks(circleOnSide(f.UEye, side), k.UCut, s.UTip && ptOnSide(s.UTip, side), s.U3 && arcOnSide(s.U3, side), up,
      { eye: new Pt(-7 * up, 2), slope: new Pt(-8 * up, 7), wing: new Pt(-6 * up, 11) }),
    ...buildCutAngleMarks(circleOnSide(f.LEye, side), k.LCut, s.LTip && ptOnSide(s.LTip, side), s.L3 && arcOnSide(s.L3, side), down,
      { eye: new Pt(-17 * up, 5), slope: new Pt(-7 * up, -9), wing: new Pt(-9 * up, 0) }),
  ];
}

// `leads` is how far each figure stands off its arc, mm on the paper
function buildCutAngleMarks(eye: Circle, cut: FholeCutParams, tip: Pt | null, wing: Arc | null, turn: 1 | -1, leads: { eye: Pt; slope: Pt; wing: Pt }): SheetMark[] {
  let at = cut.angleOnEye * TURN.degree;
  let cutStart = pointOnCircle(eye, at);
  let marks: SheetMark[] = [{ kind: 'angle', at: eye, base: 0, turn: normalizeRadians(at), radius: eye.r * 1.6, dx: leads.eye.x, dy: leads.eye.y }];
  if (!tip) return marks;
  marks.push({ kind: 'angle', at: cutStart, base: 0, turn: cut.slope * TURN.degree, radius: cut.length * 0.5, dx: leads.slope.x, dy: leads.slope.y });
  if (!wing) return marks;
  // from the wing's tangent at the tip round to the cut
  let tangent = wing.end + turn * TURN.quarter;
  let back = angleFromCenter(tip, cutStart);
  marks.push({ kind: 'angle', at: tip, base: turn > 0 ? tangent : back, turn: normalizeRadians(turn * (back - tangent)), radius: cut.length * 0.6, dx: leads.wing.x, dy: leads.wing.y });
  return marks;
}

// both holes in grey, for the other panels that draw the top. A hole that doesn't close isn't drawn
export const renderFholes = (p: ViolinFamilyParams, pal: PanelPalette) => (g: any, ui: any): void => {
  let { right, left } = defineFholePaths(p);
  if (right) renderPath(right, pal.neutral, STROKE_WEIGHT.trace)(g, ui);
  if (left) renderPath(left, pal.neutral, STROKE_WEIGHT.trace)(g, ui);
};

// every radius read back against the eye span, as the seed drew them
export function calcFholeContoursRatios(p: ViolinFamilyParams): Partial<FholeRatios> {
  let f = p.fHoles;
  let k = p.fHoleContours;
  if (!f || !k) return {};
  let span = dist(f.UEye, f.LEye);
  return {
    UCuttoUEye: k.UCut.length / f.UEye.r,
    LCuttoLEye: k.LCut.length / f.LEye.r,
    StoEyeSpan: k.stemArcR / span,
    U1toEyeSpan: k.U1R / span,
    U2toEyeSpan: k.U2R / span,
    U3toEyeSpan: k.U3R / span,
    L1toEyeSpan: k.L1R / span,
    L2toEyeSpan: k.L2R / span,
    L3toEyeSpan: k.L3R / span,
  };
}

// the placement panel reports these too
export function reportFholeFailures(s: Record<Side, FholeContoursSolve>): void {
  if (s.left === s.right) return reportFailures(s.right.failures, 'F-hole Contours');
  reportFailures(s.left.failures, 'F-hole Contours, Left');
  reportFailures(s.right.failures, 'F-hole Contours, Right');
}

// a shoulder that can't reach the rise
function buildRiseMiss(name: string, field: string, eye: Circle, rise: number, top: number, shoulderR: number): DraftError {
  let up = vecAtAngle(top);
  let across = vecAtAngle(top - TURN.quarter);
  let center = stepAlong(eye, up, shoulderR - eye.r);
  let bound = stepAlong(eye, up, eye.r + rise);
  return new DraftError(
    eye.r + rise > shoulderR ? tooLarge('F-hole Placement', name) : tooSmall('F-hole Placement', name),
    field,
    [new Circle(center.x, center.y, shoulderR)],
    [[stepAlong(bound, across, -shoulderR), stepAlong(bound, across, shoulderR)]],
  );
}

// a stem arc has to go round `arc` to reach the stem. Either `arc` already crosses the stem's edge, or
// it stands clear and the stem arc is too small to span the gap. `from` is the point `arc` springs from
function buildStemMiss(p: ViolinFamilyParams, section: string, key: FholeArcKey, arc: Circle, from: Pt, edge: Line, side: 1 | -1): DraftError {
  let { UEye, LEye, stem } = p.fHoles!;
  let middle = closestPointOnLine(stem.center, edge).point;
  let half = dist(UEye, LEye) / 2;
  let edgeSegment: [Pt, Pt] = [stepAlong(middle, lineDirection(edge), -half), stepAlong(middle, lineDirection(edge), half)];

  let gap = side * signedDistanceFromPtToLine(arc, edge) - arc.r;
  if (gap >= 0) return new DraftError(tooSmall(section, 'join arc radius', arc.r + gap / 2), 'fHoleContours.stemArcR', [arc], [edgeSegment]);

  // the gap closes evenly as the radius grows, starting from the gap at `from`, so where it reaches
  // zero is the largest radius that fits
  let room = side * signedDistanceFromPtToLine(from, edge);
  let largest = room > 0 ? arc.r * room / (room - gap) : undefined;
  return new DraftError(tooLarge(section, `${key} radius`, largest), `fHoleContours.${key}R`, [arc], [edgeSegment]);
}
