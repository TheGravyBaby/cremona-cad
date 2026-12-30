import { Component, OnChanges, SimpleChanges } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { circleCircleIntersections } from '../../../../helpers/math/draftMath';
import {
  angleFromCenter, angleOnDrawnArc, arcHorizontalIntersections, arcOnSide, circleOnSide, dist, flipPointAboutY,
  lineCircleIntersection, lineFromPointAndAngle, pointOnCircle, ptOnSide, rotatePointAbout, roundToHundredth, roundToQuarter, TURN,
} from '../../../../helpers/math/simpleGeometry';
import { pathFromPolyline, samplePathToPolyline } from '../../../../helpers/math/pathMath';
import { distPointToPolyline, isInsideCrossings, polylineCrossingsAtY } from '../../../../helpers/math/vibeMath';
import { nearestFraction, nearestSmallFraction } from '../../../../helpers/nearestFraction';
import {
  renderArcFromArcFancy, renderCircle, renderCrosshair, renderDashedLine, renderPath, renderRect, renderSegment, renderSheetMarks, renderSideSolveFailures,
  renderSmallCrosshair,
} from '../../../../helpers/renderFuncs';
import { formatMm, SheetMark } from '../../../../helpers/sheetDraft';
import { Arc, Circle, Pt, Rectangle, Side } from '../../../../models/types';
import { NumberStepperDirective } from '../../../../shared/number-stepper';
import { SideMode, SidePicker } from '../../../../shared/side-picker';
import { DASH, STROKE_WEIGHT } from '../../../../theme/palettes';
import { PanelPalette, ThemeService } from '../../../../theme/theme.service';
import { FholeContourParams, FholePlacementParams, FholeStemParams, RenderLayer, ViolinFamilyParams, ViolinFamilyToggleKey } from '../../violin-family-types';
import { isMirrored, leftSide, setMirrored, wrapBearing } from '../../violin-family-sides';
import { SidedPanelBase } from '../panel-component-base';
import { FholeContoursSolve, FholePartOffTop, FholePlacementSolve, PlateContourSolve } from '../../violin-family-solves';
import { FHOLE_SEED_RATIOS, FholeRatios } from '../../violin-family-seed';
import { calcDefaultCornerTips, solveCorners, solvedRibArcs, RibArcs } from '../corners-panel/corners-panel';
import { definePurflingPath, solvedPlateContour } from '../plate-contour-panel/plate-contour-panel';
import { reportFailures } from '../../../../helpers/validators';
import { warn } from '../../../../shared/message-emitter';
import { fholeOffBody } from '../../../../docs/messages';
import { renderFlutingInnerEdge, solvedFluting } from '../fluting-panel/fluting-panel';
import { renderFholes, reportFholeFailures, solveFholeContours } from '../fhole-contours-panel/fhole-contours-panel';
import { IconDirective } from '../../../../icons/icon.directive';

// Where the f-holes sit on the top plate: the eyes, how far the hole rises past each, and the stem
// between them. The contours panel draws the curves that join them up.

@Component({
  selector: 'app-vf-f-hole-placement-panel',
  imports: [FormsModule, IconDirective, NumberStepperDirective, SidePicker],
  templateUrl: './fhole-placement-panel.html',
  styleUrls: ['../../../../sidebar.css', '../../violin-family.css'],
})
export class FHolePlacementPanel extends SidedPanelBase<'fHoles', never, FholeRatios> implements OnChanges {
  static readonly renderToggles: readonly ViolinFamilyToggleKey[] = ['showMeasurements', 'showBounds', 'showFholePlacementGuides', 'showBeardGuides', 'showFlutingEdge'];
  protected readonly pal = ThemeService.getPalette('orchid');
  protected readonly stage = 'fHoles';

  // the lower eye sits in from the lower corner, the upper eye where two guide circles cross, and the
  // stem in the box the two of them make
  static seed(p: ViolinFamilyParams): void {
    if (p.fHoles || !p.corners || !p.plateContour) return;
    let waist = calcWaist(p);
    if (!waist || !solvedPlateContour(p)?.top) return;
    let r = FHOLE_SEED_RATIOS;
    let lowerCorner = calcEyeCorner(p);
    if (!lowerCorner) return;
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

  // the panel's readouts
  boundsHtoW = '–';
  eyeDistance = 0;
  eyeAngle = 0;
  notchStop = 0;

  // while on, the whole hole moves, turns and grows with its stem. It always starts from the hole as it
  // stood when this was turned on, so a half-typed number leaves nothing behind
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

  // LEyetoW is about 1/50, which nearestFraction would round to 0
  override formatRatio(key: keyof FholeRatios): string {
    let value = this.ratios[key];
    if (!Number.isFinite(value)) return '–';
    return key === 'LEyetoW' ? nearestSmallFraction(value!) : nearestFraction(value!);
  }

  // the contours as the last draw solved them, null until they are drafted
  s: Record<Side, FholeContoursSolve> | null = null;

  placement: FholePlacementSolve | null = null;

  // moving an eye or the stem can also break the contours drafted on them
  reportSolveFailures(): void {
    reportFailures(solvedPlateContour(this.params)?.failures ?? [], 'Plate Contour');
    if (this.s) reportFholeFailures(this.s);

    // a hole hanging off the top still draws, so it is only a warning
    if (!this.placement) return;
    let { right, left } = this.placement;
    if (right.length) warn(fholeOffBody(right.map(part => part.name)), 'F-hole Placement');
    if (left !== right && left.length) warn(fholeOffBody(left.map(part => part.name)), 'F-hole Placement, Left');
  }

  protected buildCanvasLayers(): RenderLayer[] {
    let p = this.params;
    let left = leftSide(p);
    let right = solveFholeContours(p);
    this.s = right && { right, left: left === p ? right : solveFholeContours(left)! };
    this.shownFailures = this.s?.[this.sideMode === 'left' ? 'left' : 'right'].failures ?? [];
    this.placement = solveFholePlacement(p);
    let shown = this.sideParams;
    let f = shown.fHoles!;
    let bounds = calcFholeBounds(f);
    this.boundsHtoW = bounds.width ? nearestFraction(bounds.height! / bounds.width) : '–';
    this.eyeDistance = Math.round(dist(f.UEye, f.LEye) * 100) / 100;
    this.eyeAngle = Math.round(angleFromCenter(this.sideFields.LEye, this.sideFields.UEye) / TURN.degree * 10) / 10;
    // the stop, read as the trade does from the top edge down to the inner notch
    this.notchStop = Math.round((p.body.height - calcStemEdgePoints(f.stem).inner.y) * 100) / 100;
    this.ratios = calcFholePlacementRatios(shown);
    let rib = solvedRibArcs(p);
    let pc = solvedPlateContour(p);
    let layers: RenderLayer[] = [renderFholePlate(p, pc, this.pal, rib, false)];
    if (this.flags.showFlutingEdge) layers.push(renderFlutingEdgeGuide(p));
    if (this.flags.showFholePlacementGuides && rib) layers.push(renderFholeEyePlacementGuides(shown, rib, this.sideMode === 'left' ? 'left' : 'right', this.pal));
    if (this.flags.showBeardGuides) layers.push(renderBeardBoxes(p, ThemeService.getPalette('classicCremona')));
    for (let [side, q] of [['right', p], ['left', left]] as const) {
      if (this.flags.showBounds) layers.push(renderFholeBounds(q.fHoles!, side, this.pal));
      // the outer notch is struck from the lower wing's tip, so it waits on the contours
      layers.push(renderFholePlacement(q.fHoles!, this.s?.[side].LTip ?? null, side, this.pal, this.isEditing(side)));
      for (let part of this.placement?.[side] ?? []) layers.push(renderCrosshair(ptOnSide(part.at, side), this.pal.alert, 4));
      if (this.s) layers.push(renderSideSolveFailures(this.s[side].failures, side, this.pal.alert));
    }
    if (this.flags.showMeasurements) layers.push(renderSheetMarks(buildFholePlacementMeasures(f, p.body.height, this.sideMode === 'left' ? 'left' : 'right'), this.pal.neutral, this.bodyScale));
    return layers;
  }
}

// which parts of each hole have gone over the edge of the top. Null until there is a top to compare
export function solveFholePlacement(p: ViolinFamilyParams): FholePlacementSolve | null {
  let top = p.fHoles && solvedPlateContour(p)?.top;
  if (!top) return null;
  let edge = samplePathToPolyline(top);
  let right = findPartsOffTop(p.fHoles!, edge);
  let left = leftSide(p);
  return { right, left: left === p ? right : findPartsOffTop(left.fHoles!, edge) };
}

// an eye has to clear the edge whole. A cleared box is left for the contours to report
function findPartsOffTop(f: FholePlacementParams, edge: Pt[]): FholePartOffTop[] {
  let isOff = (pt: Pt, clear: number) => [pt.x, pt.y, clear].every(Number.isFinite)
    && (!isInsideCrossings(pt.x, polylineCrossingsAtY(edge, pt.y)) || distPointToPolyline(pt, edge) < clear);
  let { inner, outer } = calcStemEdgePoints(f.stem);
  let off: FholePartOffTop[] = [];
  if (isOff(f.UEye, f.UEye.r)) off.push({ key: 'UEye', name: 'upper eye', at: f.UEye });
  if (isOff(inner, 0) || isOff(outer, 0)) off.push({ key: 'stem', name: 'stem', at: f.stem.center });
  if (isOff(f.LEye, f.LEye.r)) off.push({ key: 'LEye', name: 'lower eye', at: f.LEye });
  return off;
}

// millimetres across and up the page, degrees counterclockwise about the stem's centre, and a size
// about the same point
export interface FholeMove {
  x: number;
  y: number;
  turn: number;
  scale?: number;
}

// moves a whole hole and keeps its proportions. `mirror` moves the left as the right's reflection, and
// moving one side alone splits the two first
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

// the middle of each of the stem's edges, straight across from its centre. The width is measured square
// across the stem, as calipers read it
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

// the box around the hole, from the top of the upper eye's rise to the bottom of the lower's. It is held
// as it stands with the stem turned upright; ptFromUpright leans it back
export const calcFholeBounds = (f: FholePlacementParams): Rectangle => {
  const lean = calcStemLean(f.stem);
  const upper = rotatePointAbout(f.UEye, f.stem.center, -lean);
  const lower = rotatePointAbout(f.LEye, f.stem.center, -lean);
  return new Rectangle(
    new Pt(upper.x - f.UEye.r, upper.y + f.UEye.r + f.URise),
    new Pt(lower.x + f.LEye.r, lower.y - f.LEye.r - f.LRise),
  );
};

const ptFromUpright = (stem: FholeStemParams, x: number, y: number, side: Side): Pt =>
  ptOnSide(rotatePointAbout(new Pt(x, y), stem.center, calcStemLean(stem)), side);

// the top plate in grey under the holes, with either its purfling or its ribs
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

export const renderFlutingEdgeGuide = (p: ViolinFamilyParams) => (g: any, ui: any): void => {
  let f = p.fluting ? solvedFluting(p) : null;
  if (f) renderFlutingInnerEdge(f)(g, ui);
};

// the box around the hole and the stem's edges run through it
export const renderFholeBounds = (f: FholePlacementParams, side: Side, pal: PanelPalette) => (g: any, ui: any): void => {
  const stem = f.stem;
  const { Pt1: { x: left, y: top }, Pt2: { x: right, y: bottom } } = calcFholeBounds(f);

  for (const edge of [stem.center.x - stem.width / 2, stem.center.x + stem.width / 2]) {
    renderDashedLine(ptFromUpright(stem, edge, top, side), ptFromUpright(stem, edge, bottom, side), pal.ink(2), DASH.hidden, STROKE_WEIGHT.guide)(g, ui);
  }

  const corners = [[left, top], [right, top], [right, bottom], [left, bottom]].map(([x, y]) => ptFromUpright(stem, x, y, side));
  renderPath(pathFromPolyline(corners, true), pal.neutral, STROKE_WEIGHT.guide, 1, DASH.hidden)(g, ui);

  // a tick at the middle of each side
  const midX = (left + right) / 2, midY = (top + bottom) / 2;
  for (const y of [top, bottom]) {
    renderSegment(ptFromUpright(stem, midX, y - BOUNDS_TICK_HALF_LENGTH, side), ptFromUpright(stem, midX, y + BOUNDS_TICK_HALF_LENGTH, side), pal.neutral, STROKE_WEIGHT.guide)(g, ui);
  }
  for (const x of [left, right]) {
    renderSegment(ptFromUpright(stem, x - BOUNDS_TICK_HALF_LENGTH, midY, side), ptFromUpright(stem, x + BOUNDS_TICK_HALF_LENGTH, midY, side), pal.neutral, STROKE_WEIGHT.guide)(g, ui);
  }
};

const BOUNDS_TICK_HALF_LENGTH = 1.5;

// where one side's hole stands: each eye out from the joint at its own height and across, clear of the
// hole's end, and the stop down the joint to the inner notch
export function buildFholePlacementMeasures(f: FholePlacementParams, bodyHeight: number, side: Side): SheetMark[] {
  let UEye = circleOnSide(f.UEye, side), LEye = circleOnSide(f.LEye, side);
  let notch = ptOnSide(calcStemEdgePoints(f.stem).inner, side);
  return [
    { kind: 'dimension', from: new Pt(0, UEye.y), to: new Pt(UEye.x, UEye.y), text: formatMm(f.UEye.x, 2) },
    { kind: 'dimension', from: new Pt(0, LEye.y), to: new Pt(LEye.x, LEye.y), text: formatMm(f.LEye.x, 2), textAt: 0.3 },
    { kind: 'dimension', from: new Pt(0, bodyHeight), to: notch, along: new Pt(0, 1), text: formatMm(bodyHeight - notch.y, 2) },
    { kind: 'dimension', from: new Pt(UEye.x - UEye.r, UEye.y), to: new Pt(UEye.x + UEye.r, UEye.y), through: new Pt(0, UEye.y + UEye.r + f.URise), offset: 3 },
    { kind: 'dimension', from: new Pt(LEye.x - LEye.r, LEye.y), to: new Pt(LEye.x + LEye.r, LEye.y), through: new Pt(0, LEye.y - LEye.r - f.LRise), offset: -3 },
  ];
}

// one side's eyes, rises, stem and notches, grey on the side that isn't being edited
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

// as fractions of the stem's width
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

// the inner notch is cut square across from the stem's centre. The outer is struck by an arc about the
// lower wing's tip through the inner one, so there is none until the wing is drawn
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

// the construction the seed placed the eyes by
export const renderFholeEyePlacementGuides = (p: ViolinFamilyParams, rib: RibArcs, side: Side, pal: PanelPalette) => (g: any, ui: any): void => {
  let f = p.fHoles!;
  let corner = calcEyeCorner(p);
  if (corner) {
    // lower corner line
    renderDashedLine(corner, flipPointAboutY(corner), pal.neutral, DASH.guide, STROKE_WEIGHT.guide)(g, ui);
    // the drop line
    renderDashedLine(new Pt(corner.x, f.LEye.y), new Pt(-corner.x, f.LEye.y), pal.neutral, DASH.guide, STROKE_WEIGHT.guide)(g, ui);
  }

  // now I need to intersect the drop line with the inner path
  let arcs = Object.values(rib).filter((arc): arc is Arc => !!arc);
  for (const arc of arcs) {
    let intersets = arcHorizontalIntersections(arc, f.LEye.y);
    if (intersets.length > 0) {
      renderSmallCrosshair(ptOnSide(intersets[0], side), pal.ink(2))(g, ui);
      break;
    }
  }
  // the guide circle spans the shortest gap from the eye to the inner edge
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
    renderArcFromArcFancy(arcOnSide(upperEyeGuide, side), pal.neutral.faint(3))(g, ui);
  }

  let distBetweenEyes = dist(f.UEye, f.LEye);
  let upperEyeGuideTwo = new Arc(f.LEye.x, f.LEye.y, distBetweenEyes, TURN.half, TURN.quarter);
  renderArcFromArcFancy(arcOnSide(upperEyeGuideTwo, side), pal.neutral.faint(3))(g, ui);
};

export const renderBeardBoxes = (p: ViolinFamilyParams, pal: PanelPalette) => (g: any, ui: any): void => {
  let h = p.body.height;
  renderRect(new Rectangle(new Pt(-h / 6, h / 3), new Pt(h / 6, 2 * h / 3)), pal.ink(2), 'none', STROKE_WEIGHT.guide)(g, ui);
  renderRect(new Rectangle(new Pt(-h / 18, 4 * h / 9), new Pt(h / 18, 5 * h / 9)), pal.ink(4), 'none', STROKE_WEIGHT.guide, DASH.hidden)(g, ui);
  // its foot falls within 1.5 mm of the lower eye centres on the served violins
  renderRect(new Rectangle(new Pt(-h / 9, 7 * h / 18), new Pt(h / 9, 11 * h / 18)), pal.ink(3), 'none', STROKE_WEIGHT.guide, DASH.hidden)(g, ui);

  let waist = calcWaist(p);
  if (waist) renderDashedLine(new Pt(-waist.x, waist.y), new Pt(waist.x, waist.y), pal.neutral, DASH.guide, STROKE_WEIGHT.guide)(g, ui);
};

// the narrowest point of the centre bout, where the upper eye's guides are struck from
export function calcWaist(p: ViolinFamilyParams): Pt | null {
  let C0 = solveCorners(p)?.C0;
  return C0 ? new Pt(C0.x - C0.r, C0.y) : null;
}

// the lower corner the lower eye is placed from. A cornerless body's touch point is lower and further
// in than a corner, so there it's where the corner would stand by default
function calcEyeCorner(p: ViolinFamilyParams): Pt | null {
  if (!p.corners) return null;
  return p.corners.cornerless ? calcDefaultCornerTips(p)?.LCr ?? null : p.corners.LCr;
}

// the placement read back as the fractions that seed it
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
  let LCr = calcEyeCorner(p);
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
