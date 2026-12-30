import { Component } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  renderPath, renderPointHalo, renderSegment, renderSegmentHalo, renderSheetMarks, renderSolveFailures, renderTranslatedLayers,
} from '../../../../helpers/renderFuncs';
import { formatMm, SheetMark } from '../../../../helpers/sheetDraft';
import { DraftError, needFields, readFailure, reportFailures } from '../../../../helpers/validators';
import { TooltipDirective } from '../../../../docs/tooltips';
import { NumberStepperDirective } from '../../../../shared/number-stepper';
import { applyRowMove, RowMove, RowReorderDirective } from '../../../../shared/row-reorder';
import { STROKE_WEIGHT } from '../../../../theme/palettes';
import { PanelPalette, ThemeService } from '../../../../theme/theme.service';
import { BassBarParams, RenderLayer, ViolinFamilyParams, ViolinFamilyToggleKey } from '../../violin-family-types';
import { PanelComponentBase } from '../panel-component-base';
import { updateSolved } from '../../violin-family-solved';
import { BassBarFace, BassBarSolve, LongArchingSolve, PlateSurface, ThicknessField } from '../../violin-family-solves';
import { renderPlateContour, solvedPlateContour } from '../plate-contour-panel/plate-contour-panel';
import { leftSide } from '../../violin-family-sides';
import { renderFholes, solveFholeContours } from '../fhole-contours-panel/fhole-contours-panel';
import { flattenPath } from '../../../../helpers/math/pathVibes';
import { calcSideViewOffsetX, renderPlateSideProfile, solveLongArching } from '../long-arching-panel/long-arching-panel';
import { stepAlong, TURN, vecAtAngle } from '../../../../helpers/math/simpleGeometry';
import { makeMonotoneSpline } from '../../../../helpers/math/vibeMath';
import { Matrix2D, pathFromPolyline, transformPath } from '../../../../helpers/math/pathMath';
import { innerSurfaceZAt, solvedThicknessField } from '../graduation-panel/graduation-panel';
import { solvedCrossArching } from '../cross-arching-panel/cross-arching-panel';
import { Pt } from '../../../../models/types';
import { barOutsideFholes, barNeedsEnds, barOffTop, barTooShallow, needsAboveZero, outOfRange } from '../../../../docs/messages';
import { IconDirective } from '../../../../icons/icon.directive';

// The bass bar, tried out on localhost only, once the top is graduated: where it sits in plan, and
// its underside, carved through points given as depths of wood below the inside of the top. Panel
// and solve, then the readings off the bar and the top, and the renders.

// the faces run the bar's length, the ends its width, the underside is carved through the points
const FACE_INK = 0;
const END_INK = 1;
const BOTTOM_INK = 3;
// the right face is the left's sibling
const RIGHT_FAINT = 3;
// two knots closer than this (% along the bar) collapse to the first
const KNOT_EPS = 1e-3;
// spacing of the reads round an f-hole
const FHOLE_STEP = 0.5;

// a violin's bar runs about three quarters of the body, 5.5 mm wide and 12 mm high at the middle,
// falling off to a few mm at the ends; the bigger instruments scale from it. Placeholder figures
const SEED_LENGTH_SHARE = 0.75;
const SEED_WIDTH_SHARE = 5.5 / 356;
const SEED_MIDDLE_SHARE = 12 / 356;
const SEED_QUARTER_SHARE = 6 / 356;
const SEED_END_SHARE = 1 / 356;

// a field's focus: the faces (length), the ends (width), or a point by its row
export type BassBarHighlight = 'faces' | 'ends' | number;

@Component({
  selector: 'app-vf-bassbar-panel',
  imports: [FormsModule, IconDirective, NumberStepperDirective, RowReorderDirective, TooltipDirective],
  templateUrl: './bassbar-panel.html',
  styleUrls: ['../../../../sidebar.css', '../../violin-family.css'],
})
export class BassBarPanel extends PanelComponentBase<BassBarHighlight> {
  static readonly renderToggles: readonly ViolinFamilyToggleKey[] = ['showMeasurements'];
  protected readonly pal = ThemeService.getPalette('orchid');
  protected readonly faceInk = FACE_INK;
  protected readonly endInk = END_INK;
  protected readonly bottomInk = BOTTOM_INK;

  static seed(p: ViolinFamilyParams): void {
    if (p.bassBar || !p.graduation || !p.fHoles) return;
    let h = p.body.height;
    p.bassBar = {
      length: Math.round(h * SEED_LENGTH_SHARE),
      width: Math.round(2 * h * SEED_WIDTH_SHARE) / 2,
      xOffset: -leftSide(p).fHoles!.UEye.x / 2,
      angle: 90,
      points: [
        { t: 50, h: Math.round(2 * h * SEED_MIDDLE_SHARE) / 2, mirror: false },
        { t: 25, h: Math.round(2 * h * SEED_QUARTER_SHARE) / 2, mirror: true },
        { t: 0, h: Math.round(2 * h * SEED_END_SHARE) / 2, mirror: true },
      ],
    };
  }

  // what the last draw solved; reportSolveFailures() reads it rather than solving again
  b!: BassBarSolve;

  get bb(): BassBarParams {
    return this.params.bassBar!;
  }

  reportSolveFailures(): void {
    reportFailures(this.b.failures, 'Bass Bar');
  }

  protected buildCanvasLayers(): RenderLayer[] {
    let p = this.params;
    let pc = solvedPlateContour(p)!;
    let a = solveLongArching(p)!;
    let b = this.b = solveBassBar(p)!;
    this.shownFailures = b.failures;
    let highlight = this.highlightedPart?.key ?? null;
    // the top alone, cut down the centreline and flat on its gluing plane, which holds still at the
    // side view's offset whatever the ribs do
    let side = a.ribs ? renderTranslatedLayers([
      renderPlateSideProfile(p, a, 'top', [], this.pal, true, { ground: true, gluingFace: false }),
      renderBassBarSideProfile(p, a, b, this.pal, this.flags.showMeasurements ? this.bodyScale : null, highlight),
    ], calcSideViewOffsetX(p) - a.ribs.zLower) : null;

    return [
      renderPlateContour(p, pc, this.pal, this.flags, false, false),
      renderFholes(p, this.pal),
      ...(side ? [side] : []),
      renderSolveFailures(b.failures, this.pal.alert),
      renderBassBar(b, this.pal, highlight),
    ];
  }

  // a new point fills the widest gap along the bar, mirrored twins included, at the depth between
  addPoint(): void {
    let knots = [...this.b.knots].sort((a, c) => a.bottom.y - c.bottom.y);
    let length = this.bb.length;
    let gap = 0, at = -1;
    for (let i = 0; i + 1 < knots.length; i++) {
      if (knots[i + 1].bottom.y - knots[i].bottom.y > gap) { gap = knots[i + 1].bottom.y - knots[i].bottom.y; at = i; }
    }
    if (at < 0) {
      this.bb.points.push({ t: 50, h: 0, mirror: false });
    } else {
      let lo = knots[at], hi = knots[at + 1];
      this.bb.points.push({
        t: +(50 * (lo.bottom.y + hi.bottom.y) / length).toFixed(1),
        h: +(((lo.topZ - lo.bottom.x) + (hi.topZ - hi.bottom.x)) / 2).toFixed(1),
        mirror: false,
      });
    }
    this.recordEditAndRedraw();
  }

  removePoint(index: number): void {
    this.bb.points.splice(index, 1);
    this.recordEditAndRedraw();
  }

  // the upper end first, as the side view stands
  sortPoints(): void {
    this.bb.points.sort((a, c) => c.t - a.t);
    this.recordEditAndRedraw();
  }

  // the table has no marker row, so the marker sits past the end
  moveRow(move: RowMove): void {
    applyRowMove(this.bb.points, this.bb.points.length, move);
    this.recordEditAndRedraw();
  }
}

// a later panel reads the bass bar by calling this; it returns and never writes to the params.
// `step` is the spacing along the bar between surface reads: coarse on screen, fine for export.
// The screen draws only the face nearer the rib, so the other is read only with `bothFaces`, as a
// toolpath round the bar wants. A bar over an f-hole, or too shallow, draws with its failure
export function solveBassBar(p: ViolinFamilyParams, step = 20, bothFaces = false): BassBarSolve | null {
  if (!p.bassBar) return null;
  let b: BassBarSolve = {
    upperLeft: null, upperRight: null, lowerLeft: null, lowerRight: null, left: null, right: null, bottom: [], knots: [], failures: [],
  };
  try { solvePosition(p, b); } catch (e) { b.failures.push(readFailure(e, 'Bass bar position')); }
  if (!b.lowerLeft) return b;
  try { solveShape(p, b, step, bothFaces); } catch (e) { b.failures.push(readFailure(e, 'Bass bar shape')); }
  return b;
}

// the bar in plan: a rectangle about its middle, which sits `xOffset` off the joint, halfway up the body
function solvePosition(p: ViolinFamilyParams, b: BassBarSolve): void {
  let { length, width, xOffset, angle } = p.bassBar!;
  needFields('Bass bar position', 'bassBar', { length, width, xOffset, angle });
  if (!(length > 0)) throw new DraftError(needsAboveZero('Bass bar position', 'length'), 'bassBar.length');
  if (!(width > 0)) throw new DraftError(needsAboveZero('Bass bar position', 'width'), 'bassBar.width');

  let along = vecAtAngle(angle * TURN.degree);
  let across = vecAtAngle(angle * TURN.degree + TURN.quarter);
  let middle = new Pt(xOffset, p.body.height / 2);
  let leftMiddle = stepAlong(middle, across, width / 2);
  let rightMiddle = stepAlong(middle, across, -width / 2);
  b.upperLeft = stepAlong(leftMiddle, along, length / 2);
  b.upperRight = stepAlong(rightMiddle, along, length / 2);
  b.lowerLeft = stepAlong(leftMiddle, along, -length / 2);
  b.lowerRight = stepAlong(rightMiddle, along, -length / 2);

  // each hole has to stay wholly on its own side of the bar; the upper eyes hold that even for
  // a bar too short to reach them
  let crowding = calcFholeClearances(p).filter(c => c.clearance <= 0).map(c => c.at);
  if (crowding.length) throw new DraftError(barOutsideFholes(), 'bassBar.xOffset', [], [], crowding);
}

// the bar from the side. Each point's depth is read on the centreline and the underside runs
// straight across the bar, so the face the top stands higher on is the taller. The spline runs
// through the knots in z, not in depth, so the underside stays a carved curve whatever the
// graduation does between them
function solveShape(p: ViolinFamilyParams, b: BassBarSolve, step: number, bothFaces: boolean): void {
  let { length, xOffset, angle, points } = p.bassBar!;
  for (let [i, { t, h }] of points.entries()) needFields('Bass bar shape', `bassBar.points[${i}]`, { t, h });
  for (let [i, { t }] of points.entries()) {
    if (t < 0 || t > 100) throw new DraftError(outOfRange('Bass bar shape', "a point's position", 0, 100, '%'), `bassBar.points[${i}].t`);
  }

  let raw = points
    .flatMap(({ t, h, mirror }, source) => mirror ? [{ t, h, source }, { t: 100 - t, h, source }] : [{ t, h, source }])
    .sort((a, c) => a.t - c.t);
  let stations = raw.filter((k, i) => i === 0 || k.t - raw[i - 1].t > KNOT_EPS);
  if (!stations.length || stations[0].t > KNOT_EPS || stations[stations.length - 1].t < 100 - KNOT_EPS)
    throw new DraftError(barNeedsEnds(), 'bassBar.points');

  // a top with no readings has no inside to carve against yet
  let surface = solvedCrossArching(p)?.top;
  let field = solvedThicknessField(p, 'top');
  if (!field) return;

  let along = vecAtAngle(angle * TURN.degree);
  let lowerMiddle = stepAlong(new Pt(xOffset, p.body.height / 2), along, -length / 2);
  let offTop: Pt[] = [];
  for (let { t, h, source } of stations) {
    let s = length * t / 100;
    let plan = stepAlong(lowerMiddle, along, s);
    let topZ = surface ? innerSurfaceZAt(surface, field, plan.x, plan.y) : null;
    if (topZ === null) offTop.push(plan);
    else b.knots.push({ bottom: new Pt(topZ - h, s), topZ, plan, source });
  }
  if (offTop.length || !surface) throw new DraftError(barOffTop(), 'bassBar.length', [], [], offTop);

  let bottomZAt = makeMonotoneSpline(b.knots.map(k => k.bottom.y), b.knots.map(k => k.bottom.x));
  let n = Math.max(1, Math.ceil(length / step));
  for (let i = 0; i <= n; i++) b.bottom.push(new Pt(bottomZAt(length * i / n), length * i / n));

  let { left, right } = solvedBassBarContact(p, b, surface, field, step, bothFaces);
  b.left = left && buildBassBarFace(left, bottomZAt);
  b.right = right && buildBassBarFace(right, bottomZAt);

  // the top falls away toward the rib, so the outer face is where the underside breaks through first
  let throughLeft = (left ?? []).filter(q => q.x <= bottomZAt(q.y));
  let throughRight = (right ?? []).filter(q => q.x <= bottomZAt(q.y));
  if (!throughLeft.length && !throughRight.length) return;
  // the depth to blame is the one nearest where the underside comes furthest through
  let worst = [...throughLeft, ...throughRight].reduce((a, c) => bottomZAt(c.y) - c.x > bottomZAt(a.y) - a.x ? c : a);
  let nearest = b.knots.reduce((a, c) => Math.abs(c.bottom.y - worst.y) < Math.abs(a.bottom.y - worst.y) ? c : a);
  throw new DraftError(barTooShallow(), `bassBar.points[${nearest.source}].h`, [], [], [
    ...throughLeft.map(q => stepAlong(b.lowerLeft!, along, q.y)),
    ...throughRight.map(q => stepAlong(b.lowerRight!, along, q.y)),
  ]);
}

// how near each f-hole comes to the bar, and where: negative where it runs in under it. The bass side
// first. Until the contours draw, the upper eyes stand in for the holes
export function calcFholeClearances(p: ViolinFamilyParams): { at: Pt; clearance: number }[] {
  if (!p.fHoles || !p.bassBar) return [];
  let bb = p.bassBar;
  let along = vecAtAngle(bb.angle * TURN.degree);
  let midpoint = { x: bb.xOffset, y: p.body.height / 2 };
  // toward the treble side, square to the bar
  let normal = { x: Math.abs(along.y), y: -along.x * Math.sign(along.y) };
  return [-1, 1].map(side => {
    let q = side < 0 ? leftSide(p) : p;
    let { UEye } = q.fHoles!;
    let outline = solveFholeContours(q)?.path;
    let traced = outline ? flattenPath(outline, FHOLE_STEP).flat() : [];
    let eye = new Pt(side * (UEye.x - normal.x * UEye.r), UEye.y - side * normal.y * UEye.r);
    let beside = traced
      .map(q => new Pt(side * q.x, q.y))
      .filter(q => Math.abs((q.x - midpoint.x) * along.x + (q.y - midpoint.y) * along.y) <= bb.length / 2);
    let clearance = (q: Pt) => side * ((q.x - midpoint.x) * normal.x + (q.y - midpoint.y) * normal.y) - bb.width / 2;
    let nearest = [eye, ...beside].reduce((least, q) => clearance(q) < clearance(least) ? q : least);
    return { at: nearest, clearance: clearance(nearest) };
  });
}

// where the bar's two sides cross a line square to the joint at height y, or null where it doesn't
// reach that far
export function bassBarAt(p: ViolinFamilyParams, y: number): { bassEdge: number; trebleEdge: number } | null {
  let bb = p.bassBar!;
  let along = vecAtAngle(bb.angle * TURN.degree);
  let rise = y - p.body.height / 2;
  let x = bb.xOffset + rise * along.x / along.y;
  let half = bb.width / 2 / Math.abs(along.y);
  if (!Number.isFinite(x) || !Number.isFinite(half) || !(Math.abs(rise) <= Math.abs(along.y) * bb.length / 2)) return null;
  return { bassEdge: x - half, trebleEdge: x + half };
}

// the face nearer the rib, the one the side view shows: its centre stands further off the joint
export function isLeftFaceOuter(b: BassBarSolve): boolean {
  return Math.abs(b.lowerLeft!.x + b.upperLeft!.x) >= Math.abs(b.lowerRight!.x + b.upperRight!.x);
}

// the inside of the top along the bar's faces as held on the params, read first if an edit has
// cleared it or it was last read at another step: the outer face always, the other with
// `bothFaces`. A depth edit moves neither face, so it stands through one: each read is slow, a few
// row solves
function solvedBassBarContact(
  p: ViolinFamilyParams, b: BassBarSolve, surface: PlateSurface, field: ThicknessField, step: number, bothFaces: boolean,
): { step: number; left: Pt[] | null; right: Pt[] | null } {
  updateSolved(p);
  let held = p.solved!.bassBarContact;
  if (held.solve === undefined || held.solve.step !== step) held.solve = { step, left: null, right: null };
  let isLeftOuter = isLeftFaceOuter(b);
  if (!held.solve.left && (isLeftOuter || bothFaces)) {
    held.solve.left = calcBassBarContact(surface, field, b.lowerLeft!, b.upperLeft!, step);
  }
  if (!held.solve.right && (!isLeftOuter || bothFaces)) {
    held.solve.right = calcBassBarContact(surface, field, b.lowerRight!, b.upperRight!, step);
  }
  return held.solve;
}

// the inside of the top along one face of the bar, from one end to the other, as (z, s), s the
// distance from `from`
export function calcBassBarContact(surface: PlateSurface, field: ThicknessField, from: Pt, to: Pt, step: number): Pt[] {
  let length = Math.hypot(to.x - from.x, to.y - from.y);
  let n = Math.max(1, Math.ceil(length / step));
  let contact: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    let z = innerSurfaceZAt(surface, field, from.x + (to.x - from.x) * i / n, from.y + (to.y - from.y) * i / n);
    if (z !== null) contact.push(new Pt(z, length * i / n));
  }
  return contact;
}

// the face's edge on the top, and the underside below it with the ends that join the two
export function buildBassBarFace(contact: Pt[], bottomZAt: (s: number) => number): BassBarFace | null {
  if (contact.length < 2) return null;
  let under = contact.map(q => new Pt(bottomZAt(q.y), q.y));
  return {
    edge: pathFromPolyline(contact),
    bottom: pathFromPolyline([contact[0], ...under, contact[contact.length - 1]]),
  };
}

export const renderBassBar = (b: BassBarSolve, pal: PanelPalette, highlight: BassBarHighlight | null) => (g: any, ui: any): void => {
  let { upperLeft, upperRight, lowerLeft, lowerRight } = b;
  if (!upperLeft || !upperRight || !lowerLeft || !lowerRight) return;
  let face = pal.ink(FACE_INK);
  let rightFace = face.faint(RIGHT_FAINT);
  let end = pal.ink(END_INK);
  let bottom = pal.ink(BOTTOM_INK);

  if (highlight === 'faces') {
    renderSegmentHalo(lowerLeft, upperLeft, face, STROKE_WEIGHT.focusHalo)(g, ui);
    renderSegmentHalo(lowerRight, upperRight, rightFace, STROKE_WEIGHT.focusHalo)(g, ui);
  } else if (highlight === 'ends') {
    renderSegmentHalo(upperLeft, upperRight, end, STROKE_WEIGHT.focusHalo)(g, ui);
    renderSegmentHalo(lowerLeft, lowerRight, end, STROKE_WEIGHT.focusHalo)(g, ui);
  } else if (typeof highlight === 'number') {
    for (let knot of b.knots) {
      if (knot.source === highlight) renderPointHalo(knot.plan, bottom)(g, ui);
    }
  }
  renderSegment(upperLeft, upperRight, end)(g, ui);
  renderSegment(lowerLeft, lowerRight, end)(g, ui);
  renderSegment(lowerLeft, upperLeft, face)(g, ui);
  renderSegment(lowerRight, upperRight, rightFace)(g, ui);
}

// each knot's depth of wood under the inside of the top, written past the bar's underside
function buildBarDepthMeasures(b: BassBarSolve, outerZ: number): SheetMark[] {
  return b.knots.map(knot => {
    let depth = knot.topZ - knot.bottom.x;
    return { kind: 'ordinates', origin: new Pt(outerZ + knot.topZ, knot.plan.y), axis: new Pt(0, 1), normal: new Pt(-1, 0), stations: [{ at: 0, height: depth, text: formatMm(depth) }], values: 'tip' };
  });
}

// the bar under the top plate's side profile, seen from the bass side: the face nearer the rib hides
// the other, so only it is drawn, its edge on the inside of the top and the underside below, in the
// plate's own flat frame as renderPlateSideProfile draws it. Each knot is measured down from the
// inside of the top on the bar's centreline, where a point's depth is read, so its measure starts a
// little above the face's edge wherever the top rises toward the joint
export const renderBassBarSideProfile = (
  p: ViolinFamilyParams, a: LongArchingSolve, b: BassBarSolve, pal: PanelPalette, measureScale: number | null, highlight: BassBarHighlight | null,
) => (g: any, ui: any): void => {
  let { lowerLeft, upperLeft, lowerRight, upperRight } = b;
  if (!a.ribs || !lowerLeft || !upperLeft || !lowerRight || !upperRight) return;
  let [f, lower, upper] = isLeftFaceOuter(b) ? [b.left, lowerLeft, upperLeft] : [b.right, lowerRight, upperRight];
  if (!f) return;
  let outerZ = a.ribs.zLower + p.arching!.top.thickness;
  // (z, s) along the face to the side view: s runs up the body by the bar's rise per millimetre
  let m: Matrix2D = [1, 0, 0, (upper.y - lower.y) / p.bassBar!.length, outerZ, lower.y];
  let face = pal.ink(FACE_INK);
  let bottom = pal.ink(BOTTOM_INK);

  for (let knot of b.knots) {
    if (knot.source === highlight) renderPointHalo(new Pt(outerZ + knot.bottom.x, knot.plan.y), bottom)(g, ui);
  }
  renderPath(transformPath(f.edge, m), face, STROKE_WEIGHT.section)(g, ui);
  renderPath(transformPath(f.bottom, m), bottom, STROKE_WEIGHT.section)(g, ui);
  if (measureScale) renderSheetMarks(buildBarDepthMeasures(b, outerZ), bottom, measureScale)(g, ui);
}
