import { Component, OnChanges, SimpleChanges } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { circleCircleIntersections } from '../../../../helpers/math/draftMath';
import {
  angleFromCenter, angleOnDrawnArc, arcHorizontalIntersections, arcOnSide, circleOnSide, dist,
  lineCircleIntersection, lineFromPointAndAngle, pointOnCircle, ptOnSide, rotatePointAbout, TURN,
} from '../../../../helpers/math/simpleGeometry';
import { pathFromPolyline, samplePathToPolyline } from '../../../../helpers/math/pathMath';
import { distPointToPolyline, isInsideCrossings, polylineCrossingsAtY } from '../../../../helpers/math/vibeMath';
import { nearestFraction, nearestSmallFraction } from '../../../../helpers/nearestFraction';
import {
  renderArcFromArcFancy, renderCircle, renderDashedLine, renderPath, renderRect, renderSegment, renderSideSolveFailures, renderSmallCrosshair,
} from '../../../../helpers/renderFuncs';
import { Arc, Circle, Pt, Rectangle, Side } from '../../../../models/types';
import { NumberStepperDirective } from '../../../../shared/number-stepper';
import { SideMode, SidePicker } from '../../../../shared/side-picker';
import { DASH, STROKE_WEIGHT } from '../../../../theme/palettes';
import { PanelPalette, ThemeService } from '../../../../theme/theme.service';
import { FholeContourParams, FholePlacementParams, FholeStemParams, RenderLayer, ViolinFamilyParams, ViolinFamilyToggleKey } from '../../violin-family-types';
import { isMirrored, leftSide, setMirrored, wrapBearing } from '../../violin-family-sides';
import { SidedPanelBase } from '../panel-component-base';
import { FholeContoursSolve, FholePlacementKey, FholePlacementSolve, PlateContourSolve } from '../../violin-family-solves';
import { FHOLE_SEED_RATIOS, FholeRatios } from '../../violin-family-seed';
import { renderBoutBounds } from '../main-bouts-panel/main-bouts-panel';
import { solveCorners, solvedRibArcs, RibArcs } from '../corners-panel/corners-panel';
import { definePurflingPath, solvedPlateContour } from '../plate-contour-panel/plate-contour-panel';
import { buildMiss, reportFailures, SolveFailure } from '../../../../helpers/validators';
import { fholeOffBody } from '../../../../docs/messages';
import { renderFlutingInnerEdge, solvedFluting } from '../fluting-panel/fluting-panel';
import { renderFholes, reportFholeFailures, solveFholeContours } from '../fhole-contours-panel/fhole-contours-panel';
import { IconDirective } from '../../../../icons/icon.directive';

// Where the two f-holes sit on the top plate: the eyes first, everything else hung off them. The
// stage is all typed values, so there is nothing to solve here beyond the box the eyes and rises
// carve out and whether the hole is still on the plate; the contours panel bends the outline between them. Panel and renders, then ratios.

// to the quarter millimetre, as the eyes are measured and the cuts' field steps
export function roundToQuarter(v: number): number {
  return Math.round(v * 4) / 4;
}

// to a hundredth, as the fields show them
function roundToHundredth(v: number): number {
  return Math.round(v * 100) / 100;
}

@Component({
  selector: 'app-vf-f-hole-placement-panel',
  imports: [FormsModule, IconDirective, NumberStepperDirective, SidePicker],
  templateUrl: './fhole-placement-panel.html',
  styleUrls: ['../../../../sidebar.css', '../../violin-family.css'],
})
export class FHolePlacementPanel extends SidedPanelBase<'fHoles', never, FholeRatios> implements OnChanges {
  static readonly renderToggles: readonly ViolinFamilyToggleKey[] = ['showFholeBounds', 'showFholePlacementGuides', 'showBeardGuides', 'showFlutingEdge', 'showModuleGuides'];
  protected readonly pal = ThemeService.getPalette('orchid');
  protected readonly stage = 'fHoles';

  // eyes, rises and stem placed from the corners and the waist alone, once the plate has solved,
  // by the fractions in FHOLE_SEED_RATIOS: the lower eye in from the lower corner, the upper eye
  // where two guide circles meet, and the stem seated in the frame the eyes and rises carve out
  static seed(p: ViolinFamilyParams): void {
    if (p.fHoles || !p.corners || !p.plateContour) return;
    let waist = calcWaist(p);
    if (!waist || !solvedPlateContour(p)?.top) return;
    let r = FHOLE_SEED_RATIOS;
    let lowerCorner = p.corners.LCr;
    let lowerEyeR = roundToQuarter(p.body.width * r.LEyetoW);
    let lowerEye = new Circle(lowerCorner.x * r.LEyeXtoLCX, lowerCorner.y * r.LEyeYtoLCY, lowerEyeR);

    let eyeSpan = new Circle(lowerEye.x, lowerEye.y, dist(lowerEye, waist) * r.EyeSpantoWaist);
    let waistGuide = new Circle(waist.x, waist.y, waist.x * r.UEyeGuidetoWaist);
    let upperEyeCenter = circleCircleIntersections(eyeSpan, waistGuide)[0];
    if (!upperEyeCenter) return;
    let upperEye = new Circle(upperEyeCenter.x, upperEyeCenter.y, roundToQuarter(lowerEyeR * r.UEyetoLEye));

    let f: FholePlacementParams = {
      UEye: new Circle(roundToHundredth(upperEye.x), roundToHundredth(upperEye.y), upperEye.r),
      LEye: new Circle(roundToHundredth(lowerEye.x), roundToHundredth(lowerEye.y), lowerEyeR),
      URise: roundToHundredth(upperEye.r * r.URisetoUEye),
      LRise: roundToHundredth(lowerEye.r * r.LRisetoLEye),
      stem: { center: new Pt(0, 0), width: roundToHundredth(upperEye.r * r.StemWtoUEye), angle: r.stemAngle },
      notches: true,
    };
    let frame = calcFholeBounds(f);
    let seat = new Pt(frame.Pt1.x + frame.width! * r.StemXtoFrame, frame.Pt2.y + frame.height! * r.StemYtoFrame);
    let center = rotatePointAbout(seat, f.stem.center, calcStemLean(f.stem));
    f.stem.center = new Pt(roundToHundredth(center.x), roundToHundredth(center.y));
    p.fHoles = f;
  }

  // what the last draw read off the placement; the template's readouts read these
  boundsHtoW = '–';
  eyeDistance = 0;
  eyeAngle = 0;
  notchStop = 0;

  // while on, the eyes are shown but not typed, and the whole hole goes where the stem does and grows
  // as it widens. It is always moved from the hole as it stood when the following began, so a
  // half-typed angle or width and the rounding leave nothing behind
  followStem = false;
  private heldHole: Pick<ViolinFamilyParams, 'fHoles' | 'fHoleContours' | 'left'> | null = null;

  // an undo or a new file brings its own params
  ngOnChanges(changes: SimpleChanges): void {
    if (changes['params']) this.holdHole();
  }

  holdHole(): void {
    let { fHoles, fHoleContours, left } = this.params;
    this.heldHole = this.followStem ? structuredClone({ fHoles, fHoleContours, left }) : null;
  }

  override pickSide(mode: SideMode): void {
    super.pickSide(mode);
    this.holdHole();
  }

  editStem(): void {
    let held = this.heldHole;
    if (held) {
      let { stem, notches } = this.sideFields;
      let from = (this.sideMode === 'left' ? held.left! : held).fHoles!.stem;
      let scale = from.width > 0 ? stem.width / from.width : 1;
      if (scale > 0 && [stem, from].every(s => [s.center.x, s.center.y, s.angle].every(Number.isFinite))) {
        Object.assign(this.params, structuredClone(held));
        moveFhole(this.params, this.sideMode, { x: stem.center.x - from.center.x, y: stem.center.y - from.center.y, turn: stem.angle - from.angle, scale });
        Object.assign(this.sideFields, { stem, notches });
      }
    }
    this.recordEditAndRedraw();
  }

  // the lower eye against the width is a small fraction (1/50), where the usual search collapses to 0
  override formatRatio(key: keyof FholeRatios): string {
    let value = this.ratios[key];
    if (!Number.isFinite(value)) return '–';
    return key === 'LEyetoW' ? nearestSmallFraction(value!) : nearestFraction(value!);
  }

  // the contours as the last draw solved them on this placement, null until they are drafted, and one
  // solve for both sides while they are mirrored
  s: Record<Side, FholeContoursSolve> | null = null;

  placement: FholePlacementSolve | null = null;

  // moving an eye or the stem can also break the contours drafted on them
  reportSolveFailures(): void {
    let { right = [], left = [] } = this.placement ?? {};
    reportFailures([...solvedPlateContour(this.params)?.failures ?? [], ...right], 'F-hole placement');
    if (left !== right) reportFailures(left, 'F-hole placement, Left');
    if (this.s) reportFholeFailures(this.s);
  }

  protected buildCanvasLayers(): RenderLayer[] {
    let p = this.params;
    let left = leftSide(p);
    let right = solveFholeContours(p);
    this.s = right && { right, left: left === p ? right : solveFholeContours(left)! };
    this.placement = solveFholePlacement(p);
    let shown = this.sideParams;
    let f = shown.fHoles!;
    let bounds = calcFholeBounds(f);
    this.boundsHtoW = bounds.width ? nearestFraction(bounds.height! / bounds.width) : '–';
    this.eyeDistance = Math.round(dist(f.UEye, f.LEye) * 100) / 100;
    this.eyeAngle = Math.round(angleFromCenter(this.sideFields.LEye, this.sideFields.UEye) / TURN.degree * 10) / 10;
    // the top edge down to the inner notch, the stop as the trade reads it off a finished top
    this.notchStop = Math.round((p.body.height - calcStemEdgePoints(f.stem).inner.y) * 100) / 100;
    this.ratios = calcFholePlacementRatios(shown);
    let rib = solvedRibArcs(p);
    let pc = solvedPlateContour(p);
    let layers: RenderLayer[] = [renderFholePlate(p, pc, this.pal, rib, false)];
    if (this.flags.showFlutingEdge) layers.push(renderFlutingEdgeGuide(p));
    if (this.flags.showModuleGuides) layers.push(renderBoutBounds(p, ThemeService.getPalette('classicCremona')));
    if (this.flags.showFholePlacementGuides && rib) layers.push(renderFholeEyePlacementGuides(shown, rib, this.sideMode === 'left' ? 'left' : 'right', this.pal));
    if (this.flags.showBeardGuides) layers.push(renderBeardBoxes(p, ThemeService.getPalette('classicCremona')));
    for (let [side, q] of [['right', p], ['left', left]] as const) {
      if (this.flags.showFholeBounds) layers.push(renderFholeBounds(q.fHoles!, side, this.pal));
      // the outer notch is struck from the lower wing's tip, so it waits on the contours
      layers.push(renderFholePlacement(q.fHoles!, this.s?.[side].LTip ?? null, side, this.pal, this.isEditing(side)));
      if (this.placement) layers.push(renderSideSolveFailures(this.placement[side], side, this.pal.alert));
      if (this.s) layers.push(renderSideSolveFailures(this.s[side].failures, side, this.pal.alert));
    }
    return layers;
  }
}

// each hole's eyes and stem against the edge of the top, null until both are there to compare. An eye
// has to clear the edge whole, the stem by both its edges at the centre; a field still blank is
// left for the contours to report
export function solveFholePlacement(p: ViolinFamilyParams): FholePlacementSolve | null {
  let top = p.fHoles && solvedPlateContour(p)?.top;
  if (!top) return null;
  let edge = samplePathToPolyline(top);
  let right = findPartsOffTop(p.fHoles!, edge);
  let left = leftSide(p);
  return { right, left: left === p ? right : findPartsOffTop(left.fHoles!, edge) };
}

function findPartsOffTop(f: FholePlacementParams, edge: Pt[]): SolveFailure<FholePlacementKey>[] {
  let isOff = (pt: Pt, clear: number) => [pt.x, pt.y, clear].every(Number.isFinite)
    && (!isInsideCrossings(pt.x, polylineCrossingsAtY(edge, pt.y)) || distPointToPolyline(pt, edge) < clear);
  let { inner, outer } = calcStemEdgePoints(f.stem);
  let off: { key: FholePlacementKey; name: string; at: Pt }[] = [];
  if (isOff(f.UEye, f.UEye.r)) off.push({ key: 'UEye', name: 'upper eye', at: f.UEye });
  if (isOff(inner, 0) || isOff(outer, 0)) off.push({ key: 'stem', name: 'stem', at: f.stem.center });
  if (isOff(f.LEye, f.LEye.r)) off.push({ key: 'LEye', name: 'lower eye', at: f.LEye });
  return off.length ? [buildMiss(fholeOffBody(off.map(o => o.name)), off.map(o => o.key), off.map(o => o.at))] : [];
}

// how far a hole is moved: millimetres across and up the page, and degrees counterclockwise about
// the stem's centre. `scale` sizes it about the same point, 1 where it is left out
export interface FholeMove {
  x: number;
  y: number;
  turn: number;
  scale?: number;
}

// moves a whole hole, its proportions untouched: the eyes and stem go, the contours' bearings turn
// with them, and every length takes the scale. `mirror` moves the right as `by` reads and the left as
// its reflection. A side moved by itself is split from the other first, and the side left behind
// stays as it was drawn
export function moveFhole(p: ViolinFamilyParams, side: SideMode, by: FholeMove): void {
  if (!p.fHoles) return;
  if (side !== 'mirror' && isMirrored(p)) {
    // a mirrored left can still hold values from an earlier split; it starts from what is drawn
    delete p.left;
    setMirrored(p, false);
  }
  if (side !== 'left') moveHoleParams(p.fHoles, p.fHoleContours, by);
  if (side !== 'right' && !isMirrored(p)) {
    let own = side === 'left' ? by : { ...by, x: -by.x, turn: -by.turn };
    moveHoleParams(p.left!.fHoles, p.left!.fHoleContours, own);
  }
}

// a cleared field stays cleared, so the solver still reports it
function moveHoleParams(f: FholePlacementParams | undefined, k: FholeContourParams | undefined, by: FholeMove): void {
  let scale = by.scale ?? 1;
  if (f) {
    let center = f.stem.center;
    for (let eye of [f.UEye, f.LEye]) {
      if (![eye.x, eye.y, center.x, center.y].every(Number.isFinite)) continue;
      let turned = rotatePointAbout(eye, center, by.turn * TURN.degree);
      eye.x = roundToHundredth(center.x + (turned.x - center.x) * scale + by.x);
      eye.y = roundToHundredth(center.y + (turned.y - center.y) * scale + by.y);
    }
    if (Number.isFinite(center.x)) center.x = roundToHundredth(center.x + by.x);
    if (Number.isFinite(center.y)) center.y = roundToHundredth(center.y + by.y);
    if (Number.isFinite(f.stem.angle)) f.stem.angle = wrapBearing(f.stem.angle + by.turn, 0);
  }
  if (scale !== 1) {
    if (f) {
      scaleLengths(f, ['URise', 'LRise'], scale);
      scaleLengths(f.stem, ['width'], scale);
      for (let eye of [f.UEye, f.LEye]) scaleLengths(eye, ['r'], scale);
    }
    if (k) {
      scaleLengths(k, ['U1R', 'U2R', 'U21R', 'U3R', 'L1R', 'L2R', 'L21R', 'L3R', 'stemArcR'], scale);
      for (let cut of [k.UCut, k.LCut]) scaleLengths(cut, ['length'], scale);
    }
  }
  if (k && by.turn) {
    if (Number.isFinite(k.U1End)) k.U1End = wrapBearing(k.U1End + by.turn, 0);
    if (Number.isFinite(k.L1End)) k.L1End = wrapBearing(k.L1End + by.turn, 0);
    for (let cut of [k.UCut, k.LCut]) {
      if (Number.isFinite(cut.angleOnEye)) cut.angleOnEye = wrapBearing(cut.angleOnEye + by.turn, 0);
      if (Number.isFinite(cut.slope)) cut.slope = wrapBearing(cut.slope + by.turn, -180);
    }
  }
}

function scaleLengths<K extends string>(part: Record<K, number>, keys: K[], scale: number): void {
  for (let key of keys) {
    if (Number.isFinite(part[key])) part[key] = roundToHundredth(part[key] * scale);
  }
}

// the stem's edges where the perpendicular through its centre meets them: the width is measured
// square across the stem, as calipers read it, and the notches are set from these points
export const calcStemEdgePoints = (stem: FholeStemParams): { inner: Pt; outer: Pt } => {
  const angle = stem.angle * TURN.degree;
  const across = { x: Math.sin(angle) * stem.width / 2, y: -Math.cos(angle) * stem.width / 2 };
  return {
    inner: new Pt(stem.center.x - across.x, stem.center.y - across.y),
    outer: new Pt(stem.center.x + across.x, stem.center.y + across.y),
  };
};

// how far off upright the stem leans, in radians
export const calcStemLean = (stem: FholeStemParams): number => stem.angle * TURN.degree - TURN.quarter;

// the box each eye's radius and rise carve out, square to the stem: top-left from the upper eye,
// bottom-right from the lower one. Held as it stands with the hole turned upright about the stem's
// centre; ptFromUpright leans it back. Shared with the H to W readout so the ratio always matches
// what's drawn
export const calcFholeBounds = (f: FholePlacementParams): Rectangle => {
  const lean = calcStemLean(f.stem);
  const upper = rotatePointAbout(f.UEye, f.stem.center, -lean);
  const lower = rotatePointAbout(f.LEye, f.stem.center, -lean);
  return new Rectangle(
    new Pt(upper.x - f.UEye.r, upper.y + f.UEye.r + f.URise),
    new Pt(lower.x + f.LEye.r, lower.y - f.LEye.r - f.LRise),
  );
};

// a point of the upright hole where it is drawn: leaned with the stem, on its own side
const ptFromUpright = (stem: FholeStemParams, x: number, y: number, side: Side): Pt =>
  ptOnSide(rotatePointAbout(new Pt(x, y), stem.center, calcStemLean(stem)), side);

// the top plate as the holes are placed on it: its outline grey, the rib outline a guide inside it
// in the purfling's place, the channel's inner edge when asked for, and the holes cut to their
// contours as placed, where those have been drafted. With `purfling` the purfling lines instead
// of the rib outline, as the contours panel shows them
export const renderFholePlate = (p: ViolinFamilyParams, pc: PlateContourSolve | null, pal: PanelPalette, rib: RibArcs | null, purfling: boolean) => (g: any, ui: any): void => {
  if (pc?.top) renderPath(pc.top, pal.neutral, STROKE_WEIGHT.trace)(g, ui);
  if (purfling) {
    for (let d of [pc?.purfling, pc?.outerPurfling]) if (d) renderPath(d, pal.neutral, STROKE_WEIGHT.guide)(g, ui);
  }
  else if (rib) {
    let inner = definePurflingPath(p, rib, 0);
    if (inner) renderPath(inner, pal.neutral, STROKE_WEIGHT.guide)(g, ui);
  }
  renderFholes(p, pal)(g, ui);
};

// the channel's inner edge on the top plate, faint, for either f-hole panel's toggle; nothing
// until the fluting has been drafted
export const renderFlutingEdgeGuide = (p: ViolinFamilyParams) => (g: any, ui: any): void => {
  let f = p.fluting ? solvedFluting(p) : null;
  if (f) renderFlutingInnerEdge(f)(g, ui);
};

// the derived box and the stem edges across it: construction, not shape, so they sit behind
// showFholeBounds. Anything the user can edit is drawn by the contour pass
export const renderFholeBounds = (f: FholePlacementParams, side: Side, pal: PanelPalette) => (g: any, ui: any): void => {
  const stem = f.stem;
  const { Pt1: { x: left, y: top }, Pt2: { x: right, y: bottom } } = calcFholeBounds(f);

  for (const edge of [stem.center.x - stem.width / 2, stem.center.x + stem.width / 2]) {
    renderDashedLine(ptFromUpright(stem, edge, top, side), ptFromUpright(stem, edge, bottom, side), pal.ink(2), DASH.hidden, STROKE_WEIGHT.guide)(g, ui);
  }

  const corners = [[left, top], [right, top], [right, bottom], [left, bottom]].map(([x, y]) => ptFromUpright(stem, x, y, side));
  renderPath(pathFromPolyline(corners, true), pal.neutral, STROKE_WEIGHT.guide, 1, DASH.hidden)(g, ui);

  // a tick across the middle of each side, to read the box's halves against the hole
  const midX = (left + right) / 2, midY = (top + bottom) / 2;
  for (const y of [top, bottom]) {
    renderSegment(ptFromUpright(stem, midX, y - BOUNDS_TICK_HALF_LENGTH, side), ptFromUpright(stem, midX, y + BOUNDS_TICK_HALF_LENGTH, side), pal.neutral, STROKE_WEIGHT.guide)(g, ui);
  }
  for (const x of [left, right]) {
    renderSegment(ptFromUpright(stem, x - BOUNDS_TICK_HALF_LENGTH, midY, side), ptFromUpright(stem, x + BOUNDS_TICK_HALF_LENGTH, midY, side), pal.neutral, STROKE_WEIGHT.guide)(g, ui);
  }
};

const BOUNDS_TICK_HALF_LENGTH = 1.5;

// what the panel always draws of a side's hole: each eye's rise, square to the stem at its bound
// with a drop to it from the eye, the stem's edges about its centre, the eyes, and the notches while they're on. Grey
// on the side the panel isn't editing
const renderFholePlacement = (f: FholePlacementParams, lowerTip: Pt | null, side: Side, pal: PanelPalette, editing: boolean) => (g: any, ui: any): void => {
  const stem = f.stem, c = stem.center;
  const { Pt1: { x: left, y: top }, Pt2: { x: right, y: bottom } } = calcFholeBounds(f);
  const upperInk = editing ? pal.ink(1) : pal.neutral;
  const lowerInk = editing ? pal.ink(0) : pal.neutral;
  const stemInk = editing ? pal.ink(2) : pal.neutral;
  const centerInk = editing ? pal.ink(2).faint(5) : pal.neutral;

  renderSegment(ptFromUpright(stem, left, top, side), ptFromUpright(stem, left + 2 * f.UEye.r, top, side), upperInk, STROKE_WEIGHT.guide)(g, ui);
  const upperDropFrom = ptFromUpright(stem, left + f.UEye.r, top - f.URise, side);
  renderDashedLine(upperDropFrom, ptFromUpright(stem, left + f.UEye.r, top, side), upperInk, DASH.fine, STROKE_WEIGHT.guide, 0.9)(g, ui);

  renderSegment(ptFromUpright(stem, right - 2 * f.LEye.r, bottom, side), ptFromUpright(stem, right, bottom, side), lowerInk, STROKE_WEIGHT.guide)(g, ui);
  const lowerDropFrom = ptFromUpright(stem, right - f.LEye.r, bottom + f.LRise, side);
  renderDashedLine(lowerDropFrom, ptFromUpright(stem, right - f.LEye.r, bottom, side), lowerInk, DASH.fine, STROKE_WEIGHT.guide, 0.9)(g, ui);

  // a twelfth of the height the hole occupies, either way off the centre
  const reach = Math.abs(top - bottom) / 12;
  for (const edge of [c.x - stem.width / 2, c.x + stem.width / 2]) {
    renderSegment(ptFromUpright(stem, edge, c.y - reach, side), ptFromUpright(stem, edge, c.y + reach, side), stemInk, STROKE_WEIGHT.section)(g, ui);
  }
  renderSmallCrosshair(ptOnSide(c, side), centerInk)(g, ui);

  renderCircle(circleOnSide(f.UEye, side), upperInk)(g, ui);
  renderCircle(circleOnSide(f.LEye, side), lowerInk)(g, ui);

  if (f.notches) renderFholeNotches(f, lowerTip, side, stemInk)(g, ui);
};

// values determine the size of the notch
const NOTCH_TO_STEM = { depth: 0.14, mouth: 0.4 };

export interface FholeNotch {
  // mouth on the stem's edge, top then bottom, with the apex between them out in the wood
  top: Pt;
  apex: Pt;
  bottom: Pt;
}

function calcNotchAtMark(mark: Pt, side: -1 | 1, along: { x: number; y: number }, across: { x: number; y: number }, mouth: number, depth: number): FholeNotch {
  return {
    top: new Pt(mark.x + mouth / 2 * along.x, mark.y + mouth / 2 * along.y),
    apex: new Pt(mark.x + side * depth * across.x, mark.y + side * depth * across.y),
    bottom: new Pt(mark.x - mouth / 2 * along.x, mark.y - mouth / 2 * along.y),
  };
}

// the treble hole's two notches, the inner edge's apex toward the centreline and the outer's away.
// The inner is cut square across the stem from its centre, so the pair turns with the hole.
// The outer waits on the lower wing's tip: null without one, or when the arc from it can't reach
// the outer edge
export const calcFholeNotches = (f: FholePlacementParams, lowerTip: Pt | null): { inner: FholeNotch; outer: FholeNotch | null } => {
  const stem = f.stem;
  const angle = stem.angle * TURN.degree;
  const along = { x: Math.cos(angle), y: Math.sin(angle) };
  const across = { x: Math.sin(angle), y: -Math.cos(angle) };
  const depth = stem.width * NOTCH_TO_STEM.depth;
  const mouth = stem.width * NOTCH_TO_STEM.mouth;
  const edges = calcStemEdgePoints(stem);
  let outerMark: Pt | null = null;
  if (lowerTip) {
    const reach = new Circle(lowerTip.x, lowerTip.y, dist(lowerTip, edges.inner));
    // the arc crosses the outer edge twice; the notch is the upper crossing
    outerMark = lineCircleIntersection(lineFromPointAndAngle(edges.outer, angle), reach).sort((a, b) => b.y - a.y)[0] ?? null;
  }
  return { inner: calcNotchAtMark(edges.inner, -1, along, across, mouth, depth), outer: outerMark && calcNotchAtMark(outerMark, 1, along, across, mouth, depth) };
};

export const renderFholeNotches = (f: FholePlacementParams, lowerTip: Pt | null, side: Side, ink: string) => (g: any, ui: any): void => {
  const { inner, outer } = calcFholeNotches(f, lowerTip);
  for (const n of [inner, outer]) {
    if (!n) continue;
    renderPath(pathFromPolyline([n.top, n.apex, n.bottom].map(pt => ptOnSide(pt, side))), ink, STROKE_WEIGHT.section)(g, ui);
  }
};

// the construction the seed placed the eyes by, laid over the plate: the lower corner's line and
// the lower eye's drop, the eye's reach to the rib outline, and the two guide circles that cross
// at the upper eye
export const renderFholeEyePlacementGuides = (p: ViolinFamilyParams, rib: RibArcs, side: Side, pal: PanelPalette) => (g: any, ui: any): void => {
  let f = p.fHoles!;
  let k = p.corners!;
  // lower corner line
  renderDashedLine(new Pt(k.LCr.x, k.LCr.y), new Pt(-k.LCr.x, k.LCr.y), pal.neutral, DASH.guide, STROKE_WEIGHT.guide)(g, ui);
  // the drop line
  renderDashedLine(new Pt(k.LCr.x, f.LEye.y), new Pt(-k.LCr.x, f.LEye.y), pal.neutral, DASH.guide, STROKE_WEIGHT.guide)(g, ui);

  // now I need to intersect the drop line with the inner path
  let arcs = Object.values(rib).filter((arc): arc is Arc => !!arc);
  for (const arc of arcs) {
    let intersets = arcHorizontalIntersections(arc, f.LEye.y);
    if (intersets.length > 0) {
      renderSmallCrosshair(ptOnSide(intersets[0], side), pal.ink(2))(g, ui);
      break;
    }
  }
  // the red guide circle: the shortest distance from the eye to the inner edge, not a tangent
  // construction — the nearest point across every inner arc, sized to just touch the eye
  let nearestEdgePt: Pt | undefined;
  let nearestEdgeDist = Infinity;
  for (const arc of arcs) {
    const angleToEye = angleFromCenter(arc, f.LEye);
    const ends = [pointOnCircle(arc, arc.start), pointOnCircle(arc, arc.end)];
    const candidate = angleOnDrawnArc(arc, angleToEye)
      ? pointOnCircle(arc, angleToEye)
      : (dist(ends[0], f.LEye) <= dist(ends[1], f.LEye) ? ends[0] : ends[1]);
    const candidateDist = dist(candidate, f.LEye);
    if (candidateDist < nearestEdgeDist) {
      nearestEdgeDist = candidateDist;
      nearestEdgePt = candidate;
    }
  }
  if (nearestEdgePt) {
    let radForGuide = nearestEdgeDist - f.LEye.r;
    let guideCircle = new Circle(nearestEdgePt.x, nearestEdgePt.y, radForGuide);
    renderCircle(circleOnSide(guideCircle, side), pal.ink(2))(g, ui);
    renderSmallCrosshair(ptOnSide(nearestEdgePt, side), pal.ink(2))(g, ui);
  }

  // now find the midpoint between the corners
  let waistMidPt = calcWaist(p);
  if (waistMidPt) {
    let distToUpperEyeFromTangent = dist(f.UEye, waistMidPt);
    let upperEyeGuide = new Arc(waistMidPt.x, waistMidPt.y, distToUpperEyeFromTangent, 150 * TURN.degree, 210 * TURN.degree);
    // draw a fancy arc that spans 135 - 225 degrees
    renderArcFromArcFancy(arcOnSide(upperEyeGuide, side), pal.neutral.faint(3))(g, ui);
  }

  let distBetweenEyes = dist(f.UEye, f.LEye);
  let upperEyeGuideTwo = new Arc(f.LEye.x, f.LEye.y, distBetweenEyes, TURN.half, TURN.quarter);
  renderArcFromArcFancy(arcOnSide(upperEyeGuideTwo, side), pal.neutral.faint(3))(g, ui);
};

export const renderBeardBoxes = (p: ViolinFamilyParams, pal: PanelPalette) => (g: any, ui: any): void => {
  let h = p.body.height;
  let f = p.fHoles!;
  renderRect(new Rectangle(new Pt(-h / 6, h / 3), new Pt(h / 6, 2 * h / 3)), pal.ink(2), 'none', STROKE_WEIGHT.guide)(g, ui);
  renderRect(new Rectangle(new Pt(-h / 18, 4 * h / 9), new Pt(h / 18, 5 * h / 9)), pal.ink(4), 'none', STROKE_WEIGHT.guide, DASH.hidden)(g, ui);
  // its foot falls within 1.5 mm of the lower eye centres on the served violins
  renderRect(new Rectangle(new Pt(-h / 9, 7 * h / 18), new Pt(h / 9, 11 * h / 18)), pal.ink(3), 'none', STROKE_WEIGHT.guide, DASH.hidden)(g, ui);

  let waist = calcWaist(p);
  renderDashedLine(new Pt(-waist.x, waist.y), new Pt(waist.x, waist.y), pal.neutral, DASH.guide, STROKE_WEIGHT.guide)(g, ui);
  let long = new Arc(f.LEye.x, f.LEye.y, waist.y - f.LEye.y, TURN.quarter, angleFromCenter(f.LEye, f.UEye) + 10 * TURN.degree);
  let edge = new Pt(waist.x + p.body.overhang + p.body.rib, waist.y);
  let half = new Arc(edge.x, edge.y, long.r / 2, TURN.half, angleFromCenter(edge, f.UEye) + 10 * TURN.degree);
  
  // renderMirroredArcFancy(long, pal.ink(0))(g, ui);
  // this one misses a lot, hard to know where the waist really is
  // for (let arc of [half, flipArcAboutY(half)]) renderArcFromArcFancy(arc, pal.ink(1))(g, ui);
};

// where the waist meets the centre bout's own arc: the point the upper eye's guides are struck from
export function calcWaist(p: ViolinFamilyParams): Pt | null {
  let C0 = solveCorners(p)?.C0;
  return C0 ? new Pt(C0.x - C0.r, C0.y) : null;
}

// the placement read back as the fractions it was seeded by; the guide ratios only once the
// corners and the waist are there to measure against
export function calcFholePlacementRatios(p: ViolinFamilyParams): Partial<FholeRatios> {
  let f = p.fHoles;
  if (!f) return {};
  let frame = calcFholeBounds(f);
  let r: Partial<FholeRatios> = {
    LEyetoW: f.LEye.r / p.body.width,
    UEyetoLEye: f.UEye.r / f.LEye.r,
    URisetoUEye: f.URise / f.UEye.r,
    LRisetoLEye: f.LRise / f.LEye.r,
    StemXtoFrame: (f.stem.center.x - frame.Pt1.x) / frame.width!,
    StemYtoFrame: (f.stem.center.y - frame.Pt2.y) / frame.height!,
    StemWtoUEye: f.stem.width / f.UEye.r,
  };
  let LCr = p.corners?.LCr;
  if (LCr) {
    r.LEyeXtoLCX = f.LEye.x / LCr.x;
    r.LEyeYtoLCY = f.LEye.y / LCr.y;
  }
  let waist = calcWaist(p);
  if (waist) {
    r.UEyeGuidetoWaist = dist(f.UEye, waist) / waist.x;
    r.EyeSpantoWaist = dist(f.UEye, f.LEye) / dist(f.LEye, waist);
  }
  return r;
}
