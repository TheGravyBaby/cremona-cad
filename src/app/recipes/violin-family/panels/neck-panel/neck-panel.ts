import { Component } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  addVec, angleFromCenter, cross, dist, dot, intersectLines, lineFromTwoPoints, pointOnCircle, scaleVec, signedArcSweep, stepAlong, subVec, TURN, unitVec,
  vecAtAngle,
} from '../../../../helpers/math/simpleGeometry';
import { applyMatrix, Matrix2D, pathFromArc, pathFromLine, pathFromPolygon, transformPath, translatePath } from '../../../../helpers/math/pathMath';
import { occludePath } from '../../../../helpers/math/pathVibes';
import {
  renderArcHalo, renderDashedLine, renderPath, renderPolygon, renderSegment, renderSegmentHalo, renderSheetMarks, renderSolveFailures, renderStroke, renderTranslatedLayers,
} from '../../../../helpers/renderFuncs';
import { formatMm, SheetMark } from '../../../../helpers/sheetDraft';
import { DraftError, needFields, readFailure, reportFailures } from '../../../../helpers/validators';
import { Arc, arcFromCircle, Circle, Pt } from '../../../../models/types';
import { NumberStepperDirective } from '../../../../shared/number-stepper';
import { DASH, STROKE_WEIGHT } from '../../../../theme/palettes';
import { PanelPalette, ThemeService } from '../../../../theme/theme.service';
import { RenderLayer, ViolinFamilyParams, ViolinFamilyToggleKey } from '../../violin-family-types';
import { PanelComponentBase } from '../panel-component-base';
import { NeckSolve, PlateContourSolve, ScrollSolve } from '../../violin-family-solves';
import { familyStandards } from '../../violin-family-seed';
import { PLATE_LAYOUT_GAP, solvedPlateContour } from '../plate-contour-panel/plate-contour-panel';
import { defineFholePaths } from '../fhole-contours-panel/fhole-contours-panel';
import {
  placeOnTopPlate, renderBodySideProfile, ribHeightAt, calcSideViewOffsetX, solveLongArching, calcTopPlatePlacement,
} from '../long-arching-panel/long-arching-panel';
import { defineSideScrollPath } from '../pegbox-panel/pegbox-panel';
import { ScrollView, buildScrollBackViewStrokes, buildScrollFrontViewStrokes, solveScrollWidths } from '../scroll-widths-panel/scroll-widths-panel';
import { drawFirst, needsAboveZero, needsZeroOrMore, outOfRange, tooFarFrom, tooLarge } from '../../../../docs/messages';

// The neck set in the side elevation, and its widths in plan. Everything hangs off the top plate's
// edge at the neck end, so the rib taper carries through: the fingerboard plane stands off that edge
// by the overstand at the neck's angle, the neck's length along it from the mortise floor places
// the nut, and the back runs straight from under the nut through the lower thickness. The foot
// leaves the button tip at the heel angle and meets the back at the heel's corner; the heel is a
// cove rounding that corner down to the tip. Panel and solve, then the readings and the renders.

export type NeckHighlightKey = 'length' | 'upperThickness' | 'lowerThickness' | 'topWidth' | 'rootWidth' | 'heel' | 'heelAngle' | 'buttonHeight' | 'mortise' | 'overstand' | 'angle';

@Component({
  selector: 'app-vf-neck-panel',
  imports: [FormsModule, NumberStepperDirective],
  templateUrl: './neck-panel.html',
  styleUrls: ['../../../../sidebar.css', '../../violin-family.css'],
})
export class NeckPanel extends PanelComponentBase<NeckHighlightKey> {
  static readonly renderToggles: readonly ViolinFamilyToggleKey[] = ['showMeasurements'];
  protected readonly pal = ThemeService.getPalette('varnish');

  // the length runs along the fingerboard plane from the mortise floor, so the stop grows by the
  // overhang and the mortise, at the neck's lean. The foot starts square to the neck
  static seed(p: ViolinFamilyParams): void {
    if (p.neck || !p.arching) return;
    let s = familyStandards(p.body.height);
    let inPlate = (p.body.overhang + s.neck.mortiseDepth) / Math.cos(s.neck.angle * TURN.degree);
    p.neck = { length: Math.round((s.neckStop + inPlate) * 2) / 2, ...s.neck, heelAngle: s.neck.angle };
  }

  // what the last draw solved; reportSolveFailures() reads it
  n!: NeckSolve;

  reportSolveFailures(): void {
    reportFailures(this.n.failures, 'Neck');
  }

  protected buildCanvasLayers(): RenderLayer[] {
    let p = this.params;
    let n = this.n = solveNeck(p)!;
    this.shownFailures = n.failures;
    let pc = solvedPlateContour(p)!;
    let measured = this.flags.showMeasurements && !!n.neckTop && !!n.tip;
    return renderNeckViews(p, n, pc, this.pal, {
      corners: measured,
      front: [
        ...(measured ? [renderSheetMarks(buildNeckWidthMeasures(p, n), this.pal.neutral, this.instrumentScale)] : []),
        renderNeckHighlight(p, n, this.highlightedPart, 'front', pc.back ? -p.body.width * PLATE_LAYOUT_GAP : null),
      ],
      side: [
        ...(measured ? [renderSheetMarks(buildNeckMeasures(p, n), this.pal.neutral, this.instrumentScale)] : []),
        renderNeckHighlight(p, n, this.highlightedPart, 'side'),
        renderSolveFailures(n.failures, this.pal.alert),
      ],
    });
  }
}

// a later panel reads the neck by calling this; it returns and never writes to the params. A heel that
// can't stand leaves the back running straight down to the root
export function solveNeck(p: ViolinFamilyParams): NeckSolve | null {
  if (!p.neck || !p.arching) return null;
  let s: NeckSolve = {
    plateEdge: null, root: null, bottomFront: null, neckTop: null, backNut: null, backRoot: null, plateAtMortise: null,
    lowerThickness: null, tip: null, heelCorner: null, heel: null, heelFace: null, failures: [],
  };

  try { solveNeckLines(p, s); } catch (e) { s.failures.push(readFailure(e, 'Neck')); }
  if (!s.backRoot) return s;
  try { solveHeel(p, s); } catch (e) { s.failures.push(readFailure(e, 'Heel')); }
  return s;
}

// the front and the back. The fingerboard plane and the normal to it are both square to the neck's
// angle, which leaves the top plate tilted by that angle off the plate's own square-to-the-rib line
function solveNeckLines(p: ViolinFamilyParams, s: NeckSolve): void {
  let { length, upperThickness, lowerThickness, topWidth, rootWidth, mortiseDepth, overstand } = p.neck!;
  let { ribs } = solveLongArching(p)!;
  if (!ribs) throw new DraftError(drawFirst('Neck', 'ribs'), 'arching');
  needFields('Neck', 'neck', { length, angle: p.neck!.angle, upperThickness, lowerThickness, topWidth, rootWidth, mortiseDepth, overstand });
  if (!(length > 0)) throw new DraftError(needsAboveZero('Neck', 'length'), 'neck.length');
  if (!(upperThickness > 0)) throw new DraftError(needsAboveZero('Neck', 'upper thickness'), 'neck.upperThickness');
  if (!(lowerThickness > 0)) throw new DraftError(needsAboveZero('Neck', 'lower thickness'), 'neck.lowerThickness');
  if (!(topWidth > 0)) throw new DraftError(needsAboveZero('Neck', 'upper width'), 'neck.topWidth');
  if (!(rootWidth > 0)) throw new DraftError(needsAboveZero('Neck', 'lower width'), 'neck.rootWidth');
  if (mortiseDepth < 0) throw new DraftError(needsZeroOrMore('Neck', 'mortise depth'), 'neck.mortiseDepth');
  if (overstand < 0) throw new DraftError(needsZeroOrMore('Neck', 'overstand'), 'neck.overstand');
  if (!(p.neck!.angle > -90 && p.neck!.angle < 90)) throw new DraftError(outOfRange('Neck', 'neck angle', -90, 90, '°'), 'neck.angle');
  let buttonHeight = p.plateContour!.button.height;
  if (!Number.isFinite(buttonHeight) || buttonHeight < 0) throw new DraftError(needsZeroOrMore('Neck', 'button height'), 'plateContour.button.height');

  let angle = p.neck!.angle * TURN.degree;
  let h = p.body.height;
  let placement = calcTopPlatePlacement(p, ribs);
  let outerZ = ribs.zLower + p.arching!.top.thickness;
  let direction = vecAtAngle(angle + TURN.quarter);
  let normal = vecAtAngle(angle);
  let floorY = calcMortiseFloorY(p);
  s.plateEdge = placeOnTopPlate(placement, new Pt(outerZ, h));
  s.plateAtMortise = new Pt(ribHeightAt(p, floorY, ribs) + p.arching!.top.thickness, floorY); // note the plates are likely tapered, so we take the rib height at that Y then add the plate thickness
  let root = s.root = placeOnTopPlate(placement, new Pt(outerZ + overstand, h));
  let fingerboardPlane = lineFromTwoPoints(root, addVec(root, direction));
  let rootPlaneY = h - p.body.overhang;
  let neckAtRootPlane = intersectLines(fingerboardPlane, lineFromTwoPoints(new Pt(0, rootPlaneY), new Pt(1, rootPlaneY)))!;

  // the length runs along the fingerboard plane from the mortise floor to the nut's foot; the back
  // sits the upper thickness under the nut and runs straight through the lower under the heel
  let tip = s.tip = new Pt(0, h + buttonHeight);
  let bottomFront = s.bottomFront = intersectLines(fingerboardPlane, lineFromTwoPoints(new Pt(0, floorY), new Pt(1, floorY)))!;
  let neckTop = s.neckTop = stepAlong(bottomFront, direction, length);
  let backNut = s.backNut = stepAlong(neckTop, normal, -upperThickness);

  // the lower thickness is taken square to the plane through the button tip: the line the heel's
  // foot is cut along, so it is measured at the corner the heel rounds
  let front = stepAlong(root, direction, dot(subVec(tip, root), direction));
  let backHeel = stepAlong(front, normal, -lowerThickness);
  s.lowerThickness = [front, backHeel];
  s.backRoot = intersectLines(lineFromTwoPoints(backNut, backHeel), lineFromTwoPoints(neckAtRootPlane, addVec(neckAtRootPlane, normal)))!;
}

// the foot runs from the button tip at the heel angle up to the back, and the heel rounds the corner
// it makes there
function solveHeel(p: ViolinFamilyParams, s: NeckSolve): void {
  let { heelRadius, heelAngle, angle } = p.neck!;
  let tip = s.tip!, backNut = s.backNut!, backRoot = s.backRoot!;
  let backHeel = s.lowerThickness![1];
  if (!(heelRadius > 0)) throw new DraftError(needsAboveZero('Heel', 'heel radius'), 'neck.heelRadius');
  // no cove reaches a button tip the back has run out past
  if (!(calcTipDepthBehindBack(backHeel, backNut, tip) > 0)) throw new DraftError(tooLarge('Heel', 'lower thickness'), 'neck.lowerThickness');
  if (!(heelAngle > -90 && heelAngle < 90)) throw new DraftError(outOfRange('Heel', 'heel angle', -90, 90, '°'), 'neck.heelAngle');

  let foot = vecAtAngle(heelAngle * TURN.degree);
  let corner = intersectLines(lineFromTwoPoints(backNut, backHeel), lineFromTwoPoints(tip, addVec(tip, foot)));
  let alongBack = corner ? dot(subVec(corner, backRoot), subVec(backNut, backRoot)) / dist(backRoot, backNut) ** 2 : NaN;
  if (!corner || dot(subVec(corner, tip), foot) <= 0 || !(alongBack > 0 && alongBack < 1))
    throw new DraftError(tooFarFrom('Heel', 'heel angle', 'neck angle', angle, '°'), 'neck.heelAngle');

  s.heelCorner = new Pt(corner.x, corner.y);
  s.heel = solveCove(s.heelCorner, backNut, tip, heelRadius);
  let end = pointOnCircle(s.heel, s.heel.end);
  s.heelFace = dist(end, tip) > 1e-9 ? [end, tip] : null;
}

// how far behind the neck's back line the button tip sits: the heel only stands when it's positive
function calcTipDepthBehindBack(backRoot: Pt, backNut: Pt, tip: Pt): number {
  let backRunLength = dist(backRoot, backNut);
  if (backRunLength < 1e-9) return NaN;
  return cross(subVec(backNut, backRoot), subVec(tip, backRoot)) / backRunLength;
}

// the heel rounds `corner`, where the back meets the foot running out to the tip at the heel angle:
// a plain fillet if it fits, else the arc reaches the tip itself
function solveCove(corner: Pt, backNut: Pt, tip: Pt, radius: number): Arc {
  let footLength = dist(corner, tip);
  let up = unitVec(subVec(backNut, corner));
  let out = unitVec(subVec(tip, corner));
  // off the back toward the tip, where the arc's centre stands
  let cos = dot(up, out);
  let offBack = unitVec(subVec(out, scaleVec(up, cos)));

  let start: Pt;
  let end: Pt;
  let tangentRun = radius * Math.sqrt((1 + cos) / (1 - cos));
  if (tangentRun < footLength) {
    start = stepAlong(corner, up, tangentRun);
    end = stepAlong(corner, out, tangentRun);
  } else {
    let fromTip = subVec(stepAlong(corner, offBack, radius), tip);
    let along = dot(fromTip, up);
    let upBack = -along + Math.sqrt(Math.max(along * along - dot(fromTip, fromTip) + radius * radius, 0));
    start = stepAlong(corner, up, upBack);
    end = tip;
  }

  let center = stepAlong(start, offBack, radius);
  let circle: Circle = { x: center.x, y: center.y, r: radius };
  return arcFromCircle(circle, angleFromCenter(center, start), angleFromCenter(center, end));
}

// the mortise floor, inside the rib's outer face by the mortise depth
export function calcMortiseFloorY(p: ViolinFamilyParams): number {
  return p.body.height - p.body.overhang - p.neck!.mortiseDepth;
}

// the neck's half width seen from the front, top width at the nut to root width at the mortise
// floor; the fingerboard carries the same taper on down over the body
export function neckHalfWidthAt(p: ViolinFamilyParams, n: NeckSolve, y: number): number {
  let nk = p.neck!;
  let topY = n.neckTop!.y;
  return (nk.topWidth + (nk.rootWidth - nk.topWidth) * (topY - y) / (topY - calcMortiseFloorY(p))) / 2;
}

// the scroll's frame set on the neck: its origin the nut's foot on the neck's front, +x the
// fingerboard plane's normal and +y up the neck, so the neck's angle turns it
export function calcScrollOnNeck(p: ViolinFamilyParams, n: NeckSolve): Matrix2D {
  let angle = p.neck!.angle * TURN.degree;
  let normal = vecAtAngle(angle);
  let up = vecAtAngle(angle + TURN.quarter);
  return [normal.x, normal.y, up.x, up.y, n.neckTop!.x, n.neckTop!.y];
}

// how much deeper the back sits per mm along the fingerboard plane toward the heel, the back running
// straight from the upper thickness at the nut to the lower at the heel's corner. In the scroll's
// frame the back is x = -upperThickness + taper * y. Square, 0, until the neck solves
export function calcNeckTaper(p: ViolinFamilyParams, n: NeckSolve | null = solveNeck(p)): number {
  if (!n?.neckTop || !n.lowerThickness) return 0;
  return (p.neck!.lowerThickness - p.neck!.upperThickness) / dist(n.neckTop, n.lowerThickness[0]);
}

// the neck in plan, top width at the nut's foot to root width at the mortise floor
export function defineNeckInPlan(p: ViolinFamilyParams, n: NeckSolve): string {
  let nk = p.neck!;
  let floorY = calcMortiseFloorY(p);
  let topY = n.neckTop!.y;
  return pathFromPolygon([
    new Pt(-nk.rootWidth / 2, floorY), new Pt(nk.rootWidth / 2, floorY),
    new Pt(nk.topWidth / 2, topY), new Pt(-nk.topWidth / 2, topY),
  ]);
}

// what sets the neck, marked on its side elevation: here on the panel and on the printed neck page
export function buildNeckMeasures(p: ViolinFamilyParams, n: NeckSolve): SheetMark[] {
  let nk = p.neck!;
  let backThickness = p.arching!.back.thickness;
  let marks: SheetMark[] = [
    { kind: 'dimension', from: n.bottomFront!, to: n.neckTop!, offset: -14 },
    { kind: 'dimension', from: n.neckTop!, to: n.backNut!, offset: 4 },
    { kind: 'dimension', from: n.lowerThickness![1], to: n.lowerThickness![0], offset: 4 },
    { kind: 'angle', at: n.root!, base: TURN.quarter, turn: nk.angle * TURN.degree, radius: 0.42 * nk.length },
    { kind: 'dimension', from: new Pt(-backThickness, n.tip!.y), to: new Pt(-backThickness, p.body.height), offset: -4 },
  ];
  if (n.plateEdge) marks.push({ kind: 'dimension', from: n.plateEdge, to: n.root!, offset: -6 });
  if (n.heel) marks.push({ kind: 'callout', at: pointOnCircle(n.heel, n.heel.start + signedArcSweep(n.heel) / 2), dx: -16, dy: 9, text: `R ${formatMm(nk.heelRadius, 2)}` });
  if (n.heelCorner) marks.push({ kind: 'angle', at: n.tip!, base: 0, turn: nk.heelAngle * TURN.degree, radius: 0.6 * dist(n.tip!, n.heelCorner) });
  return marks;
}

// the neck's width at the nut and at the mortise's floor, over the front view
export function buildNeckWidthMeasures(p: ViolinFamilyParams, n: NeckSolve): SheetMark[] {
  let { topWidth, rootWidth } = p.neck!;
  let topY = n.neckTop!.y, floorY = calcMortiseFloorY(p);
  return [
    { kind: 'dimension', from: new Pt(-topWidth / 2, topY), to: new Pt(topWidth / 2, topY) },
    { kind: 'dimension', from: new Pt(-rootWidth / 2, floorY), to: new Pt(rootWidth / 2, floorY) },
  ];
}

// the front view, the back beside it, and the side elevation, each with the neck and the scroll on
// it. `front` and `side` are drawn over each view in its own frame, for a panel adding to the neck.
// Ground draws the neck all neutral, for a panel where the neck is what something else stands on
export function renderNeckViews(
  p: ViolinFamilyParams,
  n: NeckSolve,
  pc: PlateContourSolve,
  pal: PanelPalette,
  opts: { corners?: boolean; ground?: boolean; front?: RenderLayer[]; side?: RenderLayer[] },
): RenderLayer[] {
  let a = solveLongArching(p)!;
  let w = p.scroll ? solveScrollWidths(p) : null;
  let scroll = w && !w.scroll.failures.length ? w.scroll : undefined;
  let scrollInPlan = scroll && !w!.failures.length ? scroll : null;
  let side = [
    renderBodySideProfile(p, a, pc, pal, false, { ground: true }),
    renderNeck(p, n, pal, { corners: opts.corners, ground: opts.ground, scroll }),
    ...(opts.side ?? []),
  ];
  return [
    renderNeckFrontView(p, n, pc, scrollInPlan, pal, !!opts.ground),
    ...(opts.front ?? []),
    renderTranslatedLayers(side, calcSideViewOffsetX(p)),
  ];
}

// the neck in the side elevation, over the body's side profile. Only what a field sets is in
// colour: the front, the two thicknesses, the heel; the rest of the outline is plain. Ground,
// everything draws neutral and only the nut's end is closed: for a later panel where the neck is
// what something else stands on. A scroll solved whole is set on the neck's end, the pegbox running
// on past the nut and the back up to where the nape meets it, as the scroll panels draw it
export const renderNeck = (
  p: ViolinFamilyParams,
  n: NeckSolve,
  pal: PanelPalette,
  opts: { corners?: boolean; ground?: boolean; scroll?: ScrollSolve } = {},
) => (g: any, ui: any): void => {
  if (!n.root || !n.neckTop || !n.backNut || !n.backRoot || !n.bottomFront || !n.lowerThickness || !n.tip) return;
  let onNeck = opts.scroll ? calcScrollOnNeck(p, n) : null;
  let backTop = onNeck ? applyMatrix(onNeck, pointOnCircle(opts.scroll!.B6!, opts.scroll!.B6!.start)) : n.backNut;
  let buttonInk = opts.ground ? pal.neutral : pal.ink(1);
  let footInk = opts.ground ? pal.neutral : pal.ink(0).faint(-3);
  let heelInk = opts.ground ? pal.neutral : pal.ink(3);
  let frontInk = opts.ground ? pal.neutral : pal.ink(2);

  // the button: the back plate carried on past its edge, the heel's foot on top of it
  let backThickness = p.arching!.back.thickness;
  let h = p.body.height;
  renderPolygon([new Pt(0, h), new Pt(0, n.tip.y), new Pt(-backThickness, n.tip.y), new Pt(-backThickness, h)], buttonInk, STROKE_WEIGHT.section)(g, ui);

  // the foot from where it comes out of the plate at the mortise floor up to the fingerboard plane;
  // below it the foot is hidden in the block
  if (n.plateAtMortise) renderSegment(n.plateAtMortise, n.bottomFront, footInk, STROKE_WEIGHT.section)(g, ui);

  if (onNeck) {
    renderSegment(n.neckTop, applyMatrix(onNeck, new Pt(0, p.neck!.nutHeight)), pal.neutral, STROKE_WEIGHT.section)(g, ui);
    renderPath(transformPath(defineSideScrollPath(p, opts.scroll!), onNeck), pal.neutral, STROKE_WEIGHT.section)(g, ui);
  }

  let heel = n.heel;
  if (heel) {
    renderSegment(backTop, pointOnCircle(heel, heel.start), pal.neutral, STROKE_WEIGHT.section)(g, ui);
    renderPath(pathFromArc(heel), heelInk, STROKE_WEIGHT.section)(g, ui);
    if (n.heelFace) renderSegment(n.heelFace[0], n.heelFace[1], heelInk, STROKE_WEIGHT.section)(g, ui);
  } else {
    renderSegment(backTop, n.backRoot, pal.neutral, STROKE_WEIGHT.section)(g, ui);
  }

  // where the thicknesses are measured to: the back carried on under the nut, and to the corner the
  // heel hides
  if (opts.ground) {
    if (!onNeck) renderSegment(n.neckTop, n.backNut, pal.neutral, STROKE_WEIGHT.section)(g, ui);
  } else if (opts.corners) {
    if (onNeck) renderDashedLine(backTop, n.backNut, pal.neutral, DASH.hidden, STROKE_WEIGHT.section, 1)(g, ui);
    if (heel && n.heelCorner) {
      renderDashedLine(pointOnCircle(heel, heel.start), n.heelCorner, pal.neutral, DASH.hidden, STROKE_WEIGHT.section, 1)(g, ui);
      renderDashedLine(n.heelCorner, pointOnCircle(heel, heel.end), pal.neutral, DASH.hidden, STROKE_WEIGHT.section, 1)(g, ui);
    }
  }
  renderSegment(n.bottomFront, n.root, frontInk, STROKE_WEIGHT.section)(g, ui);
  renderSegment(n.root, n.neckTop, frontInk, STROKE_WEIGHT.section)(g, ui);

};

// the halo behind whatever the focused field measures, in the view that shows it: the widths in
// plan, everything else in the side elevation
const renderNeckHighlight = (
  p: ViolinFamilyParams,
  n: NeckSolve,
  highlighted: { key: NeckHighlightKey; color: string } | null,
  view: 'side' | 'front',
  backDx: number | null = null,
) => (g: any, ui: any): void => {
  if (!highlighted || !n.root || !n.neckTop || !n.backNut || !n.bottomFront || !n.lowerThickness || !n.tip) return;
  let { key, color } = highlighted;
  if ((key === 'topWidth' || key === 'rootWidth') !== (view === 'front')) return;
  let nk = p.neck!;
  let floorY = calcMortiseFloorY(p);
  switch (key) {
    case 'length': renderSegmentHalo(n.bottomFront, n.neckTop, color)(g, ui); break;
    case 'upperThickness': renderSegmentHalo(n.neckTop, n.backNut, color)(g, ui); break;
    case 'lowerThickness': renderSegmentHalo(n.lowerThickness[0], n.lowerThickness[1], color)(g, ui); break;
    case 'topWidth':
      for (let dx of backDx === null ? [0] : [0, backDx]) renderSegmentHalo(new Pt(dx - nk.topWidth / 2, n.neckTop.y), new Pt(dx + nk.topWidth / 2, n.neckTop.y), color)(g, ui);
      break;
    case 'rootWidth':
      for (let dx of backDx === null ? [0] : [0, backDx]) renderSegmentHalo(new Pt(dx - nk.rootWidth / 2, floorY), new Pt(dx + nk.rootWidth / 2, floorY), color)(g, ui);
      break;
    case 'heel': if (n.heel) renderArcHalo(n.heel, color)(g, ui); break;
    case 'heelAngle': if (n.heelCorner) renderSegmentHalo(n.tip, n.heelCorner, color)(g, ui); break;
    case 'buttonHeight': renderSegmentHalo(new Pt(0, p.body.height), n.tip, color)(g, ui); break;
    case 'mortise': renderSegmentHalo(new Pt(0, p.body.height - p.body.overhang), new Pt(0, floorY), color)(g, ui); break;
    case 'overstand': if (n.plateEdge) renderSegmentHalo(n.plateEdge, n.root, color)(g, ui); break;
    case 'angle': renderSegmentHalo(n.root, n.neckTop, color)(g, ui); break;
  }
};

// the neck below the nut is drawn already; from behind its sides run on up past the nut to the scroll
const renderScrollViewOnNeck = (view: ScrollView, sides: boolean, pal: PanelPalette) => (g: any, ui: any): void => {
  let { nut: _, neck, ...rest } = view;
  for (let stroke of [...Object.values(rest).flat(), ...(sides ? neck : [])]) renderStroke(stroke, pal.neutral)(g, ui);
};

// the instrument from the front, the top plate with whatever the neck covers cut away and the neck
// over it, and beside it the back with the neck's sides coming out past its edge, the plate nearest
// the eye. Only the two ends a width sets are in colour, the top the neck's and the root the root's,
// and neither on ground
const renderNeckFrontView = (p: ViolinFamilyParams, n: NeckSolve, pc: PlateContourSolve, scroll: ScrollSolve | null, pal: PanelPalette, ground: boolean) => (g: any, ui: any): void => {
  if (!n.neckTop) return;
  let nk = p.neck!;
  let neck = defineNeckInPlan(p, n);
  let holes = defineFholePaths(p);
  if (pc.top) renderPath(occludePath(pc.top, neck).visible, pal.neutral, STROKE_WEIGHT.trace)(g, ui);
  for (let d of [pc.purfling, pc.outerPurfling, holes.right, holes.left]) if (d) renderPath(occludePath(d, neck).visible, pal.neutral, STROKE_WEIGHT.guide)(g, ui);
  renderPath(neck, pal.neutral, STROKE_WEIGHT.section)(g, ui);

  let dx = -p.body.width * PLATE_LAYOUT_GAP;
  if (pc.back) {
    let back = translatePath(pc.back, dx, 0);
    renderPath(back, pal.neutral, STROKE_WEIGHT.trace)(g, ui);
    for (let d of [pc.purfling, pc.outerPurfling]) if (d) renderPath(translatePath(d, dx, 0), pal.neutral, STROKE_WEIGHT.guide)(g, ui);
    let floorY = calcMortiseFloorY(p);
    for (let side of [1, -1]) {
      let edge = pathFromLine(new Pt(dx + side * nk.rootWidth / 2, floorY), new Pt(dx + side * nk.topWidth / 2, n.neckTop.y));
      renderPath(occludePath(edge, back).visible, pal.neutral, STROKE_WEIGHT.section)(g, ui);
    }
    renderSegment(new Pt(dx - nk.topWidth / 2, n.neckTop.y), new Pt(dx + nk.topWidth / 2, n.neckTop.y), pal.neutral, STROKE_WEIGHT.section)(g, ui);
  }

  // the scroll's frame seen from the front: across stays across, up the neck foreshortens by the angle
  if (scroll) {
    let onNeck = calcScrollOnNeck(p, n);
    renderScrollViewOnNeck(buildScrollFrontViewStrokes(p, scroll, (x, y) => new Pt(x, onNeck[3] * y + onNeck[5]), 0), false, pal)(g, ui);
    if (pc.back) renderScrollViewOnNeck(buildScrollBackViewStrokes(p, scroll, (x, y) => new Pt(dx + x, onNeck[3] * y + onNeck[5]), 0), true, pal)(g, ui);
  }

  // drawn last, since they lie along the neck's own ends
  if (ground) return;
  renderSegment(new Pt(-nk.topWidth / 2, n.neckTop.y), new Pt(nk.topWidth / 2, n.neckTop.y), pal.ink(2).faint(3), STROKE_WEIGHT.section)(g, ui);
  if (pc.back) renderSegment(new Pt(dx - nk.topWidth / 2, n.neckTop.y), new Pt(dx + nk.topWidth / 2, n.neckTop.y), pal.ink(2).faint(3), STROKE_WEIGHT.section)(g, ui);
  renderSegment(new Pt(-nk.rootWidth / 2, calcMortiseFloorY(p)), new Pt(nk.rootWidth / 2, calcMortiseFloorY(p)), pal.ink(2).faint(-3), STROKE_WEIGHT.section)(g, ui);
};
