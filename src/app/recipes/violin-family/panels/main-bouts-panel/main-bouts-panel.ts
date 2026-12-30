import { Component } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { circleCircleIntersections } from '../../../../helpers/math/draftMath';
import { angleFromCenter, flipArcAboutY, lineCircleIntersection, offsetArcRadius, pointOnCircle, spanArcAboutY, TURN } from '../../../../helpers/math/simpleGeometry';
import { renderArcFromArc, renderArcFromArcFancy, renderArcHalo, renderCircle, renderMirroredArc, renderMirroredArcFancy, renderRect, renderSegment, renderSheetMarks, renderSolveFailures } from '../../../../helpers/renderFuncs';
import { SheetMark } from '../../../../helpers/sheetDraft';
import { DraftError, needFields, readFailure, reportFailures } from '../../../../helpers/validators';
import { needsAboveZero, tooFarFromZero, tooLarge, tooSmall, violNeckTooWide } from '../../../../docs/messages';
import { Arc, Pt, Rectangle } from '../../../../models/types';
import { NumberStepperDirective } from '../../../../shared/number-stepper';
import { STROKE_WEIGHT } from '../../../../theme/palettes';
import { PanelPalette, ThemeService } from '../../../../theme/theme.service';
import { HighlightedArc, RenderLayer, ViolinFamilyParams, ViolinFamilyToggleKey, ViolinFamilyViewFlags } from '../../violin-family-types';
import { PanelComponentBase } from '../panel-component-base';
import { MainBoutsSolve, ViolNeckCap, ViolNeckJoin } from '../../violin-family-solves';
import { familyStandards, SEED_RATIOS, ViolinFamilyRatios } from '../../violin-family-seed';
import { renderCornerCircles, renderCorners, solveCorners } from '../corners-panel/corners-panel';
import { IconDirective } from '../../../../icons/icon.directive';

// The upper and lower bouts, half of each, mirrored across the centreline:
//   L0, U0  the join arcs, across the bottom and the top
//   L1, U1  the vesica arcs, round the side to the widest point
//   L2, U2  the arcs on toward the corners, drawn here for a short sweep; the corners end them
//   V0      the viol neck, which can take the place of the top

const JOIN_STUB_SWEEP = 25 * TURN.degree;
type MainBoutArcKey = 'U0' | 'U1' | 'U2' | 'L0' | 'L1' | 'L2' | 'V0';

@Component({
  selector: 'app-vf-main-bouts-panel',
  imports: [FormsModule, IconDirective, NumberStepperDirective],
  templateUrl: './main-bouts-panel.html',
  styleUrls: ['../../../../sidebar.css', '../../violin-family.css'],
})
export class MainBoutsPanel extends PanelComponentBase<MainBoutArcKey, ViolinFamilyRatios> {
  static readonly renderToggles: readonly ViolinFamilyToggleKey[] = ['showMeasurements', 'showModuleArcs', 'showAllArcs', 'showModuleCircles', 'showAllCircles', 'showBounds', 'renderOuterPath'];
  protected readonly pal = ThemeService.getPalette('classicCremona');

  // runs on every edit too, so the viol neck is seeded the first time it's turned on
  static seed(p: ViolinFamilyParams): void {
    if (!p.bouts) {
      let inset = p.body.overhang + p.body.rib;
      let LBW = p.body.width;
      let UBW = Math.round(LBW * SEED_RATIOS.UBtoLB);

      let UBWI = UBW - 2 * inset;
      let LBWI = LBW - 2 * inset;

      let U0R = Math.round(p.body.height * SEED_RATIOS.U0toH * 10) / 10;
      let U1R = Math.round(UBWI * SEED_RATIOS.U1toUBW * 10) / 10;
      let L0R = Math.round(p.body.height * SEED_RATIOS.L0toH * 10) / 10;
      let L1R = Math.round(LBWI * SEED_RATIOS.L1toLBW * 10) / 10;
      let U2R = Math.round(UBWI * SEED_RATIOS.U2toUBW);
      let L2R = Math.round(LBWI * SEED_RATIOS.L2toLBW);

      let CBW = Math.round(LBW * SEED_RATIOS.CBWtoLBW);
      let C0R = Math.round(LBWI * SEED_RATIOS.C0toLBW);

      // we want the midpoint between the upper and lower bout box
      let upperBoutLow = p.body.height - UBW
      let lowerBoutHigh = p.body.width
      let C0Y = lowerBoutHigh + (upperBoutLow - lowerBoutHigh) / 2

      p.bouts = { UBW, U0R, U1R, U2R, UJoinY: 0, L0R, L1R, L2R, LJoinY: 0, useViolNeck: false, viol: null, CBW, C0R, C0Y, useKellyC0: false };
    }

    if (p.bouts.useViolNeck && !p.bouts.viol) {
      p.bouts.viol = {
        width: familyStandards(p.body.height).neck.rootWidth,
        V0R: p.bouts.UBW / 5,
        joinTurn: 80,
        V0Sweep: 55,
      };
    }
  }

  // what the last draw solved
  m!: MainBoutsSolve;

  reportSolveFailures(): void {
    reportFailures(this.m.failures, 'Main Bouts');
  }

  protected buildCanvasLayers(): RenderLayer[] {
    let p = this.params;
    let b = p.bouts!;
    let m = this.m = solveMainBouts(p)!;
    this.shownFailures = m.failures;
    this.ratios = calcMainBoutsRatios(p);
    let c = solveCorners(p);
    // the join arcs end on their corner once there is one
    let joins = { U2: c?.U2 ?? m.U2, L2: c?.L2 ?? m.L2 };
    let arc = this.highlightedPart ? { ...m, ...joins }[this.highlightedPart.key] : null;
    let layers: RenderLayer[] = [];

    if (this.flags.showBounds) layers.push(renderBoutBounds(p, this.pal));
    if (this.flags.showModuleCircles || this.flags.showAllCircles) layers.push(renderMainBoutCircles(m, this.pal));
    if (this.flags.showAllCircles && c) layers.push(renderCornerCircles(p, c, this.pal));
    if (c) layers.push(renderCorners(p, c, this.pal, this.flags, false, null));
    layers.push(
      renderMainBouts(p, { ...m, ...joins }, this.pal, this.flags, true, arc ? { arc, color: this.highlightedPart!.color } : null),
      renderSolveFailures(m.failures, this.pal.alert, true),
    );
    if (this.flags.showMeasurements) layers.push(renderSheetMarks(buildMainBoutMeasures(p, m), this.pal.neutral, this.bodyScale));
    return layers;
  }
}

export function solveMainBouts(p: ViolinFamilyParams): MainBoutsSolve | null {
  if (!p.bouts) return null;
  let s: MainBoutsSolve = {
    U0: null, U1: null, U2: null, L0: null, L1: null, L2: null,
    V0: null, violCap: null, violOuterCap: null,
    failures: [],
  };

  try { solveLowerBout(p, s); } catch (e) { s.failures.push(readFailure(e, 'Lower bout')); }
  try { solveUpperBout(p, s); } catch (e) { s.failures.push(readFailure(e, 'Upper bout')); }
  return s;
}

function solveLowerBout(p: ViolinFamilyParams, s: MainBoutsSolve): void {
  let { overhang, rib, width } = p.body;
  let { L0R, L1R, L2R, LJoinY } = p.bouts!;
  needFields('Body', 'body', { overhang, rib });
  needFields('Lower bout', 'body', { width });
  needFields('Lower bout', 'bouts', { L0R, L1R, L2R, LJoinY });
  if (!(L0R > 0)) throw new DraftError(needsAboveZero('Lower bout', 'L0 join radius'), 'bouts.L0R');
  if (!(L1R > 0)) throw new DraftError(needsAboveZero('Lower bout', 'L1 vesica radius'), 'bouts.L1R');
  if (!(L2R > 0)) throw new DraftError(needsAboveZero('Lower bout', 'L2 radius'), 'bouts.L2R');

  let inset = overhang + rib;
  let edgeX = width / 2 - inset;
  if (!(edgeX > 0)) throw new DraftError(tooSmall('Lower bout', 'width', 2 * inset), 'body.width');
  let edge: [Pt, Pt] = [new Pt(edgeX, 0), new Pt(edgeX, width)];

  let vesicaCarries = LJoinY >= 0;
  let join = calcBoutJoin(edgeX, L1R, L2R, LJoinY, vesicaCarries);
  if (!join) throw new DraftError(tooFarFromZero('Lower bout', 'join height'), 'bouts.LJoinY');

  let L0 = new Arc(0, inset + L0R, L0R, 3 * TURN.quarter);
  // with the join level, the second circle meets the outer edge where theta = 0
  // thus its x position MUST be R away from the edge
  let L1 = new Arc(join.x, 0, L1R);
  // past the centreline, the two halves of the bout would cross
  if (L1.x <= 0) throw new DraftError(tooLarge('Lower bout', 'L1 vesica radius', vesicaCarries ? edgeX : undefined), 'bouts.L1R', [L0], [edge]);

  // therefore we have a vertical line where the circle could be
  // in order to cleanly intersect L0 we know the center of L1 must be along a circle
  // which is defined by being L1.r inset from L0
  // therefore the intersection of these two constraints, a vertical line, and a circle within L0 gives us our point
  if (L0R - L1R < L1.x) throw new DraftError(tooSmall('Lower bout', 'L0 join radius', L1.x + L1R), 'bouts.L0R', [L0], [edge]);
  L1.y = lineCircleIntersection({ m: Infinity, y: NaN, x: L1.x }, { x: L0.x, y: L0.y, r: L0R - L1R })[1].y;

  let touch = circleCircleIntersections(L0, L1)[0];
  L0.end = angleFromCenter(L0, touch);
  L1.start = angleFromCenter(L1, touch);
  L1.end = join.angle;

  // L2 touches L1 at the join, so its centre lies on the join's ray
  let L2 = new Arc(L1.x + (L1R - L2R) * Math.cos(join.angle), L1.y + (L1R - L2R) * Math.sin(join.angle), L2R);
  L2.start = join.angle;
  L2.end = join.angle + JOIN_STUB_SWEEP;

  s.L0 = L0;
  s.L1 = L1;
  s.L2 = L2;
}

function solveUpperBout(p: ViolinFamilyParams, s: MainBoutsSolve): void {
  let { overhang, rib, height } = p.body;
  let { UBW, U0R, U1R, U2R, UJoinY } = p.bouts!;
  let viol = p.bouts!.useViolNeck ? p.bouts!.viol : null;
  needFields('Body', 'body', { overhang, rib, height });
  needFields('Upper bout', 'bouts', { UBW, U0R, U1R, U2R, UJoinY });
  if (viol) needFields('Upper bout', 'bouts.viol', viol);
  if (!(U0R > 0)) throw new DraftError(needsAboveZero('Upper bout', 'U0 join radius'), 'bouts.U0R');
  if (!(U1R > 0)) throw new DraftError(needsAboveZero('Upper bout', 'U1 vesica radius'), 'bouts.U1R');
  if (!(U2R > 0)) throw new DraftError(needsAboveZero('Upper bout', 'U2 radius'), 'bouts.U2R');
  if (viol && !(viol.V0R > 0)) throw new DraftError(needsAboveZero('Upper bout', 'V0 radius'), 'bouts.viol.V0R');
  if (viol && !(viol.width > 0)) throw new DraftError(needsAboveZero('Upper bout', 'viol neck width'), 'bouts.viol.width');

  let inset = overhang + rib;
  let edgeX = UBW / 2 - inset;
  if (!(edgeX > 0)) throw new DraftError(tooSmall('Upper bout', 'width', 2 * inset), 'bouts.UBW');
  let edge: [Pt, Pt] = [new Pt(edgeX, height - UBW), new Pt(edgeX, height)];

  let vesicaCarries = UJoinY <= 0;
  let join = calcBoutJoin(edgeX, U1R, U2R, UJoinY, vesicaCarries);
  if (!join) throw new DraftError(tooFarFromZero('Upper bout', 'join height'), 'bouts.UJoinY');

  let U0: Arc;
  if (viol) {
    // the flat top face runs out to width/2, where V0 leaves the corner turning the outline down
    // from level, so its centre goes back V0R along the start ray from that corner
    let start = 3 * TURN.quarter - viol.joinTurn * TURN.degree;
    let end = start + viol.V0Sweep * TURN.degree;
    let corner = new Pt(viol.width / 2, height - inset);
    let V0 = new Arc(corner.x - Math.cos(start) * viol.V0R, corner.y - Math.sin(start) * viol.V0R, viol.V0R, start, end);
    s.V0 = V0;
    s.violCap = calcViolNeckCap(V0, 0);
    s.violOuterCap = calcViolNeckCap(V0, inset);

    // we know that U0 start is -Pi from V0 end
    let V0End = pointOnCircle(V0, V0.end);
    let U0start = V0.end - TURN.half;
    U0 = new Arc(V0End.x - Math.cos(U0start) * U0R, V0End.y - Math.sin(U0start) * U0R, U0R, U0start);
  }
  else {
    U0 = new Arc(0, height - inset - U0R, U0R, TURN.quarter);
  }

  // U1 is placed as L1 is, on a vertical line and inside U0. A viol neck starts U0 out from the
  // centreline, so there U1's centre may be past it
  let U1 = new Arc(join.x, 0, U1R);
  let U1Ys = lineCircleIntersection({ m: Infinity, y: NaN, x: U1.x }, { x: U0.x, y: U0.y, r: U0R - U1R });
  let fits = U0R > U1R && U1Ys.length > 0;
  if (U1.x <= 0 && !(viol && fits)) throw new DraftError(tooLarge('Upper bout', 'U1 vesica radius', vesicaCarries ? edgeX : undefined), 'bouts.U1R', [U0], [edge]);
  if (!fits) throw new DraftError(tooSmall('Upper bout', 'U0 join radius', viol ? undefined : U1.x + U1R), 'bouts.U0R', [U0], [edge]);
  U1.y = U1Ys[0].y;

  if (viol) {
    // past the limit the circles still touch, but U0 runs backwards to reach U1. The reach takes
    // half the neck's width
    let { headroom } = calcViolNeckJoinLimit(p)!;
    if (headroom < 0) throw new DraftError(violNeckTooWide('Upper bout', -2 * headroom), 'bouts.viol.width', [U0, U1]);
  }

  let touch = circleCircleIntersections(U0, U1)[0];
  U0.end = angleFromCenter(U0, touch);
  U1.start = angleFromCenter(U1, touch);
  U1.end = join.angle;

  let U2 = new Arc(U1.x + (U1R - U2R) * Math.cos(join.angle), U1.y + (U1R - U2R) * Math.sin(join.angle), U2R);
  U2.start = join.angle;
  U2.end = join.angle - JOIN_STUB_SWEEP;

  s.U0 = U0;
  s.U1 = U1;
  s.U2 = U2;
}

// where a bout's vesica arc (r1) hands over to the arc toward the corner (r2), joinY above the widest
// point: the join's angle on both arcs, and the vesica arc's centre x. Whichever arc crosses the
// widest point stands on the width line at edgeX, so the width holds wherever the join goes. Null
// where the join is further off than that arc reaches
export function calcBoutJoin(edgeX: number, r1: number, r2: number, joinY: number, vesicaCarries: boolean): { angle: number; x: number } | null {
  let carrier = vesicaCarries ? r1 : r2;
  if (Math.abs(joinY) >= carrier) return null;
  let angle = Math.asin(joinY / carrier);
  return { angle, x: edgeX - carrier + (carrier - r1) * Math.cos(angle) };
}

// how far the viol neck may reach across before U0 can no longer carry the outline out to U1. The
// point where U1 touches U0 moves inward as the neck grows, and once it falls behind V0's end the
// outline hooks. `reach` is V0's end in x, `limit` the furthest out that touch can be
export function calcViolNeckJoinLimit(p: ViolinFamilyParams): ViolNeckJoin | null {
  let b = p.bouts;
  if (!b?.useViolNeck || !b.viol) return null;
  let v = b.viol;
  let inset = p.body.overhang + p.body.rib;

  let start = 3 * TURN.quarter - v.joinTurn * TURN.degree;
  let end = start + v.V0Sweep * TURN.degree;

  let reach = v.width / 2 - v.V0R * Math.cos(start) + v.V0R * Math.cos(end);
  let join = calcBoutJoin(b.UBW / 2 - inset, b.U1R, b.U2R, b.UJoinY, b.UJoinY <= 0);
  if (!join) return null;
  let limit = join.x - b.U1R * Math.cos(end);

  return { reach, limit, headroom: limit - reach };
}

// where the neck meets its top face at offset d: V0's offset runs on (out) or is trimmed back (in)
// to the face's height, so the corner stays sharp. V0's new start and the face's end
export function calcViolNeckCap(V0: Arc, d: number): ViolNeckCap | null {
  let C = pointOnCircle(V0, V0.start);
  let topY = C.y + d;
  let P = calcNeckSeat(V0, V0.r - d, topY, C);
  if (!P || P.x <= 0) return null;
  return { v0Start: angleFromCenter(V0, P), topX: P.x, topY };
}

// where a circle about V0's centre crosses a height, on whichever branch the neck sits on
function calcNeckSeat(V0: Arc, r: number, y: number, corner: Pt): Pt | null {
  let dy = y - V0.y;
  let span = r * r - dy * dy;
  if (span <= 0) return null;
  let root = Math.sqrt(span);
  let x = Math.abs(V0.x - root - corner.x) <= Math.abs(V0.x + root - corner.x) ? V0.x - root : V0.x + root;
  return new Pt(x, y);
}

// the body's length down its left, and each bout's width across it at its widest
export function buildMainBoutMeasures(p: ViolinFamilyParams, m: MainBoutsSolve): SheetMark[] {
  let { height, width } = p.body;
  let UBW = p.bouts!.UBW;
  let marks: SheetMark[] = [{ kind: 'dimension', from: new Pt(0, 0), to: new Pt(0, height), through: new Pt(-width / 2, 0), offset: 5 }];
  if (m.L1) marks.push({ kind: 'dimension', from: new Pt(-width / 2, m.L1.y), to: new Pt(width / 2, m.L1.y) });
  if (m.U1) marks.push({ kind: 'dimension', from: new Pt(-UBW / 2, m.U1.y), to: new Pt(UBW / 2, m.U1.y) });
  return marks;
}

// the body's box with the rib line's inside it, and a square on each bout's width
export const renderBoutBounds = (p: ViolinFamilyParams, pal: PanelPalette) => (g: any, ui: any): void => {
  let h = p.body.height;
  let LBW = p.body.width;
  let UBW = p.bouts!.UBW;
  let inset = p.body.overhang + p.body.rib;
  let lower = pal.ink(0).faint(-2);
  let upper = pal.ink(1).faint(-2);
  renderRect(new Rectangle(new Pt(-LBW / 2, 0), new Pt(LBW / 2, h)), pal.neutral)(g, ui);
  renderRect(new Rectangle(new Pt(-LBW / 2 + inset, inset), new Pt(LBW / 2 - inset, h - inset)), pal.neutral)(g, ui);
  renderRect(new Rectangle(new Pt(-LBW / 2, 0), new Pt(LBW / 2, LBW)), lower)(g, ui);
  renderSegment(new Pt(-LBW / 2 + inset, 0), new Pt(-LBW / 2 + inset, LBW), lower)(g, ui);
  renderSegment(new Pt(LBW / 2 - inset, 0), new Pt(LBW / 2 - inset, LBW), lower)(g, ui);
  renderRect(new Rectangle(new Pt(-UBW / 2, h - UBW), new Pt(UBW / 2, h)), upper)(g, ui);
  renderSegment(new Pt(-UBW / 2 + inset, h - UBW), new Pt(-UBW / 2 + inset, h), upper)(g, ui);
  renderSegment(new Pt(UBW / 2 - inset, h - UBW), new Pt(UBW / 2 - inset, h), upper)(g, ui);
};

// each bout arc carried round to its full circle, in the arc's own ink
export const renderMainBoutCircles = (m: MainBoutsSolve, pal: PanelPalette) => (g: any, ui: any): void => {
  if (m.V0) renderCircle(m.V0, pal.ink(1), true)(g, ui);
  if (m.U0 && m.U1) {
    // U0 only leaves the centreline to follow a viol neck
    renderCircle(m.U0, pal.ink(1), !!m.V0)(g, ui);
    renderCircle(m.U1, pal.ink(1).faint(-2), true)(g, ui);
    if (m.U2) renderCircle(m.U2, pal.ink(1), true)(g, ui);
  }
  if (m.L0 && m.L1) {
    renderCircle(m.L0, pal.ink(0))(g, ui);
    renderCircle(m.L1, pal.ink(0).faint(-2), true)(g, ui);
    if (m.L2) renderCircle(m.L2, pal.ink(0), true)(g, ui);
  }
};

// the neck's flat top face
const renderViolNeckFace = (cap: ViolNeckCap, color: string) => (g: any, ui: any): void => {
  renderSegment(new Pt(cap.topX, cap.topY), new Pt(-cap.topX, cap.topY), color, STROKE_WEIGHT.trace)(g, ui);
};

// in their own colours on this panel, grey under another's work unless all arcs are shown
export const renderMainBouts = (
  p: ViolinFamilyParams,
  m: MainBoutsSolve,
  pal: PanelPalette,
  flags: Pick<ViolinFamilyViewFlags, 'showModuleArcs' | 'showAllArcs' | 'renderOuterPath'>,
  currentModule: boolean,
  highlighted: HighlightedArc | null,
) => (g: any, ui: any): void => {
  let inset = p.body.overhang + p.body.rib;
  let viol = p.bouts!.useViolNeck && !!m.V0;
  // a viol corner takes the bout to its tip in one arc, with no join arc
  let U2 = p.corners?.useViolCornerUC && !p.corners.cornerless ? null : m.U2;
  let L2 = p.corners?.useViolCornerLC && !p.corners.cornerless ? null : m.L2;
  let moduleArcs = (currentModule && flags.showModuleArcs) || flags.showAllArcs;

  let upper = pal.ink(1);
  let upperSide = upper.faint(-2);
  let lower = pal.ink(0);
  let lowerSide = lower.faint(-2);
  let top = currentModule ? upper : pal.neutral;
  let topSide = currentModule ? upperSide : pal.neutral;
  let bottom = currentModule ? lower : pal.neutral;
  let bottomSide = currentModule ? lowerSide : pal.neutral;
  // how far out from the rib line to trace: 0 is the rib, unless the module arcs stand in for it, and
  // the inset is the plate's edge
  let offsets = [...(moduleArcs ? [] : [0]), ...(flags.renderOuterPath ? [inset] : [])];

  if (highlighted) {
    renderArcHalo(highlighted.arc, highlighted.color)(g, ui);
    renderArcHalo(flipArcAboutY(highlighted.arc), highlighted.color)(g, ui);
  }

  if (moduleArcs) {
    if (viol) {
      renderMirroredArcFancy(m.V0!, upper)(g, ui);
      if (m.violCap) renderViolNeckFace(m.violCap, upper)(g, ui);
    }
    if (m.U0 && m.U1) {
      // the upper bout's top arc runs across the centreline, unless the neck has taken that ground
      if (viol) renderMirroredArcFancy(m.U0, upper)(g, ui);
      else renderArcFromArcFancy(spanArcAboutY(m.U0), upper)(g, ui);
      renderMirroredArcFancy(m.U1, upperSide)(g, ui);
      if (U2) renderMirroredArcFancy(U2, upper)(g, ui);
    }
    if (m.L0 && m.L1) {
      renderArcFromArcFancy(spanArcAboutY(m.L0), lower)(g, ui);
      renderMirroredArcFancy(m.L1, lowerSide)(g, ui);
      if (L2) renderMirroredArcFancy(L2, lower)(g, ui);
    }
  }

  for (let d of offsets) {
    let cap = d === 0 ? m.violCap : m.violOuterCap;
    if (viol && cap) {
      let V0 = offsetArcRadius(m.V0!, -d);
      V0.start = cap.v0Start;
      renderMirroredArc(V0, top, STROKE_WEIGHT.trace)(g, ui);
      renderViolNeckFace(cap, top)(g, ui);
    }
    if (m.U0 && m.U1) {
      if (viol) renderMirroredArc(offsetArcRadius(m.U0, d), top, STROKE_WEIGHT.trace)(g, ui);
      else renderArcFromArc(offsetArcRadius(spanArcAboutY(m.U0), d), top, STROKE_WEIGHT.trace)(g, ui);
      renderMirroredArc(offsetArcRadius(m.U1, d), topSide, STROKE_WEIGHT.trace)(g, ui);
      if (U2) renderMirroredArc(offsetArcRadius(U2, d), top, STROKE_WEIGHT.trace)(g, ui);
    }
    if (m.L0 && m.L1) {
      renderArcFromArc(offsetArcRadius(spanArcAboutY(m.L0), d), bottom, STROKE_WEIGHT.trace)(g, ui);
      renderMirroredArc(offsetArcRadius(m.L1, d), bottomSide, STROKE_WEIGHT.trace)(g, ui);
      if (L2) renderMirroredArc(offsetArcRadius(L2, d), bottom, STROKE_WEIGHT.trace)(g, ui);
    }
  }
};

// the radii are read against the inner width, the width less the inset both sides, but for the join
// radii, read against the height
export function calcMainBoutsRatios(p: ViolinFamilyParams): Partial<ViolinFamilyRatios> {
  if (!p.bouts) return {};
  let b = p.bouts;
  let inset = p.body.overhang + p.body.rib;
  let LBW = p.body.width;
  let UBWI = b.UBW - 2 * inset;
  let LBWI = LBW - 2 * inset;

  return {
    UBtoLB: b.UBW / LBW,
    U0toH: b.U0R / p.body.height,
    U1toUBW: b.U1R / UBWI,
    LBtoH: LBW / p.body.height,
    L0toH: b.L0R / p.body.height,
    L1toLBW: b.L1R / LBWI,
    U2toUBW: b.U2R / UBWI,
    L2toLBW: b.L2R / LBWI,
  };
}
