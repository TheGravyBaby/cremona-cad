import { Component } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { circleCircleIntersections, inscribeCircleWithinCircle, solveTangentCircleAndLine } from '../../../../helpers/math/draftMath';
import {
  angleFromCenter, arcOnSide, circleOnSide, dist, lineCircleIntersectionWithTolerance, lineFromPointAndAngle, stepAlong,
  normalizeRadians, placeCircleOnPointAtAngle, pointOnCircle, ptOnSide, signedArcSweep, signedRadianDelta, solveSineSum, lineNormal, TURN, vecAtAngle,
} from '../../../../helpers/math/simpleGeometry';
import { pathFromArc, pathFromArcLongWay, pathFromLine, pathFromPolyline, transformPath } from '../../../../helpers/math/pathMath';
import { unifyConnectedSvgPaths } from '../../../../helpers/math/pathVibes';
import {
  AngleMarkSize, renderAngle, renderArcFromArc, renderArcFromArcFancy, renderArcHalo, renderCircle, renderPath, renderPointHalo, renderSegment,
  renderSideSolveFailures,
} from '../../../../helpers/renderFuncs';
import { buildBlankMiss, reportFailures, solveSection } from '../../../../helpers/validators';
import { tooLarge, tooSmall } from '../../../../docs/messages';
import { Arc, Circle, Line, Pt, Side } from '../../../../models/types';
import { NumberStepperDirective } from '../../../../shared/number-stepper';
import { SidePicker } from '../../../../shared/side-picker';
import { STROKE_WEIGHT } from '../../../../theme/palettes';
import { PanelPalette, ThemeService } from '../../../../theme/theme.service';
import { FholeContourParams, FholeCutParams, FholePlacementParams, RenderLayer, ViolinFamilyParams, ViolinFamilyToggleKey, ViolinFamilyViewFlags } from '../../violin-family-types';
import { isMirrored, leftSide, setMirrored } from '../../violin-family-sides';
import { SidedPanelBase } from '../panel-component-base';
import { solvedPlateContour } from '../plate-contour-panel/plate-contour-panel';
import { FholeArcKey, FholeContoursSolve, FholeFailure } from '../../violin-family-solves';
import { FHOLE_SEED_RATIOS, FholeRatios } from '../../violin-family-seed';
import { FholeNotch, calcFholeNotches, renderFholeBounds, roundToQuarter, renderFholeNotches, renderFholePlate, renderFlutingEdgeGuide, calcStemEdgePoints, calcStemLean } from '../fhole-placement-panel/fhole-placement-panel';

// The f-hole contours: what bends between the eyes and the stem. From each eye a shoulder (U1/L1)
// springs tangent and turns up to the hole's bound, an arm (U2/L2, or a compound pair) carries on
// round, and a stem arc (S2/S3) lands it on the stem's edge; from each eye's cut a wing (U3/L3)
// reaches the tip and another stem arc (S1/S4) lands that on the other edge. Eyes and stem are the
// placement panel's; this one only bends what runs between. Panel and render, then solve.

// UCut/LCut take a point halo; the rest take an arc halo
export type FholeHighlightKey = FholeArcKey | 'UCut' | 'LCut';

function calcHalfSweep(arm: Arc | null): number {
  return arm ? Math.round(Math.abs(signedArcSweep(arm)) / 2 / TURN.degree * 100) / 100 : 0;
}

@Component({
  selector: 'app-vf-f-hole-contours-panel',
  imports: [FormsModule, NumberStepperDirective, SidePicker],
  templateUrl: './fhole-contours-panel.html',
  styleUrls: ['../../../../sidebar.css', '../../violin-family.css'],
})
export class FHoleContoursPanel extends SidedPanelBase<'fHoleContours', FholeHighlightKey, FholeRatios> {
  static readonly renderToggles: readonly ViolinFamilyToggleKey[] = ['showFholeBounds', 'showModuleArcs', 'showFlutingEdge', 'showModuleGuides'];
  protected readonly pal = ThemeService.getPalette('orchid');
  protected readonly stage = 'fHoleContours';

  // the Stradivari-pattern hole in FHOLE_SEED_RATIOS: every radius a fraction of the eye span,
  // each cut a fraction of its eye, and the takeoff angles as drawn. A compound arm is seeded split halfway along the sweep the plain arm draws, so turning
  // it on changes nothing until a radius does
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
    p.fHoleContours.U2Sweep = calcHalfSweep(s.U2);
    p.fHoleContours.L2Sweep = calcHalfSweep(s.L2);
    // sides split before the contours were drafted: the left takes its own now
    if (!isMirrored(p)) setMirrored(p, false);
  }

  // what the last draw solved, one solve for both sides while nothing is split; reportSolveFailures()
  // reads it rather than solving again
  s!: Record<Side, FholeContoursSolve>;

  reportSolveFailures(): void {
    reportFholeFailures(this.s);
  }

  protected buildCanvasLayers(): RenderLayer[] {
    let p = this.params;
    let left = leftSide(p);
    let right = solveFholeContours(p)!;
    this.s = { right, left: left === p ? right : solveFholeContours(left)! };
    this.ratios = calcFholeContoursRatios(this.sideParams);
    let layers: RenderLayer[] = [renderFholePlate(p, solvedPlateContour(p), this.pal, null, true)];
    if (this.flags.showFlutingEdge) layers.push(renderFlutingEdgeGuide(p));
    if (this.flags.showModuleGuides) {
      let side: Side = this.sideMode === 'left' ? 'left' : 'right';
      layers.push(renderFholeAngleGuides(this.sideParams.fHoles!, this.sideFields, this.s[side], side, this.pal));
    }
    for (let [side, q] of [['right', p], ['left', left]] as const) {
      let s = this.s[side];
      let editing = this.isEditing(side);
      if (this.flags.showFholeBounds) layers.push(renderFholeBounds(q.fHoles!, side, this.pal));
      if (q.fHoles!.notches) layers.push(renderFholeNotches(q.fHoles!, s.LTip, side, editing ? this.pal.ink(2) : this.pal.neutral));
      layers.push(
        renderFholeContours(q, s, side, this.pal, this.flags, editing, editing ? this.highlightedPart : null),
        renderSideSolveFailures(s.failures, side, this.pal.alert),
      );
    }
    return layers;
  }
}

// either hole can fail alone once the sides are split. The placement panel reports these too
export function reportFholeFailures(s: Record<Side, FholeContoursSolve>): void {
  if (s.left === s.right) return reportFailures(s.right.failures, 'F-hole Contours');
  reportFailures(s.left.failures, 'F-hole Contours, Left');
  reportFailures(s.right.failures, 'F-hole Contours, Right');
}

const FHOLE_ANGLE_MARK: AngleMarkSize = { strokeWidth: 1, arrowLen: 1, arrowHalfWidth: 0.35, overshoot: 0.5, textGap: 1.5, fontSize: 2 };

const renderHoleAngleGuides = (eye: Circle, cut: FholeCutParams, tip: Pt | null, wing: Arc | null, turn: 1 | -1, wingInk: string, pal: PanelPalette) => (g: any, ui: any): void => {
  let cutStart = pointOnCircle(eye, cut.angleOnEye * TURN.degree);
  renderAngle(eye, new Pt(eye.x + eye.r, eye.y), cutStart, eye.r * 1.6, pal.ink(3), FHOLE_ANGLE_MARK)(g, ui);
  if (!tip) return;
  // the slope reads clockwise below level, so the sweep runs from the cut up to level there
  let level = new Pt(cutStart.x + cut.length, cutStart.y);
  if (cut.slope >= 0) renderAngle(cutStart, level, tip, cut.length * 0.5, pal.ink(3), FHOLE_ANGLE_MARK)(g, ui);
  else renderAngle(cutStart, tip, level, cut.length * 0.5, pal.ink(3), FHOLE_ANGLE_MARK)(g, ui);
  if (!wing) return;
  // the wing's tangent at the tip, heading back along the wing toward the stem
  let heading = wing.end + turn * TURN.quarter;
  let along = new Pt(tip.x + Math.cos(heading) * cut.length, tip.y + Math.sin(heading) * cut.length);
  if (turn > 0) renderAngle(tip, along, cutStart, cut.length * 0.6, wingInk, FHOLE_ANGLE_MARK)(g, ui);
  else renderAngle(tip, cutStart, along, cut.length * 0.6, wingInk, FHOLE_ANGLE_MARK)(g, ui);
};

// how the angle fields read, marked on the hole being edited as the toolbox's angle tool would mark
// them: at each eye the cut's seat from the eye's level ray and its slope from level at the
// cut's start, and at each tip the wing against the cut. Sized in mm so they zoom with the hole.
// `k` is the side's own values as typed, so on either side a bearing is marked from the same level
export const renderFholeAngleGuides = (f: FholePlacementParams, k: FholeContourParams, s: FholeContoursSolve, side: Side, pal: PanelPalette) => (g: any, ui: any): void => {
  let up: 1 | -1 = side === 'left' ? -1 : 1;
  let down: 1 | -1 = side === 'left' ? 1 : -1;
  renderHoleAngleGuides(circleOnSide(f.UEye, side), k.UCut, s.UTip && ptOnSide(s.UTip, side), s.U3 && arcOnSide(s.U3, side), up, pal.ink(1).faint(-3), pal)(g, ui);
  renderHoleAngleGuides(circleOnSide(f.LEye, side), k.LCut, s.LTip && ptOnSide(s.LTip, side), s.L3 && arcOnSide(s.L3, side), down, pal.ink(0).faint(-3), pal)(g, ui);
};

// the eye as the arc that is left of it, a whole circle until its shoulder has solved
const renderFholeEye = (circle: Circle, shoulder: Arc | null, angleOnEye: number, side: Side, color: string) => (g: any, ui: any): void => {
  if (!shoulder) {
    renderCircle(circleOnSide(circle, side), color)(g, ui);
    return;
  }
  let joinPt = circleCircleIntersections(circle, shoulder)[0];
  let eyeArc = new Arc(circle.x, circle.y, circle.r, angleFromCenter(circle, joinPt), angleOnEye * TURN.degree);
  renderArcFromArc(arcOnSide(eyeArc, side), color, STROKE_WEIGHT.trace, true)(g, ui);
};

// one side's hole, its arcs in their own inks while the panel edits that side, each eye drawn as the arc that is left of it
// between its shoulder and its cut, the two straight runs along the stem between the stem arcs,
// and the cuts out to their tips; grey while it edits the other. An arc whose section failed
// isn't drawn, and its eye stays a whole circle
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
  let lowerWing = pal.ink(0).faint(-3);
  let stem = pal.ink(2);

  if (highlighted) {
    if (highlighted.key === 'UCut' || highlighted.key === 'LCut') {
      let tip = highlighted.key === 'UCut' ? s.UTip : s.LTip;
      if (tip) renderPointHalo(ptOnSide(tip, side), highlighted.color)(g, ui);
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
    if (k.L21DoubleArc && s.L21) renderArcFromArcFancy(arcOnSide(s.L21, side), lowerFaint)(g, ui);
    if (s.L3) renderArcFromArcFancy(arcOnSide(s.L3, side), lowerWing)(g, ui);
    if (s.S4) renderArcFromArcFancy(arcOnSide(s.S4, side), stem)(g, ui);
    if (s.S3) renderArcFromArcFancy(arcOnSide(s.S3, side), stem)(g, ui);
  }

  let upperTrace = currentModule ? upper : pal.neutral;
  let upperFaintTrace = currentModule ? upperFaint : pal.neutral;
  let upperWingTrace = currentModule ? upperWing : pal.neutral;
  let lowerTrace = currentModule ? lower : pal.neutral;
  let lowerFaintTrace = currentModule ? lowerFaint : pal.neutral;
  let lowerWingTrace = currentModule ? lowerWing : pal.neutral;
  let stemTrace = currentModule ? stem : pal.neutral;
  let cutTrace = currentModule ? pal.ink(3) : pal.neutral;
  // the straight runs between the stem arcs, fainter than the arcs they join
  let runTrace = currentModule ? pal.ink(2).faint(3) : pal.neutral;

  if (s.U1) renderArcFromArc(arcOnSide(s.U1, side), upperFaintTrace, STROKE_WEIGHT.trace)(g, ui);
  if (s.U2) renderArcFromArc(arcOnSide(s.U2, side), upperTrace, STROKE_WEIGHT.trace)(g, ui);
  if (k.U21DoubleArc && s.U21) renderArcFromArc(arcOnSide(s.U21, side), upperFaintTrace, STROKE_WEIGHT.trace)(g, ui);
  if (s.U3) renderArcFromArc(arcOnSide(s.U3, side), upperWingTrace, STROKE_WEIGHT.trace)(g, ui);
  if (s.S2) renderArcFromArc(arcOnSide(s.S2, side), stemTrace, STROKE_WEIGHT.trace)(g, ui);
  if (s.S1) renderArcFromArc(arcOnSide(s.S1, side), stemTrace, STROKE_WEIGHT.trace)(g, ui);
  if (s.L1) renderArcFromArc(arcOnSide(s.L1, side), lowerFaintTrace, STROKE_WEIGHT.trace)(g, ui);
  if (s.L2) renderArcFromArc(arcOnSide(s.L2, side), lowerTrace, STROKE_WEIGHT.trace)(g, ui);
  if (k.L21DoubleArc && s.L21) renderArcFromArc(arcOnSide(s.L21, side), lowerFaintTrace, STROKE_WEIGHT.trace)(g, ui);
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

// both holes cut into the top plate, grey, for the panels that draw the plate under or after
// this one; a hole whose contours don't close isn't drawn
export const renderFholes = (p: ViolinFamilyParams, pal: PanelPalette) => (g: any, ui: any): void => {
  let { right, left } = defineFholePaths(p);
  if (right) renderPath(right, pal.neutral, STROKE_WEIGHT.trace)(g, ui);
  if (left) renderPath(left, pal.neutral, STROKE_WEIGHT.trace)(g, ui);
};

// where a shoulder sits: tangent inside its eye, so its centre rides a circle about the eye, and
// turning clockwise from there to the bearing it ends on, where the arm takes over. Whichever arc
// passes the apex, the shoulder, the arm, or the second arm once the first is split off before it,
// has to touch the bound there. The end is fixed, so each arm's centre sits a fixed offset from the
// shoulder's and only the shoulder's height moves with the angle round the eye: each case is a sine
// to solve, checked after against which arc its answer puts at the apex. The bound stands `rise`
// past the eye, square to the stem, so all of it is worked with the stem's `lean` turned out. `up`
// is where the bound lies, `side` which side of the eye the centre sits
export function solveShoulder(
  eye: Circle,
  r: number,
  end: number,
  armR: number,
  split: { r: number; after: number } | null,
  rise: number,
  lean: number,
  up: 1 | -1,
  side: 1 | -1,
): Arc | null {
  let rho = Math.abs(r - eye.r);
  // the shoulder leaves its eye looking back through it when it is the larger circle
  let out = r >= eye.r ? TURN.half : 0;
  let apex = up * TURN.quarter;
  end = signedRadianDelta(end - lean);
  let armLift = (r - armR) * Math.sin(end);
  let cases = [
    { top: r, lift: 0 },
    { top: armR, lift: armLift },
    ...(split ? [{ top: split.r, lift: armLift + (armR - split.r) * Math.sin(end - split.after) }] : []),
  ];
  for (let [owner, { top, lift }] of cases.entries()) {
    for (let phi of solveSineSum([{ a: rho, c: 0 }], up * (eye.r + rise - top) - lift)) {
      if (side * Math.cos(phi) < 0) continue;
      let C = pointOnCircle({ ...eye, r: rho }, phi + lean);
      let start = (out ? angleFromCenter(C, eye) : angleFromCenter(eye, C)) - lean;
      let sweep = normalizeRadians(start - end);
      // the outline draws the shoulder the short way round
      if (sweep > TURN.half) continue;
      let shoulderOwns = normalizeRadians(start - apex) <= sweep + 1e-9;
      let armOwns = !shoulderOwns && (!split || normalizeRadians(end - apex) <= split.after + 1e-9);
      if ((shoulderOwns ? 0 : armOwns ? 1 : 2) !== owner) continue;
      return new Arc(C.x, C.y, r, signedRadianDelta(start + lean), signedRadianDelta(end + lean));
    }
  }
  return null;
}

// a notch cut into the straight run from `from` to `to`, as the points the run passes through in
// its own direction. The run is the stem's edge, so the mouth lies on it; a notch wider than the
// run has left for it shrinks about its mouth to fit, and one whose centre is off the run isn't cut
function calcNotchOnRun(n: FholeNotch, from: Pt, to: Pt): Pt[] {
  const lo = Math.min(from.y, to.y), hi = Math.max(from.y, to.y);
  if (n.apex.y < lo || n.apex.y > hi) return [];
  const k = Math.min(1, (hi - n.apex.y) / (n.top.y - n.apex.y), (n.apex.y - lo) / (n.apex.y - n.bottom.y));
  const m = new Pt((n.top.x + n.bottom.x) / 2, (n.top.y + n.bottom.y) / 2);
  const v = [n.top, n.apex, n.bottom].map(pt => new Pt(m.x + (pt.x - m.x) * k, m.y + (pt.y - m.y) * k));
  return from.y > to.y ? v : v.reverse();
}

// one f-hole's solved arcs stitched into a single closed outline, the way the render draws them
// but as one path; `flip` mirrors it to the bass side. The eye arcs aren't on the solve: they are
// cheap to re-derive from what is. The notches are cut into the stem's runs while the placement
// has them on. Null while any arc of the outline is missing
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
    pathFromLine(s.LTip, lowerCutPt),
    renderEyes ? pathFromArcLongWay(lowerEyeArc) : pathFromArc(lowerEyeArc),
    pathFromArc(s.L1!),
    pathFromArc(s.L2!),
    ...(k.L21DoubleArc ? [pathFromArc(s.L21!)] : []),
    pathFromArc(s.S3!),
    pathFromPolyline([innerStemBottom, ...(notches ? calcNotchOnRun(notches.inner, innerStemBottom, innerStemTop) : []), innerStemTop]),
    pathFromArc(s.S1!),
    pathFromArc(s.U3!),
    pathFromLine(s.UTip, upperCutPt),
  ];

  const path = unifyConnectedSvgPaths(paths);
  return flip ? transformPath(path, [-1, 0, 0, 1, 0, 0]) : path;
}

// both holes as they are cut into the top, each its own outline, null where one doesn't close
export function defineFholePaths(p: ViolinFamilyParams): Record<Side, string | null> {
  let left = leftSide(p);
  let s = solveFholeContours(p);
  let leftS = left === p ? s : solveFholeContours(left);
  return { right: s?.path ?? null, left: leftS?.path ? defineFholePath(left, leftS, true) : null };
}

// where a wing ends on its own circle, from the angle it meets the cut at: its tangent at the
// tip stands (90° − angle) round from the cut's own direction, the upper wing turning one way
// round the tip and the lower the other
function calcWingEnd(cut: FholeCutParams, angle: number, up: 1 | -1): number {
  return (cut.slope + up * (90 - angle)) * TURN.degree;
}

function calcStemEdgeSegment(pt: Pt, stemAngle: number, stemHalf: number): [Pt, Pt] {
  return [
    new Pt(pt.x - Math.cos(stemAngle) * stemHalf, pt.y - Math.sin(stemAngle) * stemHalf),
    new Pt(pt.x + Math.cos(stemAngle) * stemHalf, pt.y + Math.sin(stemAngle) * stemHalf),
  ];
}

function buildShoulderMiss(
  riseName: string,
  shoulderR: number,
  eye: Circle,
  rise: number,
  lean: number,
  up: 1 | -1,
  unsolved: FholeArcKey[],
): FholeFailure {
  let pastEye = vecAtAngle(lean + up * TURN.quarter);
  let square = vecAtAngle(lean);
  let mark = stepAlong(eye, pastEye, eye.r + rise);
  return {
    message: eye.r + rise > shoulderR ? tooLarge('F-hole Placement', riseName) : tooSmall('F-hole Placement', riseName),
    unsolved,
    circles: [new Circle(eye.x + pastEye.x * Math.abs(shoulderR - eye.r), eye.y + pastEye.y * Math.abs(shoulderR - eye.r), shoulderR)],
    segments: [[stepAlong(mark, square, -shoulderR), stepAlong(mark, square, shoulderR)]],
  };
}

// the stem arc wraps `reach` from `side` of the edge, so it can only fail two ways: `reach`
// already pokes across the edge, or it sits clear and the stem arc is too small to span the gap
function buildStemMiss(
  section: string,
  reachKey: FholeArcKey,
  reach: Circle,
  stemKey: 'S1' | 'S2' | 'S3' | 'S4',
  edge: Line,
  edgeSegment: [Pt, Pt],
  side: 1 | -1,
): FholeFailure {
  let normal = lineNormal(edge);
  let clearance = side * (reach.x * normal.x + (reach.y - edge.y) * normal.y) - reach.r;
  return {
    message: clearance < 0 ? tooLarge(section, `${reachKey} radius`) : tooSmall(section, 'stem arc radius'),
    unsolved: [reachKey, stemKey],
    circles: [reach],
    segments: [edgeSegment],
  };
}

// a later panel reads the holes by calling this; it returns and never writes to the params. Four
// sections, each one end's arm or wing with the stem arc that lands it, so a failure at one end
// leaves the other three drawn
export function solveFholeContours(p: ViolinFamilyParams): FholeContoursSolve | null {
  if (!p.fHoles || !p.fHoleContours) return null;
  let f = p.fHoles;
  let k = p.fHoleContours;
  let deg = TURN.degree;
  let s: FholeContoursSolve = {
    U1: null, U2: null, U21: null, U3: null, L1: null, L2: null, L21: null, L3: null, S1: null, S2: null, S3: null, S4: null,
    UTip: null, LTip: null, path: null, failures: [],
  };

  let stemAngle = f.stem.angle * deg;
  let lean = calcStemLean(f.stem);
  // the edges stand half the width either side of the centre, square across the stem
  let { inner: innerStemPt, outer: outerStemPt } = calcStemEdgePoints(f.stem);
  let outerStemLine = lineFromPointAndAngle(outerStemPt, stemAngle);
  let innerStemLine = lineFromPointAndAngle(innerStemPt, stemAngle);
  // a line's normal swaps sides as the stem passes upright, so which sign is inward is read off it
  let inward: 1 | -1 = lineNormal(outerStemLine).x < 0 ? 1 : -1;
  let outward: 1 | -1 = inward === 1 ? -1 : 1;

  let stemHalf = dist(f.UEye, f.LEye) / 2;
  let outerStemSegment = calcStemEdgeSegment(outerStemPt, stemAngle, stemHalf);
  let innerStemSegment = calcStemEdgeSegment(innerStemPt, stemAngle, stemHalf);

  // first the upper curve that connects to the eye
  solveSection(s.failures, 'Upper arm', ['U1', 'U2', 'U21', 'S2'], () => {
    let missing = buildBlankMiss('Upper arm', ['U1', 'U2', 'U21', 'S2'], [k.U1R, k.U1End, k.U2R, k.stemArcR, f.URise, ...(k.U21DoubleArc ? [k.U21R, k.U2Sweep] : [])]);
    if (missing) return missing;
    let upperSplit = k.U21DoubleArc ? { r: k.U21R, after: k.U2Sweep * deg } : null;

    let upperShoulder = solveShoulder(f.UEye, k.U1R, k.U1End * deg, k.U2R, upperSplit, f.URise, lean, 1, 1);
    if (!upperShoulder)
      return buildShoulderMiss('upper rise', k.U1R, f.UEye, f.URise, lean, 1, ['U1', 'U2', 'U21', 'S2']);
    s.U1 = upperShoulder;

    // now continue from the shoulder, we will call this the arm
    let upperArm = inscribeCircleWithinCircle(upperShoulder, k.U2R, upperShoulder.end);
    s.U2 = new Arc(upperArm.x, upperArm.y, upperArm.r, upperShoulder.end, 0);

    // the arc the stem arc has to reach: the arm, or its second half once split
    let upperStemReach = s.U2;
    if (upperSplit) {
      s.U2.end = upperShoulder.end - upperSplit.after;
      let secondArm = inscribeCircleWithinCircle(s.U2, upperSplit.r, s.U2.end);
      s.U21 = new Arc(secondArm.x, secondArm.y, secondArm.r, s.U2.end, 0);
      upperStemReach = s.U21;
    }

    let S2 = solveTangentCircleAndLine(outerStemLine, upperStemReach, k.stemArcR, true, inward, f.stem.center);
    if (!S2)
      return upperSplit
        ? buildStemMiss('Upper arm', 'U21', upperStemReach, 'S2', outerStemLine, outerStemSegment, inward)
        : buildStemMiss('Upper arm', 'U2', upperStemReach, 'S2', outerStemLine, outerStemSegment, inward);

    let S2StemIntersect = lineCircleIntersectionWithTolerance(outerStemLine, S2); // we are just kissing the line, sometimes we miss due to floating points
    let S2StemEndAngle = angleFromCenter(S2, S2StemIntersect[0]);

    // tangent by construction, so the join sits on the line of centres: one angle serves both circles
    upperStemReach.end = angleFromCenter(S2, upperStemReach);
    s.S2 = new Arc(S2.x, S2.y, S2.r, upperStemReach.end, S2StemEndAngle);
    return null;
  });

  // now we do the upper wing
  solveSection(s.failures, 'Upper wing', ['U3', 'S1'], () => {
    let missing = buildBlankMiss('Upper wing', ['U3', 'S1'], [k.U3R, k.U3Angle, k.UCut.angleOnEye, k.UCut.slope, k.UCut.length, k.stemArcR]);
    if (missing) return missing;
    let cutStart = pointOnCircle(f.UEye, k.UCut.angleOnEye * deg);
    let cutDirection = vecAtAngle(k.UCut.slope * deg);
    let cutEnd = stepAlong(cutStart, cutDirection, k.UCut.length);
    s.UTip = cutEnd;
    let U3End = calcWingEnd(k.UCut, k.U3Angle, 1);
    let cutCircle = placeCircleOnPointAtAngle(k.U3R, cutEnd, U3End);

    let S1 = solveTangentCircleAndLine(innerStemLine, cutCircle, k.stemArcR, true, inward, f.stem.center);
    if (!S1)
      return buildStemMiss('Upper wing', 'U3', cutCircle, 'S1', innerStemLine, innerStemSegment, inward);

    let S1U3Pt = circleCircleIntersections(S1, cutCircle);
    let S1StemIntersect = lineCircleIntersectionWithTolerance(innerStemLine, S1);
    let S1StemEndAngle = angleFromCenter(S1, S1StemIntersect[0]);

    s.U3 = new Arc(cutCircle.x, cutCircle.y, cutCircle.r, angleFromCenter(cutCircle, S1U3Pt[0]), U3End);
    s.S1 = new Arc(S1.x, S1.y, S1.r, S1StemEndAngle, angleFromCenter(S1, S1U3Pt[0]));
    return null;
  });

  // now the lower arm, upside down: bound drops below the eye, and the arm meets the inner stem
  solveSection(s.failures, 'Lower arm', ['L1', 'L2', 'L21', 'S3'], () => {
    let missing = buildBlankMiss('Lower arm', ['L1', 'L2', 'L21', 'S3'], [k.L1R, k.L1End, k.L2R, k.stemArcR, f.LRise, ...(k.L21DoubleArc ? [k.L21R, k.L2Sweep] : [])]);
    if (missing) return missing;
    let lowerSplit = k.L21DoubleArc ? { r: k.L21R, after: k.L2Sweep * deg } : null;

    let lowerShoulder = solveShoulder(f.LEye, k.L1R, k.L1End * deg, k.L2R, lowerSplit, f.LRise, lean, -1, -1);
    if (!lowerShoulder)
      return buildShoulderMiss('lower rise', k.L1R, f.LEye, f.LRise, lean, -1, ['L1', 'L2', 'L21', 'S3']);
    s.L1 = lowerShoulder;

    let lowerArm = inscribeCircleWithinCircle(lowerShoulder, k.L2R, lowerShoulder.end);
    s.L2 = new Arc(lowerArm.x, lowerArm.y, lowerArm.r, lowerShoulder.end, 0);

    let lowerStemReach = s.L2;
    if (lowerSplit) {
      s.L2.end = lowerShoulder.end - lowerSplit.after;
      let secondArm = inscribeCircleWithinCircle(s.L2, lowerSplit.r, s.L2.end);
      s.L21 = new Arc(secondArm.x, secondArm.y, secondArm.r, s.L2.end, 0);
      lowerStemReach = s.L21;
    }

    let S3 = solveTangentCircleAndLine(innerStemLine, lowerStemReach, k.stemArcR, true, outward, f.stem.center);
    if (!S3)
      return lowerSplit
        ? buildStemMiss('Lower arm', 'L21', lowerStemReach, 'S3', innerStemLine, innerStemSegment, outward)
        : buildStemMiss('Lower arm', 'L2', lowerStemReach, 'S3', innerStemLine, innerStemSegment, outward);

    let S3StemIntersect = lineCircleIntersectionWithTolerance(innerStemLine, S3);
    let S3StemEndAngle = angleFromCenter(S3, S3StemIntersect[0]);

    lowerStemReach.end = angleFromCenter(S3, lowerStemReach);
    s.S3 = new Arc(S3.x, S3.y, S3.r, lowerStemReach.end, S3StemEndAngle);
    return null;
  });

  // now the lower wing, which connects to the outer stem
  solveSection(s.failures, 'Lower wing', ['L3', 'S4'], () => {
    let missing = buildBlankMiss('Lower wing', ['L3', 'S4'], [k.L3R, k.L3Angle, k.LCut.angleOnEye, k.LCut.slope, k.LCut.length, k.stemArcR]);
    if (missing) return missing;
    let cutStart = pointOnCircle(f.LEye, k.LCut.angleOnEye * deg);
    let cutDirection = vecAtAngle(k.LCut.slope * deg);
    let cutEnd = stepAlong(cutStart, cutDirection, k.LCut.length);
    s.LTip = cutEnd;
    let L3End = calcWingEnd(k.LCut, k.L3Angle, -1);
    let cutCircle = placeCircleOnPointAtAngle(k.L3R, cutEnd, L3End);

    let S4 = solveTangentCircleAndLine(outerStemLine, cutCircle, k.stemArcR, true, outward, f.stem.center);
    if (!S4)
      return buildStemMiss('Lower wing', 'L3', cutCircle, 'S4', outerStemLine, outerStemSegment, outward);

    let S4L3Pt = circleCircleIntersections(S4, cutCircle);
    let S4StemIntersect = lineCircleIntersectionWithTolerance(outerStemLine, S4);
    let S4StemEndAngle = angleFromCenter(S4, S4StemIntersect[0]);

    s.L3 = new Arc(cutCircle.x, cutCircle.y, cutCircle.r, angleFromCenter(cutCircle, S4L3Pt[0]), L3End);
    s.S4 = new Arc(S4.x, S4.y, S4.r, S4StemEndAngle, angleFromCenter(S4, S4L3Pt[0]));
    return null;
  });

  // a half-solved hole won't close
  if (!s.failures.length) s.path = defineFholePath(p, s, false);
  return s;
}

// the contours read back as the seed drew them: every radius against the eye span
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
