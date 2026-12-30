import { Component } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { circleCircleIntersections, interceptCirclesAndPoint, interceptCirclesAndPointCompoundBySweep } from '../../../../helpers/math/draftMath';
import { angleFromCenter, dist, flipArcAboutY, flipPointAboutY, lineCircleIntersection, lineFromPointAndSlope, normalizeRadians, offsetArcRadius, pointOnCircle, signedArcSweep, signedRadianDelta, TURN } from '../../../../helpers/math/simpleGeometry';
import { renderArcHalo, renderCircle, renderCrosshair, renderMirroredArc, renderMirroredArcFancy, renderPointHalo, renderSheetMarks, renderSolveFailures } from '../../../../helpers/renderFuncs';
import { formatMm, SheetMark } from '../../../../helpers/sheetDraft';
import { DraftError, needFields, readFailure, reportFailures } from '../../../../helpers/validators';
import { centerCornersOverlap, cornerInLine, cornerRadiiMatch, drawFirst, needsAboveZero, outOfRange, tooLarge, tooSmall } from '../../../../docs/messages';
import { Arc, arcFromCircle, arcFromCircleAndPoints, Circle, Pt } from '../../../../models/types';
import { NumberStepperDirective } from '../../../../shared/number-stepper';
import { STROKE_WEIGHT } from '../../../../theme/palettes';
import { PanelPalette, ThemeService } from '../../../../theme/theme.service';
import { RenderLayer, ViolinFamilyParams, ViolinFamilyToggleKey, ViolinFamilyViewFlags } from '../../violin-family-types';
import { PanelComponentBase } from '../panel-component-base';
import { CornersSolve, MainBoutsSolve } from '../../violin-family-solves';
import { SEED_RATIOS, ViolinFamilyRatios } from '../../violin-family-seed';
import { updateSolved } from '../../violin-family-solved';
import { buildMainBoutMeasures, renderBoutBounds, renderMainBoutCircles, renderMainBouts, solveMainBouts } from '../main-bouts-panel/main-bouts-panel';
import { IconDirective } from '../../../../icons/icon.directive';

// The corners and the C bout, the right-hand half, mirrored across the centreline:
//   U3, L3    the corner arcs, off the main bouts' join arcs (U2, L2) and onto the corner's tip
//   U31, L31  a compound corner's second arc, which finishes the turn
//   U4, L4    a viol corner, one arc from the bout to the tip in place of the rest
//   C0        the C's own arc, placed by hand or fitted to touch U2 and L2
//   C2, C1    the corner arcs off C0, onto the same two tips
//   C21, C11  their second arcs, when compound

type CornerArcKey = 'U2' | 'U3' | 'U31' | 'U4' | 'L2' | 'L3' | 'L31' | 'L4' | 'C0' | 'C1' | 'C11' | 'C2' | 'C21';
type CornerHighlightKey = CornerArcKey | 'UCr' | 'LCr';

@Component({
  selector: 'app-vf-corners-panel',
  imports: [FormsModule, IconDirective, NumberStepperDirective],
  templateUrl: './corners-panel.html',
  styleUrls: ['../../../../sidebar.css', '../../violin-family.css'],
})
export class CornersPanel extends PanelComponentBase<CornerHighlightKey, ViolinFamilyRatios> {
  static readonly renderToggles: readonly ViolinFamilyToggleKey[] = ['showMeasurements', 'showModuleArcs', 'showAllArcs', 'showModuleCircles', 'showAllCircles', 'showBounds', 'renderOuterPath'];
  protected readonly pal = ThemeService.getPalette('classicCremona');

  // the compound and viol fields are seeded too, so a toggle reveals fields that already have values
  static seed(p: ViolinFamilyParams): void {
    if (p.corners) return;
    let tips = calcDefaultCornerTips(p);
    if (!tips) return;
    let inset = p.body.overhang + p.body.rib;
    let LBWI = p.body.width - 2 * inset;

    p.corners = {
      cornerless: false,
      UCr: tips.UCr,
      LCr: tips.LCr,
      U3R: Math.round(LBWI * SEED_RATIOS.U3toLBW),
      U31R: Math.round(LBWI * SEED_RATIOS.U31toLBW),
      U31Sweep: 30,
      U31DoubleArc: false,
      useViolCornerUC: false,
      L3R: Math.round(LBWI * SEED_RATIOS.L3toLBW),
      L31R: Math.round(LBWI * SEED_RATIOS.L31toLBW),
      L31Sweep: 45,
      L31DoubleArc: false,
      useViolCornerLC: false,
      C2R: Math.round(LBWI * SEED_RATIOS.C2toLBW),
      C21R: Math.round(LBWI * SEED_RATIOS.C21toLBW),
      C21Sweep: 65,
      C21DoubleArc: false,
      C1R: Math.round(LBWI * SEED_RATIOS.C1toLBW),
      C11R: Math.round(LBWI * SEED_RATIOS.C11toLBW),
      C11Sweep: 60,
      C11DoubleArc: false,
    };
  }

  // what the last draw solved
  m!: MainBoutsSolve;
  c!: CornersSolve;

  // turning the fit off keeps the width and height it found, so the hand fields carry on from
  // the fitted shape rather than jumping back to what was typed before it
  fitChanged(): void {
    let b = this.params.bouts!;
    if (!b.useKellyC0 && this.c.C0 && this.c.CBW != null) {
      b.CBW = Math.round(this.c.CBW * 10) / 10;
      b.C0Y = Math.round(this.c.C0.y * 10) / 10;
    }
    this.recordEditAndRedraw();
  }

  // the tip goes back onto its guide circle; the arcs keep their radii
  defaultCorner(corner: 'upper' | 'lower'): void {
    let tips = calcDefaultCornerTips(this.params);
    if (!tips) return;
    if (corner === 'upper') this.params.corners!.UCr = tips.UCr;
    else this.params.corners!.LCr = tips.LCr;
    this.recordEditAndRedraw();
  }

  reportSolveFailures(): void {
    reportFailures(this.c.failures, 'Corners');
  }

  protected buildCanvasLayers(): RenderLayer[] {
    let p = this.params;
    let m = this.m = solveMainBouts(p)!;
    let c = this.c = solveCorners(p)!;
    this.shownFailures = c.failures;
    this.ratios = calcCornersRatios(p);
    let layers: RenderLayer[] = [];

    if (this.flags.showBounds) layers.push(renderBoutBounds(p, this.pal));
    if (this.flags.showModuleCircles || this.flags.showAllCircles) layers.push(renderCornerCircles(p, c, this.pal));
    if (this.flags.showAllCircles) layers.push(renderMainBoutCircles(m, this.pal));
    // the bouts in grey under this panel's corners and C bout
    layers.push(
      renderMainBouts(p, { ...m, U2: c.U2 ?? m.U2, L2: c.L2 ?? m.L2 }, this.pal, this.flags, false, null),
      renderSolveFailures(m.failures, this.pal.alert, true),
      renderCorners(p, c, this.pal, this.flags, true, this.highlightedPart),
      renderSolveFailures(c.failures, this.pal.alert, true),
    );
    if (this.flags.showMeasurements) layers.push(renderSheetMarks([...buildMainBoutMeasures(p, m), ...buildCornerMeasures(p, c)], this.pal.neutral, this.bodyScale));
    return layers;
  }
}

export function solveCorners(p: ViolinFamilyParams): CornersSolve | null {
  if (!p.corners || !p.bouts) return null;
  let m = solveMainBouts(p)!;
  let s: CornersSolve = {
    U1: m.U1, U2: null, U3: null, U31: null, U4: null,
    L1: m.L1, L2: null, L3: null, L31: null, L4: null,
    C0: null, C2: null, C21: null, C1: null, C11: null, CBW: null,
    failures: [],
  };
  let { cornerless, useViolCornerUC, useViolCornerLC } = p.corners;

  if (cornerless) {
    try { solveCornerless(p, m, s); } catch (e) { s.failures.push(readFailure(e, 'Center bout')); }
    return s;
  }

  if (useViolCornerUC) try { solveUpperViolCorner(p, m, s); } catch (e) { s.failures.push(readFailure(e, 'Upper corner')); }
  else try { solveUpperCorner(p, m, s); } catch (e) { s.failures.push(readFailure(e, 'Upper corner')); }
  if (useViolCornerLC) try { solveLowerViolCorner(p, m, s); } catch (e) { s.failures.push(readFailure(e, 'Lower corner')); }
  else try { solveLowerCorner(p, m, s); } catch (e) { s.failures.push(readFailure(e, 'Lower corner')); }

  // C2 and C1 stand on C0's circle, and C0 then runs from one to the other
  let C0: Circle | null = null;
  try { C0 = solveCenterCircle(p, m, s); } catch (e) { s.failures.push(readFailure(e, 'Center bout')); }
  if (!C0) return s;
  try { solveUpperCenterCorner(p, C0, s); } catch (e) { s.failures.push(readFailure(e, 'Upper corner')); }
  try { solveLowerCenterCorner(p, C0, s); } catch (e) { s.failures.push(readFailure(e, 'Lower corner')); }
  if (!s.C2 || !s.C1) return s;
  try { s.C0 = solveCenterArc(p, C0, s.C2, s.C1); } catch (e) { s.failures.push(readFailure(e, 'Center bout')); }
  return s;
}

// each bout's join arc runs on until it touches C0, and C0 runs from one touch to the other
function solveCornerless(p: ViolinFamilyParams, m: MainBoutsSolve, s: CornersSolve): void {
  let C0 = solveCenterCircle(p, m, s);
  let U2 = arcFromCircle(m.U2!, m.U2!.start, angleFromCenter(m.U2!, C0));
  let L2 = arcFromCircle(m.L2!, m.L2!.start, angleFromCenter(m.L2!, C0));
  // a flatter C0 touches the bouts nearer their widest points, until it touches past where U2 or L2 begins
  if (signedArcSweep(U2) >= 0 || signedArcSweep(L2) <= 0) throw new DraftError(tooLarge('Center bout', 'C0 radius'), 'bouts.C0R', [U2, L2]);

  s.U2 = U2;
  s.L2 = L2;
  s.C0 = arcFromCircleAndPoints(C0, pointOnCircle(U2, U2.end), pointOnCircle(L2, L2.end));
}

function solveUpperCorner(p: ViolinFamilyParams, m: MainBoutsSolve, s: CornersSolve): void {
  let { UCr, U3R, U31DoubleArc, U31R, U31Sweep } = p.corners!;
  let { U1, U2 } = m;
  if (!U1 || !U2) throw new DraftError(drawFirst('Upper corner', 'upper bout'), 'bouts');
  needFields('Upper corner', 'corners.UCr', { x: UCr.x, y: UCr.y });
  needFields('Upper corner', 'corners', { U3R });
  if (!(U3R > 0)) throw new DraftError(needsAboveZero('Upper corner', 'U3 corner radius'), 'corners.U3R');
  // from a tip inside U2's circle, the corner would turn in with the bout rather than out from it
  if (dist(U2, UCr) < U2.r) {
    let h = UCr.y - U2.y;
    throw new DraftError(tooSmall('Upper corner', 'corner X', U2.x + Math.sqrt(U2.r * U2.r - h * h)), 'corners.UCr.x', [U2], [], [UCr]);
  }

  if (!U31DoubleArc) {
    // of the two circles, the first leaves U2 before it reaches the tip
    let U3 = interceptCirclesAndPoint(U2, UCr, U3R)[0];
    if (!U3) throw buildRadiusMiss('Upper corner', 'U3', U2, UCr, U3R);
    let U3start = circleCircleIntersections(U2, U3)[0];

    s.U2 = arcFromCircle(U2, U2.start, angleFromCenter(U2, U3start));
    s.U3 = arcFromCircleAndPoints(U3, U3start, UCr);
  }
  else {
    needFields('Upper corner', 'corners', { U31R, U31Sweep });
    if (!(U31R > 0)) throw new DraftError(needsAboveZero('Upper corner', 'U31 radius'), 'corners.U31R');
    if (!(U31Sweep > 0 && U31Sweep < 180)) throw new DraftError(outOfRange('Upper corner', 'U31 sweep', 0, 180, '°'), 'corners.U31Sweep');
    if (Math.abs(U31R - U3R) < 1e-9) throw new DraftError(cornerRadiiMatch('Upper corner', 'U31', 'U3'), 'corners.U31R');

    // both corner arcs turn back against the bout; U31 turns through the typed sweep onto the tip
    let pair = interceptCirclesAndPointCompoundBySweep(U2, UCr, U3R, U31R, U31Sweep * TURN.degree)[0];
    if (!pair) throw buildCompoundMiss('Upper corner', 'U3', 'U31', U2, UCr, U3R, U31R, U31Sweep);
    let U3start = circleCircleIntersections(pair.C1, U2)[0];
    let U31start = circleCircleIntersections(pair.C1, pair.C2)[0];
    let U3 = arcFromCircleAndPoints(pair.C1, U3start, U31start);
    // U31 has made more than the whole turn, and U3 runs backwards to meet it
    if (signedArcSweep(U3) < 0) throw buildSweepMiss('Upper corner', 'U31', U2, UCr, U31R, U31Sweep);

    s.U2 = arcFromCircle(U2, U2.start, angleFromCenter(U2, U3start));
    s.U3 = U3;
    s.U31 = arcFromCircleAndPoints(pair.C2, U31start, UCr);
  }

  // U2 runs down from the widest point, so the corner has to leave it below there
  if (signedArcSweep(s.U2) > 0) {
    s.U2 = s.U3 = s.U31 = null;
    throw new DraftError(tooLarge('Upper corner', 'corner Y'), 'corners.UCr.y', [U2], [], [UCr]);
  }
}

// one arc from the bout to the tip, in place of U2, U3 and U31
function solveUpperViolCorner(p: ViolinFamilyParams, m: MainBoutsSolve, s: CornersSolve): void {
  let { UCr } = p.corners!;
  let { U1 } = m;
  if (!U1) throw new DraftError(drawFirst('Upper corner', 'upper bout'), 'bouts');
  needFields('Upper corner', 'corners.UCr', { x: UCr.x, y: UCr.y });

  // one arc leaving U1's end the way U1 was heading, through the tip: its centre is on U1's
  // own radius there, beyond the bout where the tip lies outside that heading
  let U1EndPt = pointOnCircle(U1, U1.end);
  let a = UCr.y - U1EndPt.y;
  let b = U1EndPt.x - UCr.x;
  // a tip behind that heading would take more than half a turn to reach
  if (a * Math.cos(U1.end) + b * Math.sin(U1.end) >= 0)
    throw new DraftError(tooLarge('Upper corner', 'corner Y', U1EndPt.y - b * Math.tan(U1.end)), 'corners.UCr.y', [U1], [], [UCr]);
  let across = b * Math.cos(U1.end) - a * Math.sin(U1.end);
  if (Math.abs(across) < 1e-6) throw new DraftError(cornerInLine('Upper corner'), 'corners.UCr.x', [U1], [], [UCr]);
  let U4r = (a * a + b * b) / (2 * across);

  let U4 = new Circle(U1EndPt.x - U4r * Math.cos(U1.end), U1EndPt.y - U4r * Math.sin(U1.end), Math.abs(U4r));
  s.U4 = arcFromCircleAndPoints(U4, U1EndPt, UCr);
}

function solveLowerCorner(p: ViolinFamilyParams, m: MainBoutsSolve, s: CornersSolve): void {
  let { LCr, L3R, L31DoubleArc, L31R, L31Sweep } = p.corners!;
  let { L1, L2 } = m;
  if (!L1 || !L2) throw new DraftError(drawFirst('Lower corner', 'lower bout'), 'bouts');
  needFields('Lower corner', 'corners.LCr', { x: LCr.x, y: LCr.y });
  needFields('Lower corner', 'corners', { L3R });
  if (!(L3R > 0)) throw new DraftError(needsAboveZero('Lower corner', 'L3 corner radius'), 'corners.L3R');
  // from a tip inside L2's circle, the corner would turn in with the bout rather than out from it
  if (dist(L2, LCr) < L2.r) {
    let h = LCr.y - L2.y;
    throw new DraftError(tooSmall('Lower corner', 'corner X', L2.x + Math.sqrt(L2.r * L2.r - h * h)), 'corners.LCr.x', [L2], [], [LCr]);
  }

  if (!L31DoubleArc) {
    // of the two circles, the second leaves L2 before it reaches the tip
    let L3 = interceptCirclesAndPoint(L2, LCr, L3R)[1];
    if (!L3) throw buildRadiusMiss('Lower corner', 'L3', L2, LCr, L3R);
    let L3start = circleCircleIntersections(L2, L3)[0];

    s.L2 = arcFromCircle(L2, L2.start, angleFromCenter(L2, L3start));
    s.L3 = arcFromCircleAndPoints(L3, L3start, LCr);
  }
  else {
    needFields('Lower corner', 'corners', { L31R, L31Sweep });
    if (!(L31R > 0)) throw new DraftError(needsAboveZero('Lower corner', 'L31 radius'), 'corners.L31R');
    if (!(L31Sweep > 0 && L31Sweep < 180)) throw new DraftError(outOfRange('Lower corner', 'L31 sweep', 0, 180, '°'), 'corners.L31Sweep');
    if (Math.abs(L31R - L3R) < 1e-9) throw new DraftError(cornerRadiiMatch('Lower corner', 'L31', 'L3'), 'corners.L31R');

    // both corner arcs turn back against the bout; L31 turns through the typed sweep onto the tip
    let pair = interceptCirclesAndPointCompoundBySweep(L2, LCr, L3R, L31R, -L31Sweep * TURN.degree)[1];
    if (!pair) throw buildCompoundMiss('Lower corner', 'L3', 'L31', L2, LCr, L3R, L31R, L31Sweep);
    let L3start = circleCircleIntersections(pair.C1, L2)[0];
    let L31start = circleCircleIntersections(pair.C1, pair.C2)[0];
    let L3 = arcFromCircleAndPoints(pair.C1, L3start, L31start);
    // L31 has made more than the whole turn, and L3 runs backwards to meet it
    if (signedArcSweep(L3) > 0) throw buildSweepMiss('Lower corner', 'L31', L2, LCr, L31R, L31Sweep);

    s.L2 = arcFromCircle(L2, L2.start, angleFromCenter(L2, L3start));
    s.L3 = L3;
    s.L31 = arcFromCircleAndPoints(pair.C2, L31start, LCr);
  }

  // L2 runs up from the widest point, so the corner has to leave it above there
  if (signedArcSweep(s.L2) < 0) {
    s.L2 = s.L3 = s.L31 = null;
    throw new DraftError(tooSmall('Lower corner', 'corner Y'), 'corners.LCr.y', [L2], [], [LCr]);
  }
}

// one arc from the bout to the tip, in place of L2, L3 and L31
function solveLowerViolCorner(p: ViolinFamilyParams, m: MainBoutsSolve, s: CornersSolve): void {
  let { LCr } = p.corners!;
  let { L1 } = m;
  if (!L1) throw new DraftError(drawFirst('Lower corner', 'lower bout'), 'bouts');
  needFields('Lower corner', 'corners.LCr', { x: LCr.x, y: LCr.y });

  // one arc leaving L1's end the way L1 was heading, through the tip: its centre is on L1's
  // own radius there, beyond the bout where the tip lies outside that heading
  let L1EndPt = pointOnCircle(L1, L1.end);
  let a = LCr.y - L1EndPt.y;
  let b = L1EndPt.x - LCr.x;
  // a tip behind that heading would take more than half a turn to reach
  if (a * Math.cos(L1.end) + b * Math.sin(L1.end) <= 0)
    throw new DraftError(tooSmall('Lower corner', 'corner Y', L1EndPt.y - b * Math.tan(L1.end)), 'corners.LCr.y', [L1], [], [LCr]);
  let across = b * Math.cos(L1.end) - a * Math.sin(L1.end);
  if (Math.abs(across) < 1e-6) throw new DraftError(cornerInLine('Lower corner'), 'corners.LCr.x', [L1], [], [LCr]);
  let L4r = (a * a + b * b) / (2 * across);

  let L4 = new Circle(L1EndPt.x - L4r * Math.cos(L1.end), L1EndPt.y - L4r * Math.sin(L1.end), Math.abs(L4r));
  s.L4 = arcFromCircleAndPoints(L4, L1EndPt, LCr);
}

// C0's whole circle, which C2 and C1 then stand on
function solveCenterCircle(p: ViolinFamilyParams, m: MainBoutsSolve, s: CornersSolve): Circle {
  let { overhang, rib } = p.body;
  let { useKellyC0, CBW, C0R, C0Y } = p.bouts!;
  let inset = overhang + rib;
  needFields('Center bout', 'bouts', { C0R });
  if (!(C0R > 0)) throw new DraftError(needsAboveZero('Center bout', 'C0 radius'), 'bouts.C0R');

  if (!useKellyC0 && !p.corners!.cornerless) {
    needFields('Center bout', 'bouts', { CBW, C0Y });
    if (CBW <= 2 * inset) throw new DraftError(tooSmall('Center bout', 'total width', 2 * inset), 'bouts.CBW');
    s.CBW = CBW;
    return new Circle(CBW / 2 - inset + C0R, C0Y, C0R);
  }

  let { U2, L2 } = m;
  if (!U2 || !L2) throw new DraftError(drawFirst('Center bout', 'upper and lower bouts'), 'bouts');

  let UtoL = dist(U2, L2);  // these joining circles are the ones that must intercept with C0, modified kelly theory
  let UtoC = U2.r + C0R;
  let LtoC = L2.r + C0R;
  // the smallest C0 that spans the gap between the two bouts' circles
  let fitMin = (UtoL - U2.r - L2.r) / 2;
  if (C0R < fitMin) throw new DraftError(tooSmall('Center bout', 'C0 radius', fitMin), 'bouts.C0R', [U2, L2]);

  let theta = Math.acos((UtoL * UtoL + UtoC * UtoC - LtoC * LtoC) / (2 * UtoL * UtoC));  // angle off U2 to C0, but with the Y axis as the line from U2 to L2

  // now we need to begin converting this to the proper coordinate space
  // first, the above theta needs to be referenced added to 3/2 pi, as it is pointing down
  theta = theta + 3 * TURN.quarter; // angle from U2 to C0, with the line from U2 to L2 as reference

  // now we need to convert the angle to the standard xy plane
  let angleFromU2toL2 = Math.atan2(L2.y - U2.y, L2.x - U2.x);
  let diffFromYAxis = TURN.quarter + angleFromU2toL2; // angle from the line U2 to L2, to the Y axis
  theta = theta + diffFromYAxis; // angle from U2 to C0, with the standard xy plane as reference

  // cos(finalAngle) = o / r = (C0.x - U2.x) / (C0.r + U2.r)
  // sin(finalAngle) = a / r = (U2.y - C0.y) / (C0.r + U2.r)
  let C0 = new Circle(U2.x + Math.cos(theta) * UtoC, U2.y + Math.sin(theta) * UtoC, C0R);
  // a C0 that small nestles in between the bouts, past the centreline
  if (C0.x - C0.r <= 0) throw new DraftError(tooSmall('Center bout', 'C0 radius'), 'bouts.C0R', [U2, L2]);

  // makes sense to recalculate center bout width here
  s.CBW = (C0.x - C0.r + inset) * 2;
  return C0;
}

function solveUpperCenterCorner(p: ViolinFamilyParams, C0: Circle, s: CornersSolve): void {
  let { UCr, C2R, C21DoubleArc, C21R, C21Sweep } = p.corners!;
  needFields('Upper corner', 'corners.UCr', { x: UCr.x, y: UCr.y });
  needFields('Upper corner', 'corners', { C2R });
  if (!(C2R > 0)) throw new DraftError(needsAboveZero('Upper corner', 'C2 corner radius'), 'corners.C2R');

  if (!C21DoubleArc) {
    // going up the C, the first of the two circles leaves C0 before it reaches the tip
    let C2 = interceptCirclesAndPoint(C0, UCr, C2R)[0];
    if (!C2) throw buildRadiusMiss('Upper corner', 'C2', C0, UCr, C2R);
    let C2start = circleCircleIntersections(C0, C2)[0];

    s.C2 = arcFromCircleAndPoints(C2, C2start, UCr);
    return;
  }

  needFields('Upper corner', 'corners', { C21R, C21Sweep });
  if (!(C21R > 0)) throw new DraftError(needsAboveZero('Upper corner', 'C21 radius'), 'corners.C21R');
  if (!(C21Sweep > 0 && C21Sweep < 180)) throw new DraftError(outOfRange('Upper corner', 'C21 sweep', 0, 180, '°'), 'corners.C21Sweep');
  if (Math.abs(C21R - C2R) < 1e-9) throw new DraftError(cornerRadiiMatch('Upper corner', 'C21', 'C2'), 'corners.C21R');

  // drawn from C0 out to its tip, the upper corner turns clockwise, on round the C. With the tip
  // outside C0 the corner inverts (a Prescott corner), and turns counterclockwise
  let turn = dist(C0, UCr) < C0.r ? -1 : 1;
  let pair = interceptCirclesAndPointCompoundBySweep(C0, UCr, C2R, C21R, turn * C21Sweep * TURN.degree)[0];
  if (!pair) throw buildCompoundMiss('Upper corner', 'C2', 'C21', C0, UCr, C2R, C21R, C21Sweep);
  let C2start = circleCircleIntersections(pair.C1, C0)[0];
  let C21start = circleCircleIntersections(pair.C1, pair.C2)[0];
  let C2 = arcFromCircleAndPoints(pair.C1, C2start, C21start);
  if (signedArcSweep(C2) * turn < 0) throw buildSweepMiss('Upper corner', 'C21', C0, UCr, C21R, C21Sweep);

  s.C2 = C2;
  s.C21 = arcFromCircleAndPoints(pair.C2, C21start, UCr);
}

function solveLowerCenterCorner(p: ViolinFamilyParams, C0: Circle, s: CornersSolve): void {
  let { LCr, C1R, C11DoubleArc, C11R, C11Sweep } = p.corners!;
  needFields('Lower corner', 'corners.LCr', { x: LCr.x, y: LCr.y });
  needFields('Lower corner', 'corners', { C1R });
  if (!(C1R > 0)) throw new DraftError(needsAboveZero('Lower corner', 'C1 corner radius'), 'corners.C1R');

  if (!C11DoubleArc) {
    // going down the C, the second of the two circles leaves C0 before it reaches the tip
    let C1 = interceptCirclesAndPoint(C0, LCr, C1R)[1];
    if (!C1) throw buildRadiusMiss('Lower corner', 'C1', C0, LCr, C1R);
    let C1start = circleCircleIntersections(C0, C1)[0];

    s.C1 = arcFromCircleAndPoints(C1, C1start, LCr);
    return;
  }

  needFields('Lower corner', 'corners', { C11R, C11Sweep });
  if (!(C11R > 0)) throw new DraftError(needsAboveZero('Lower corner', 'C11 radius'), 'corners.C11R');
  if (!(C11Sweep > 0 && C11Sweep < 180)) throw new DraftError(outOfRange('Lower corner', 'C11 sweep', 0, 180, '°'), 'corners.C11Sweep');
  if (Math.abs(C11R - C1R) < 1e-9) throw new DraftError(cornerRadiiMatch('Lower corner', 'C11', 'C1'), 'corners.C11R');

  // the lower corner turns counterclockwise, on round the C, and clockwise when it inverts
  let turn = dist(C0, LCr) < C0.r ? 1 : -1;
  let pair = interceptCirclesAndPointCompoundBySweep(C0, LCr, C1R, C11R, turn * C11Sweep * TURN.degree)[1];
  if (!pair) throw buildCompoundMiss('Lower corner', 'C1', 'C11', C0, LCr, C1R, C11R, C11Sweep);
  let C1start = circleCircleIntersections(pair.C1, C0)[0];
  let C11start = circleCircleIntersections(pair.C1, pair.C2)[0];
  let C1 = arcFromCircleAndPoints(pair.C1, C1start, C11start);
  if (signedArcSweep(C1) * turn < 0) throw buildSweepMiss('Lower corner', 'C11', C0, LCr, C11R, C11Sweep);

  s.C1 = C1;
  s.C11 = arcFromCircleAndPoints(pair.C2, C11start, LCr);
}

// C0 runs counterclockwise down the C, from where C2 leaves it to where C1 does
function solveCenterArc(p: ViolinFamilyParams, C0: Circle, C2: Arc, C1: Arc): Arc {
  let { UCr, LCr } = p.corners!;
  let C2start = pointOnCircle(C2, C2.start);
  let C1start = pointOnCircle(C1, C1.start);
  let sweep = normalizeRadians(angleFromCenter(C0, C1start) - angleFromCenter(C0, C2start));

  if (sweep > TURN.half) {
    // each corner arc leaves C0 before its tip, so C0 turns less than the tips stand apart, unless
    // the two corner arcs have passed each other
    let betweenTips = normalizeRadians(angleFromCenter(C0, LCr) - angleFromCenter(C0, UCr));
    if (sweep <= betweenTips) throw new DraftError(tooSmall('Center bout', 'C0 radius'), 'bouts.C0R', [C0], [], [UCr, LCr]);
    let C2Lead = normalizeRadians(angleFromCenter(C0, C2start) - angleFromCenter(C0, UCr));
    let C1Lead = normalizeRadians(angleFromCenter(C0, LCr) - angleFromCenter(C0, C1start));
    throw new DraftError(centerCornersOverlap('Center bout'), C2Lead > C1Lead ? 'corners.C2R' : 'corners.C1R', [C0], [], [UCr, LCr]);
  }
  return arcFromCircleAndPoints(C0, C2start, C1start);
}

// the rib outline's arcs, gathered from the main bouts and the corners, the bout arcs as the
// corners trimmed them. Null unless every arc the options call for has solved.
// A later panel stands its own lines off this outline
export type RibArcs = {
  U0: Arc; U1: Arc; L0: Arc; L1: Arc; C0: Arc;
  C2: Arc | null; C1: Arc | null;
  U2: Arc | null; U3: Arc | null; U31: Arc | null; U4: Arc | null;
  L2: Arc | null; L3: Arc | null; L31: Arc | null; L4: Arc | null;
  C21: Arc | null; C11: Arc | null;
  V0: Arc | null;
};

export function solvedRibArcs(p: ViolinFamilyParams): RibArcs | null {
  updateSolved(p);
  let held = p.solved!.ribArcs;
  if (held.solve === undefined) held.solve = solveRibArcs(p);
  return held.solve;
}

export function solveRibArcs(p: ViolinFamilyParams): RibArcs | null {
  let m = solveMainBouts(p), c = solveCorners(p);
  if (!m || !c) return null;
  let k = p.corners!;
  let rib = {
    U0: m.U0, U1: c.U1, L0: m.L0, L1: c.L1, C0: c.C0, C2: c.C2, C1: c.C1,
    U2: c.U2, U3: c.U3, U31: c.U31, U4: c.U4,
    L2: c.L2, L3: c.L3, L31: c.L31, L4: c.L4,
    C21: c.C21, C11: c.C11,
    V0: m.V0,
  };
  let needed = [
    rib.U0, rib.U1, rib.L0, rib.L1, rib.C0,
    ...(k.cornerless ? [rib.U2, rib.L2] : [
      rib.C2, rib.C1,
      ...(k.useViolCornerUC ? [rib.U4] : [rib.U2, rib.U3, ...(k.U31DoubleArc ? [rib.U31] : [])]),
      ...(k.useViolCornerLC ? [rib.L4] : [rib.L2, rib.L3, ...(k.L31DoubleArc ? [rib.L31] : [])]),
      ...(k.C21DoubleArc ? [rib.C21] : []),
      ...(k.C11DoubleArc ? [rib.C11] : []),
    ]),
    ...(p.bouts!.useViolNeck ? [rib.V0] : []),
  ];
  return needed.every(arc => !!arc) ? rib as RibArcs : null;
}

// where each bout gives over to the C bout on the rib line: the corners' tips, or on a cornerless body
// the points where U2 and L2 touch C0. Null until a cornerless outline solves
export function calcCornerPoints(p: ViolinFamilyParams): { upper: Pt; lower: Pt } | null {
  if (!p.corners) return null;
  if (!p.corners.cornerless) return { upper: p.corners.UCr, lower: p.corners.LCr };
  let C0 = solvedRibArcs(p)?.C0;
  return C0 ? { upper: pointOnCircle(C0, C0.start), lower: pointOnCircle(C0, C0.end) } : null;
}

// which way a C corner arc's plate edge offsets. The ordinary corner hooks on round C0, centred
// inside its circle, and offsets in (-1); an inverted one (a Prescott corner) is centred outside
// and offsets out (1). A compound corner's second arc follows its first
export const calcCornerTurn = (arc: Arc | null, C0: Arc | null): 1 | -1 => arc && C0 && dist(arc, C0) > C0.r ? 1 : -1;

// where a corner tip goes before the maker has placed it, courtesy of David Beard: a line at the
// ratio height of the body, and a guide circle drawn from the bout to that line; where they cross
// is the default. Null until the main bouts solve, since the circles stand on U1 and L1
export function calcDefaultCornerTips(p: ViolinFamilyParams): { UCr: Pt; LCr: Pt } | null {
  if (!p.bouts) return null;
  let m = solveMainBouts(p)!;
  if (!m.U1 || !m.L1) return null;
  let inset = p.body.overhang + p.body.rib;
  let LBW = p.body.width;
  let UBW = p.bouts.UBW;

  let lgPt = new Pt(-LBW / 2, m.L1.y);
  let lgC = new Circle(lgPt.x, lgPt.y, LBW)
  let lgH = p.body.height * SEED_RATIOS.LCYtoH
  let LCr = lineCircleIntersection(lineFromPointAndSlope({ x: 0, y: lgH }, 0), lgC).sort((a, b) => a.x - b.x)[1]

  let ugPt = new Pt(-UBW / 2 + inset, m.U1.y);
  let ugC = new Circle(ugPt.x, ugPt.y, UBW) // scaler to make it a bit wider
  let ugH = p.body.height * SEED_RATIOS.UCYtoH
  let UCr = lineCircleIntersection(lineFromPointAndSlope({ x: 0, y: ugH }, 0), ugC).sort((a, b) => a.x - b.x)[1]

  return {
    UCr: new Pt(Math.round(UCr.x * 10) / 10, Math.round(UCr.y * 10) / 10),
    LCr: new Pt(Math.round(LCr.x * 10) / 10, Math.round(LCr.y * 10) / 10),
  };
}

// the center bout's width and each pair of tips' across the body, and how high up it each stands,
// stacked down its right
export function buildCornerMeasures(p: ViolinFamilyParams, c: CornersSolve): SheetMark[] {
  let { UCr, LCr, cornerless } = p.corners!;
  let edge = new Pt(p.body.width / 2, 0);
  let marks: SheetMark[] = [];
  if (c.C0 && c.CBW) {
    marks.push(
      { kind: 'dimension', from: new Pt(-c.CBW / 2, c.C0.y), to: new Pt(c.CBW / 2, c.C0.y) },
      { kind: 'dimension', from: new Pt(0, 0), to: new Pt(c.CBW / 2, c.C0.y), along: new Pt(0, 1), through: edge, offset: cornerless ? -4 : -8 },
    );
  }
  if (cornerless) return marks;
  marks.push(
    { kind: 'dimension', from: new Pt(-LCr.x, LCr.y), to: LCr, text: formatMm(2 * LCr.x) },
    { kind: 'dimension', from: new Pt(-UCr.x, UCr.y), to: UCr, text: formatMm(2 * UCr.x) },
    { kind: 'dimension', from: new Pt(0, 0), to: LCr, along: new Pt(0, 1), through: edge, offset: -4 },
    { kind: 'dimension', from: new Pt(0, 0), to: UCr, along: new Pt(0, 1), through: edge, offset: -12 },
  );
  return marks;
}

// each corner and C bout arc carried round to its full circle, in the arc's own ink
export const renderCornerCircles = (p: ViolinFamilyParams, c: CornersSolve, pal: PanelPalette) => (g: any, ui: any): void => {
  let k = p.corners!;
  let upperSide = pal.ink(1).faint(-2);
  let upperTip = pal.ink(4);
  let bout = pal.ink(3);
  let lowerSide = pal.ink(0).faint(-2);
  let lowerTip = pal.ink(2);

  if (k.useViolCornerUC) {
    if (c.U4) renderCircle(c.U4, upperSide, true)(g, ui);
  } else {
    if (c.U3) renderCircle(c.U3, upperTip, true)(g, ui);
    if (k.U31DoubleArc && c.U31) renderCircle(c.U31, upperTip, true)(g, ui);
  }
  if (k.useViolCornerLC) {
    if (c.L4) renderCircle(c.L4, lowerSide, true)(g, ui);
  } else {
    if (c.L3) renderCircle(c.L3, lowerTip, true)(g, ui);
    if (k.L31DoubleArc && c.L31) renderCircle(c.L31, lowerTip, true)(g, ui);
  }
  if (c.C2) renderCircle(c.C2, upperTip, true)(g, ui);
  if (k.C21DoubleArc && c.C21) renderCircle(c.C21, upperTip, true)(g, ui);
  if (c.C1) renderCircle(c.C1, lowerTip, true)(g, ui);
  if (k.C11DoubleArc && c.C11) renderCircle(c.C11, lowerTip, true)(g, ui);
  if (c.C0) renderCircle(c.C0, bout, true)(g, ui);
};

// the corners and C bout in their own colours on this panel, where their fields are; grey under
// another panel's work unless all arcs are shown. The plate edge offsets out from the bout-side
// arcs and in from the corner arcs that turn back onto the tip; in from C0, and from a C corner
// arc whichever way that arc turns (calcCornerTurn)
export const renderCorners = (
  p: ViolinFamilyParams,
  c: CornersSolve,
  pal: PanelPalette,
  flags: Pick<ViolinFamilyViewFlags, 'showModuleArcs' | 'showAllArcs' | 'renderOuterPath'>,
  currentModule: boolean,
  highlighted: { key: CornerHighlightKey; color: string } | null,
) => (g: any, ui: any): void => {
  let k = p.corners!;
  let inset = p.body.overhang + p.body.rib;
  let moduleArcs = (currentModule && flags.showModuleArcs) || flags.showAllArcs;

  let upperSide = pal.ink(1).faint(-2);
  let upperTip = pal.ink(4);
  let bout = pal.ink(3);
  let lowerSide = pal.ink(0).faint(-2);
  let lowerTip = pal.ink(2);

  if (highlighted) {
    if (highlighted.key === 'UCr' || highlighted.key === 'LCr') {
      // the tip's own crosshair goes down with the halo, so the mark reads with the module
      // crosshairs below switched off
      let tip = k[highlighted.key];
      for (let P of [tip, flipPointAboutY(tip)]) {
        renderPointHalo(P, highlighted.color)(g, ui);
        renderCrosshair(P, highlighted.color)(g, ui);
      }
    } else {
      let arc = c[highlighted.key];
      if (arc) {
        renderArcHalo(arc, highlighted.color)(g, ui);
        renderArcHalo(flipArcAboutY(arc), highlighted.color)(g, ui);
      }
    }
  }

  if (currentModule && flags.showModuleArcs && !k.cornerless) {
    for (let P of [k.UCr, flipPointAboutY(k.UCr)]) renderCrosshair(P, pal.ink(4).faint(5))(g, ui);
    for (let P of [k.LCr, flipPointAboutY(k.LCr)]) renderCrosshair(P, pal.ink(2).faint(5))(g, ui);
  }
  if (moduleArcs) {
    if (k.useViolCornerUC) {
      if (c.U4) renderMirroredArcFancy(c.U4, upperSide)(g, ui);
    } else {
      if (c.U3) renderMirroredArcFancy(c.U3, upperTip)(g, ui);
      if (k.U31DoubleArc && c.U31) renderMirroredArcFancy(c.U31, upperTip)(g, ui);
    }
    if (k.useViolCornerLC) {
      if (c.L4) renderMirroredArcFancy(c.L4, lowerSide)(g, ui);
    } else {
      if (c.L3) renderMirroredArcFancy(c.L3, lowerTip)(g, ui);
      if (k.L31DoubleArc && c.L31) renderMirroredArcFancy(c.L31, lowerTip)(g, ui);
    }
    if (c.C2) renderMirroredArcFancy(c.C2, upperTip)(g, ui);
    if (k.C21DoubleArc && c.C21) renderMirroredArcFancy(c.C21, upperTip)(g, ui);
    if (c.C1) renderMirroredArcFancy(c.C1, lowerTip)(g, ui);
    if (k.C11DoubleArc && c.C11) renderMirroredArcFancy(c.C11, lowerTip)(g, ui);
    if (c.C0) renderMirroredArcFancy(c.C0, bout)(g, ui);
  }

  // the outline at offset d from the rib line: 0 is the rib, unless the module arcs stand in
  // for it, and the inset is the plate's edge
  let offsets = [...(moduleArcs ? [] : [0]), ...(flags.renderOuterPath ? [inset] : [])];
  let upperOut = calcCornerTurn(c.C2, c.C0);
  let lowerOut = calcCornerTurn(c.C1, c.C0);
  let upperSideTrace = currentModule ? upperSide : pal.neutral;
  let upperTipTrace = currentModule ? upperTip : pal.neutral;
  let boutTrace = currentModule ? bout : pal.neutral;
  let lowerSideTrace = currentModule ? lowerSide : pal.neutral;
  let lowerTipTrace = currentModule ? lowerTip : pal.neutral;
  for (let d of offsets) {
    if (k.useViolCornerUC) {
      if (c.U4) renderMirroredArc(offsetArcRadius(c.U4, d), upperSideTrace, STROKE_WEIGHT.trace)(g, ui);
    } else {
      if (c.U3) renderMirroredArc(offsetArcRadius(c.U3, -d), upperTipTrace, STROKE_WEIGHT.trace)(g, ui);
      if (k.U31DoubleArc && c.U31) renderMirroredArc(offsetArcRadius(c.U31, -d), upperTipTrace, STROKE_WEIGHT.trace)(g, ui);
    }
    if (k.useViolCornerLC) {
      if (c.L4) renderMirroredArc(offsetArcRadius(c.L4, d), lowerSideTrace, STROKE_WEIGHT.trace)(g, ui);
    } else {
      if (c.L3) renderMirroredArc(offsetArcRadius(c.L3, -d), lowerTipTrace, STROKE_WEIGHT.trace)(g, ui);
      if (k.L31DoubleArc && c.L31) renderMirroredArc(offsetArcRadius(c.L31, -d), lowerTipTrace, STROKE_WEIGHT.trace)(g, ui);
    }
    if (c.C2) renderMirroredArc(offsetArcRadius(c.C2, upperOut * d), upperTipTrace, STROKE_WEIGHT.trace)(g, ui);
    if (k.C21DoubleArc && c.C21) renderMirroredArc(offsetArcRadius(c.C21, upperOut * d), upperTipTrace, STROKE_WEIGHT.trace)(g, ui);
    if (c.C1) renderMirroredArc(offsetArcRadius(c.C1, lowerOut * d), lowerTipTrace, STROKE_WEIGHT.trace)(g, ui);
    if (k.C11DoubleArc && c.C11) renderMirroredArc(offsetArcRadius(c.C11, lowerOut * d), lowerTipTrace, STROKE_WEIGHT.trace)(g, ui);
    if (c.C0) renderMirroredArc(offsetArcRadius(c.C0, -d), boutTrace, STROKE_WEIGHT.trace)(g, ui);
  }
};

// the radii are read against the inner width, the width less the inset both sides
export function calcCornersRatios(p: ViolinFamilyParams): Partial<ViolinFamilyRatios> {
  if (!p.corners || !p.bouts) return {};
  let b = p.bouts;
  let k = p.corners;
  let inset = p.body.overhang + p.body.rib;
  let LBW = p.body.width;
  let LBWI = LBW - 2 * inset;
  let CBW = (b.useKellyC0 || k.cornerless ? solveCorners(p)!.CBW : null) ?? b.CBW;

  return {
    U3toLBW: k.U3R / LBWI,
    U31toLBW: k.U31R / LBWI,
    L3toLBW: k.L3R / LBWI,
    L31toLBW: k.L31R / LBWI,
    UCYtoH: k.UCr.y / p.body.height,
    LCYtoH: k.LCr.y / p.body.height,
    CBWtoLBW: CBW / LBW,
    C0toLBW: b.C0R / LBWI,
    C2toLBW: k.C2R / LBWI,
    C21toLBW: k.C21R / LBWI,
    C1toLBW: k.C1R / LBWI,
    C11toLBW: k.C11R / LBWI,
  };
}

// an arc tangent to `from` and through the tip needs a radius that spans half the gap between them.
// With the tip inside the circle, it can't be so big that it wraps the tip from the far side either
function buildRadiusMiss(section: string, arc: string, from: Circle, tip: Pt, r: number): DraftError {
  let min = Math.abs(dist(from, tip) - from.r) / 2;
  let max = (dist(from, tip) + from.r) / 2;
  let message = r < min ? tooSmall(section, `${arc} corner radius`, min) : tooLarge(section, `${arc} corner radius`, max);
  return new DraftError(message, `corners.${arc}R`, [from], [], [tip]);
}

// no pair reaches the tip: the first arc's radius is out of reach, or the second arc turns too far
function buildCompoundMiss(section: string, first: string, second: string, from: Circle, tip: Pt, r1: number, r2: number, sweep: number): DraftError {
  let min = Math.abs(dist(from, tip) - from.r) / 2;
  let max = (dist(from, tip) + from.r) / 2;
  if (r1 < min || (dist(from, tip) < from.r && r1 > max)) return buildRadiusMiss(section, first, from, tip, r1);
  return buildSweepMiss(section, second, from, tip, r2, sweep);
}

// the most the second arc can turn is what it would turn on its own, with nothing left for the first
function buildSweepMiss(section: string, arc: string, from: Circle, tip: Pt, r: number, sweep: number): DraftError {
  let alone = interceptCirclesAndPoint(from, tip, r)[0];
  let max = alone && Math.abs(signedRadianDelta(angleFromCenter(alone, tip) - angleFromCenter(alone, circleCircleIntersections(from, alone)[0]))) / TURN.degree;
  return new DraftError(tooLarge(section, `${arc} sweep`, max < sweep ? max : undefined, '°'), `corners.${arc}Sweep`, [from], [], [tip]);
}
