import { Component } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  angleFromCenter, angleWithinSweep, dist, stepAlong, normalizeRadians, placeCircleOnPointAtAngle, pointOnCircle, TURN,
  vecAtAngle,
} from '../../../../helpers/math/simpleGeometry';
import { circleCircleIntersections } from '../../../../helpers/math/draftMath';
import { arcsBounds } from '../../../../helpers/math/vibeMath';
import { arcPathData, combinePathStrings, pathFromLine } from '../../../../helpers/math/pathMath';
import { renderArcFromArc, renderArcFromArcFancy, renderArcHalo, renderPath, renderSegment, renderSegmentHalo, renderSheetMarks, renderSolveFailures } from '../../../../helpers/renderFuncs';
import { DraftError, readFailure, reportFailures } from '../../../../helpers/validators';
import { nearestFraction } from '../../../../helpers/nearestFraction';
import { Arc, Circle, Pt } from '../../../../models/types';
import { NumberStepperDirective } from '../../../../shared/number-stepper';
import { STROKE_WEIGHT } from '../../../../theme/palettes';
import { PanelPalette, ThemeService } from '../../../../theme/theme.service';
import {
  RenderLayer,
  ViolinFamilyParams,
  ViolinFamilyToggleKey,
  ViolinFamilyViewFlags,
} from '../../violin-family-types';
import { PanelComponentBase } from '../panel-component-base';
import { ScrollSolve } from '../../violin-family-solves';
import { buildScrollSideMeasures, isLongArc, renderScrollBounds, renderScrollNeck, renderVolute, calcScrollExtent, solveVolute } from '../volute-panel/volute-panel';
import { calcNeckTaper } from '../neck-panel/neck-panel';
import { needsAboveZero, needsValue, needsZeroOrMore, outOfRange, tooFarFromZero, tooLarge, tooSmall } from '../../../../docs/messages';

// The rest of the scroll's side, in the order it is solved, a back run and a front:
//   B3  the back's straight, on from B2 at the volute's end
//   B4  the arc turning back down to the duck tail
//   B5  the line from there toward the neck's back
//   B6  the nape, which fillets it in
//   F0  the front's flat, up from the nut
//   F1  the front's arc
//   F2  its straight
//   F3  the arc up into the spiral

export type PegboxHighlightKey = 'B3' | 'B4' | 'B5' | 'B6' | 'F0' | 'F1' | 'F2' | 'F3' | 'upperThickness';
export type ScrollLine = 'B3' | 'B5' | 'F0' | 'F2';

@Component({
  selector: 'app-vf-pegbox-panel',
  imports: [FormsModule, NumberStepperDirective],
  templateUrl: './pegbox-panel.html',
  styleUrls: ['../../../../sidebar.css', '../../violin-family.css'],
})
export class PegboxPanel extends PanelComponentBase<PegboxHighlightKey> {
  static readonly renderToggles: readonly ViolinFamilyToggleKey[] = ['showMeasurements', 'showModuleArcs', 'showBounds'];
  protected readonly pal = ThemeService.getPalette('stones');
  protected readonly nearestFraction = nearestFraction;

  // what the last draw solved; the readouts and reportSolveFailures() read it
  s!: ScrollSolve;
  extent: { height: number; width: number } | null = null;

  reportSolveFailures(): void {
    reportFailures(this.s.failures, 'Pegbox');
  }

  protected buildCanvasLayers(): RenderLayer[] {
    let p = this.params;
    let s = this.s = solveScroll(p)!;
    this.shownFailures = s.failures;
    this.extent = s.B4 ? calcScrollExtent(s) : null;
    let key = this.highlightedPart?.key;
    let color = this.highlightedPart?.color ?? '';
    let line = key === 'B3' || key === 'B5' || key === 'F0' || key === 'F2' ? calcScrollLines(p, s)[key]
      : key === 'upperThickness' ? [new Pt(0, 0), new Pt(-p.neck!.upperThickness, 0)] as [Pt, Pt]
      : null;
    let arc = key === 'B4' || key === 'B6' || key === 'F1' || key === 'F3' ? s[key] : null;
    // the volute as plain profile, so only what this panel edits is in colour. The profile needs
    // the whole scroll solved, so a miss falls back to the volute's own render
    let layers = [
      renderScrollNeck(p, s, this.pal),
      s.failures.length
        ? renderVolute(p, s, this.pal, this.flags, false, null)
        : renderPath(defineSideScrollPath(p, s), this.pal.neutral, STROKE_WEIGHT.trace),
      renderPegbox(p, s, this.pal, this.flags, true, arc ? { arc, color } : null, line ? { line, color } : null),
    ];
    if (this.flags.showBounds && s.B2) layers.push(renderScrollBounds(s, this.pal));
    if (this.flags.showMeasurements && !s.failures.length) layers.push(renderSheetMarks(buildScrollSideMeasures(p, s), this.pal.neutral, this.headScale));
    layers.push(renderSolveFailures(s.failures, this.pal.alert));
    return layers;
  }
}

// the scroll's side solved whole, the volute's solve run on: the back from B2's end down to the nape, the
// front up from the nut. A run stops at the first bad part, with what came before it already on the
// solve. A later panel reads the scroll by calling this; it returns and never writes to the params
export function solveScroll(p: ViolinFamilyParams): ScrollSolve | null {
  let s = solveVolute(p);
  if (!s || !s.spiral) return s;

  if (s.B2) try { solveBack(p, s); } catch (e) { s.failures.push(readFailure(e, 'Back')); }
  try { solveFront(p, s); } catch (e) { s.failures.push(readFailure(e, 'Front')); }
  return s;
}

function solveBack(p: ViolinFamilyParams, s: ScrollSolve): void {
  let v = p.scroll!;
  let B2 = s.B2!;
  // the neck's back leans off the fingerboard plane with the taper, thinning on up past the nut
  let taper = calcNeckTaper(p);
  let lean = Math.atan(taper);

  // a cleared field is null, which passes `>= 0`, so it is asked for first
  if (!Number.isFinite(v.B3Length) || v.B3Length < 0) throw new DraftError(needsZeroOrMore('Back', 'B3 length'), 'scroll.B3Length');
  let foot = stepAlong(pointOnCircle(B2, B2.end), vecAtAngle(B2.end + TURN.quarter), v.B3Length);

  // B4 turns back clockwise, so as a counterclockwise sweep it runs from the duck tail to the foot
  let B4end = B2.end - TURN.half;
  if (!(v.B4R > 0)) throw new DraftError(needsAboveZero('Back', 'B4 radius'), 'scroll.B4R');
  // negative lifts the duck tail above the nut; only a missing number is refused
  if (!Number.isFinite(v.hang)) throw new DraftError(needsValue('Back', 'hang'), 'scroll.hang');
  let B4 = placeCircleOnPointAtAngle(v.B4R, foot, B4end);
  // the duck tail comes down to its hang below the nut's lower edge: of the two angles on the
  // circle at that height, the one the shortest sweep to B4's foot reaches first
  let level = (-v.hang - B4.y) / B4.r;
  if (Math.abs(level) > 1) throw new DraftError(tooSmall('Back', 'B4 radius'), 'scroll.B4R', [B4]);
  let below = Math.asin(level);
  s.B4 = new Arc(B4.x, B4.y, B4.r, B4end - Math.min(calcSweepBackTo(below, B4end), calcSweepBackTo(TURN.half - below, B4end)), B4end);

  let duckTail = pointOnCircle(s.B4, s.B4.start);
  if (!(v.B6R > 0)) throw new DraftError(needsAboveZero('Back', 'B6 radius'), 'scroll.B6R');
  if (!Number.isFinite(v.B5Angle)) throw new DraftError(needsValue('Back', 'B5 angle'), 'scroll.B5Angle');

  // B5 leaves the duck tail at its angle off square, rising toward the neck's back, and the
  // nape, B6, fillets the corner it makes there. Its centre is a radius below the line and a
  // radius off the back, which puts it on x = taper * y + offset
  let tilt = v.B5Angle * TURN.degree;
  let dir = new Pt(Math.cos(tilt), Math.sin(tilt));
  let inset = new Pt(duckTail.x + Math.sin(tilt) * v.B6R, duckTail.y - Math.cos(tilt) * v.B6R);
  let offset = -p.neck!.upperThickness - v.B6R * Math.hypot(1, taper);
  let closing = dir.x - taper * dir.y;
  if (!(closing > 1e-9)) throw new DraftError(tooFarFromZero('Back', 'B5 angle'), 'scroll.B5Angle');
  let run = (taper * inset.y + offset - inset.x) / closing;
  let center = new Pt(inset.x + dir.x * run, inset.y + dir.y * run);
  if (run < 0) {
    let line: [Pt, Pt] = [duckTail, new Pt(duckTail.x + dir.x * run, duckTail.y + dir.y * run)];
    throw new DraftError(tooLarge('Back', 'nape radius'), 'scroll.B6R', [new Circle(center.x, center.y, v.B6R)], [line]);
  }
  s.B6 = new Arc(center.x, center.y, v.B6R, -lean, TURN.quarter + tilt);
}

function solveFront(p: ViolinFamilyParams, s: ScrollSolve): void {
  let v = p.scroll!;
  if (!Number.isFinite(v.F0Length) || v.F0Length < 0) throw new DraftError(needsZeroOrMore('Front', 'F0 length'), 'scroll.F0Length');
  let top = new Pt(0, p.neck!.nutHeight + v.F0Length);

  let F1End = v.F1Sweep * TURN.degree;
  if (!(v.F1R > 0)) throw new DraftError(needsAboveZero('Front', 'F1 radius'), 'scroll.F1R');
  if (!(F1End > 0) || F1End > TURN.full) throw new DraftError(outOfRange('Front', 'F1 sweep', 0, 360, '°'), 'scroll.F1Sweep');
  let F1 = placeCircleOnPointAtAngle(v.F1R, top, 0);
  s.F1 = new Arc(F1.x, F1.y, F1.r, 0, F1End);

  if (!Number.isFinite(v.F2Length) || v.F2Length < 0) throw new DraftError(needsZeroOrMore('Front', 'F2 length'), 'scroll.F2Length');
  let foot = stepAlong(pointOnCircle(s.F1, s.F1.end), vecAtAngle(s.F1.end + TURN.quarter), v.F2Length);

  // F3 curves back clockwise until it first crosses a drawn arc of the spiral
  if (!(v.F3R > 0)) throw new DraftError(needsAboveZero('Front', 'F3 radius'), 'scroll.F3R');
  let F3end = s.F1.end + TURN.half;
  let F3 = placeCircleOnPointAtAngle(v.F3R, foot, F3end);
  let sweep = Infinity;
  for (let arc of s.spiral!) {
    for (let crossing of circleCircleIntersections(F3, arc)) {
      if (!angleWithinSweep(angleFromCenter(arc, crossing), arc.start, arc.end)) continue;
      let a = normalizeRadians(F3end - angleFromCenter(F3, crossing));
      if (a > 1e-9 && a < sweep) sweep = a;
    }
  }
  if (sweep === Infinity) throw new DraftError(tooSmall('Front', 'F3 radius'), 'scroll.F3R', [F3]);
  s.F3 = new Arc(F3.x, F3.y, F3.r, F3end - sweep, F3end);
}

function calcSweepBackTo(a: number, end: number): number {
  return normalizeRadians(end - a) || TURN.full;
}

// the lines aren't solved as parts: each runs between solved arcs, so it is read off here, null where
// its arc hasn't solved or its length can't be drawn
export function calcScrollLines(p: ViolinFamilyParams, s: ScrollSolve): Record<ScrollLine, [Pt, Pt] | null> {
  let v = p.scroll!;
  let nutTop = new Pt(0, p.neck!.nutHeight);
  let backTop = s.B2 ? pointOnCircle(s.B2, s.B2.end) : null;
  let frontTop = s.F1 ? pointOnCircle(s.F1, s.F1.end) : null;
  return {
    B3: backTop && v.B3Length >= 0 ? [backTop, stepAlong(backTop, vecAtAngle(s.B2!.end + TURN.quarter), v.B3Length)] : null,
    B5: s.B4 && s.B6 ? [pointOnCircle(s.B4, s.B4.start), pointOnCircle(s.B6, s.B6.end)] : null,
    F0: s.spiral && v.F0Length >= 0 ? [nutTop, new Pt(nutTop.x, nutTop.y + v.F0Length)] : null,
    F2: frontTop && v.F2Length >= 0 ? [frontTop, stepAlong(frontTop, vecAtAngle(s.F1!.end + TURN.quarter), v.F2Length)] : null,
  };
}

// the scroll's side profile off a scroll solved whole: the back from the eye's back under the eye and
// out round the spiral and down to where the nape meets the neck's back, then the front up from the
// nut. B4, the nape and F3 are solved counterclockwise but turn clockwise along the edge, so they're
// drawn end to start to keep every piece running on from the last
export function defineSideScrollPath(p: ViolinFamilyParams, s: ScrollSolve): string {
  let v = p.scroll!;
  let [B0, B1, B2, B4, B6, F1, F3] = [s.B0!, s.B1!, s.B2!, s.B4!, s.B6!, s.F1!, s.F3!];
  let flatTop = pointOnCircle(F1, F1.start);
  let back = [
    arcPathData(s.eye!, s.eye!.r, -TURN.half, 0),
    ...[...s.spiral!].reverse().map(a => arcPathData(a, a.r, a.start, a.end)),
    arcPathData(B0, B0.r, B0.start, B0.end), arcPathData(B1, B1.r, B1.start, B1.end), arcPathData(B2, B2.r, B2.start, B2.end),
    pathFromLine(pointOnCircle(B2, B2.end), pointOnCircle(B4, B4.end)),
    arcPathData(B4, B4.r, B4.end, B4.start, true),
    pathFromLine(pointOnCircle(B4, B4.start), pointOnCircle(B6, B6.end)),
    arcPathData(B6, B6.r, B6.end, B6.start, true),
  ];
  let front = [
    pathFromLine(new Pt(flatTop.x, flatTop.y - v.F0Length), flatTop),
    arcPathData(F1, F1.r, F1.start, F1.end),
    pathFromLine(pointOnCircle(F1, F1.end), pointOnCircle(F3, F3.end)),
    arcPathData(F3, F3.r, F3.end, F3.start, true),
  ];
  return combinePathStrings([...back, ...front]);
}

// the side view's box: its furthest reach left, right, down and up, exact off the arcs
// defineSideScrollPath draws. Every straight in it ends on those arcs but the flat, whose foot on
// the nut's top goes in as a point of its own
export function calcSideScrollBounds(p: ViolinFamilyParams, s: ScrollSolve) {
  let eye = s.eye!;
  let underEye = new Arc(eye.x, eye.y, eye.r, -TURN.half, 0);
  let flatTop = pointOnCircle(s.F1!, s.F1!.start);
  let flatFoot = new Pt(flatTop.x, flatTop.y - p.scroll!.F0Length);
  return arcsBounds([underEye, ...s.spiral!, s.B0!, s.B1!, s.B2!, s.B4!, s.B6!, s.F1!, s.F3!], [flatFoot]);
}

// a straight of no length, or a duck tail already at the nape, has nothing to draw
const renderScrollLine = ([a, b]: [Pt, Pt], color: string) => (g: any, ui: any): void => {
  if (dist(a, b) > 1e-9) renderSegment(a, b, color, STROKE_WEIGHT.trace)(g, ui);
};

// the back from B2's end down to the nape, and the front up from the nut. The back's straight takes
// B2's colour, the others their arc's, the nape's line the nape's
export const renderPegbox = (
  p: ViolinFamilyParams,
  s: ScrollSolve,
  pal: PanelPalette,
  flags: Pick<ViolinFamilyViewFlags, 'showModuleArcs'>,
  currentModule: boolean,
  highlighted: { arc: Arc; color: string } | null,
  highlightedLine: { line: [Pt, Pt]; color: string } | null,
) => (g: any, ui: any): void => {
  let fancy = currentModule && flags.showModuleArcs;
  if (highlighted) renderArcHalo(highlighted.arc, highlighted.color, undefined, undefined, isLongArc(highlighted.arc))(g, ui);
  if (highlightedLine) renderSegmentHalo(...highlightedLine.line, highlightedLine.color)(g, ui);

  if (fancy) {
    if (s.B4) renderArcFromArcFancy(s.B4, pal.ink(1).faint(-1), isLongArc(s.B4))(g, ui);
    if (s.B6) renderArcFromArcFancy(s.B6, pal.ink(1).faint(5), isLongArc(s.B6))(g, ui);
    if (s.F1) renderArcFromArcFancy(s.F1, pal.ink(3), isLongArc(s.F1))(g, ui);
    if (s.F3) renderArcFromArcFancy(s.F3, pal.ink(3).faint(-3), isLongArc(s.F3))(g, ui);
  } else {
    if (s.B4) renderArcFromArc(s.B4, pal.ink(1).faint(-1), STROKE_WEIGHT.trace, isLongArc(s.B4))(g, ui);
    if (s.B6) renderArcFromArc(s.B6, pal.ink(1).faint(5), STROKE_WEIGHT.trace, isLongArc(s.B6))(g, ui);
    if (s.F1) renderArcFromArc(s.F1, pal.ink(3), STROKE_WEIGHT.trace, isLongArc(s.F1))(g, ui);
    if (s.F3) renderArcFromArc(s.F3, pal.ink(3).faint(-3), STROKE_WEIGHT.trace, isLongArc(s.F3))(g, ui);
  }

  let lines = calcScrollLines(p, s);
  if (lines.B3) renderScrollLine(lines.B3, pal.ink(1).faint(-3))(g, ui);
  if (lines.B5) renderScrollLine(lines.B5, pal.ink(1).faint(5))(g, ui);
  if (lines.F0) renderScrollLine(lines.F0, pal.ink(3).faint(-3))(g, ui);
  if (lines.F2) renderScrollLine(lines.F2, pal.ink(3))(g, ui);
};
