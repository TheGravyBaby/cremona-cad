import { Component } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  angleFromCenter, arcReach, dist, normalizeRadians, placeCircleOnPointAtAngle, pointOnCircle, TURN,
} from '../../../../helpers/math/simpleGeometry';
import {
  renderArcFromArc, renderArcFromArcFancy, renderArcHalo, renderCircle, renderDashLine, renderPolygon, renderSegment, renderSheetMarks, renderSolveFailures, renderPath,
} from '../../../../helpers/renderFuncs';
import { SheetMark } from '../../../../helpers/sheetDraft';
import { DraftError, readFailure, reportFailures } from '../../../../helpers/validators';
import { nearestFraction } from '../../../../helpers/nearestFraction';
import { Arc, Circle, Pt } from '../../../../models/types';
import { NumberStepperDirective } from '../../../../shared/number-stepper';
import { STROKE_WEIGHT } from '../../../../theme/palettes';
import { PanelPalette, ThemeService } from '../../../../theme/theme.service';
import {
  RenderLayer,
  ScrollParams,
  ViolinFamilyParams,
  ViolinFamilyToggleKey,
  ViolinFamilyViewFlags,
  VoluteStyle,
} from '../../violin-family-types';
import { PanelComponentBase } from '../panel-component-base';
import { ScrollSolve } from '../../violin-family-solves';
import { calcSideScrollBounds, defineSideScrollPath, solveScroll } from '../pegbox-panel/pegbox-panel';
import { calcDuckTailRoundTop } from '../scroll-widths-panel/scroll-widths-panel';
import { calcNeckTaper } from '../neck-panel/neck-panel';
import { fourPointRadii, needsAboveZero, needsValue, outOfRange } from '../../../../docs/messages';
import { IconDirective } from '../../../../icons/icon.directive';
import { SCROLL_SEED } from '../../violin-family-seed';

// The scroll's side as far as the head reaches, in the order it is solved:
//   V0…         the spiral, from the eye out to its front, two turns on
//   B0, B1, B2  the back's arcs over the head, on from the spiral's front
// The pegbox panel's solve runs on from here.

export type VoluteHighlightKey = number | 'B0' | 'B1' | 'B2';

export const VOLUTE_STYLE_LABELS: Record<VoluteStyle, string> = {
  fourPoint: 'Four Point (custom)',
  archimedean: 'Archimedes (c. 225 BC)',
  serlio: 'Serlio (1537)',
  salviati: 'Salviati (1552)',
  goldmann: 'Goldmann (1696)',
  kelly: 'Kelly (2011)',
};

// quarter-turn arcs from the eye out to the front: two full turns
export const TO_FRONT = 8;

@Component({
  selector: 'app-vf-volute-panel',
  imports: [FormsModule, IconDirective, NumberStepperDirective],
  templateUrl: './volute-panel.html',
  styleUrls: ['../../../../sidebar.css', '../../violin-family.css'],
})
export class VolutePanel extends PanelComponentBase<VoluteHighlightKey> {
  static readonly renderToggles: readonly ViolinFamilyToggleKey[] = ['showMeasurements', 'showModuleArcs', 'showBounds'];
  protected readonly pal = ThemeService.getPalette('stones');
  protected readonly styles = Object.entries(VOLUTE_STYLE_LABELS).map(([id, label]) => ({ id, label }));
  protected readonly nearestFraction = nearestFraction;
  
  // after Stradivari's Betts on a 350 mm body, scaled by body length. The whole scroll is seeded
  // here, its widths too, so the later scroll panels only reveal. F1 shares B4's centre, as on the
  // Betts, so its radius and the flat are read off the solved back; the eye is placed flush with
  // the neck, and the hips on the duck tail's round. The four point's radii are Kelly's, which land
  // its centres on his
  static seed(p: ViolinFamilyParams): void {
    if (p.scroll || !p.neck) return;
    let k = p.body.height / SCROLL_SEED.height;
    let eyeRadius = Math.round(SCROLL_SEED.eyeRadius * k * 4) / 4;
    let w = SCROLL_SEED.widths;
    let scroll: ScrollParams = {
      style: 'salviati',
      eye: { x: 0, y: Math.round(SCROLL_SEED.eyeHeight * k), r: eyeRadius },
      fitToNeck: true,
      pitch: Math.round(SCROLL_SEED.pitchToEyeRadius * eyeRadius * 10) / 10,
      seedLength: eyeRadius,
      arcRadii: solveKellySpiral(eyeRadius, eyeRadius).reverse().map(a => Math.round(a.r * 100) / 100),
      B0R: Math.round(SCROLL_SEED.B0R * k), B0Sweep: SCROLL_SEED.B0Sweep,
      B1R: Math.round(SCROLL_SEED.B1R * k), B1Sweep: SCROLL_SEED.B1Sweep,
      B2R: Math.round(SCROLL_SEED.B2R * k), B2Sweep: SCROLL_SEED.B2Sweep,
      B3Length: Math.round(SCROLL_SEED.B3Length * k),
      B4R: Math.round(SCROLL_SEED.B4R * k),
      hang: 0,
      B5Angle: 0,
      B6R: Math.round(SCROLL_SEED.B6R * k),
      F0Length: 0,
      F1R: Math.round(SCROLL_SEED.F1R * k), F1Sweep: SCROLL_SEED.F1Sweep,
      F2Length: Math.round(SCROLL_SEED.F2Length * k),
      F3R: Math.round(SCROLL_SEED.F3R * k),
      widths: {
        hip: Math.round(w.hip * k),
        throat: Math.round(w.throat * k),
        duckTail: Math.round(w.duckTail * k),
        foot: Math.round(w.foot * k),
        poll: Math.round(w.poll * k),
        crown: Math.round(w.crown * k),
        turn1Bottom: Math.round(w.turn1Bottom * k),
        turn2Top: Math.round(w.turn2Top * k),
        turn2Bottom: Math.round(w.turn2Bottom * k),
        eye: Math.round(w.eye * k),
      },
      hipHeight: 0,
      duckTailStraight: 0,
      wall: Math.round(SCROLL_SEED.wall * k),
    };
    p.scroll = scroll;
    let s = solveScroll(p)!;
    scroll.eye.x = s.eye!.x;
    scroll.F1R = Math.round(-s.B4!.x);
    scroll.F0Length = Math.round(s.B4!.y - p.neck.nutHeight);
    scroll.hipHeight = calcDuckTailRoundTop(p, s) - p.neck.nutHeight;
  }

  // what the last draw solved; the template's readouts and reportSolveFailures() read it
  s!: ScrollSolve;
  extent: { height: number; width: number } | null = null;

  // the four point's fields, V0 at the eye, four to a row, a turn of the spiral each
  get arcRows(): number[][] {
    let rows: number[][] = [];
    this.params.scroll!.arcRadii.forEach((_, i) => i % 4 === 0 ? rows.push([i]) : rows.at(-1)!.push(i));
    return rows;
  }

  arcInk(i: number): string {
    return i % 2 ? this.pal.ink(2).faint(1) : this.pal.ink(2).faint(-3);
  }

  // turning the fit off leaves the eye where the fit put it, so editing goes on from there
  fitChanged(): void {
    let v = this.params.scroll!;
    if (!v.fitToNeck && this.s.eye) v.eye.x = this.s.eye.x;
    this.recordEditAndRedraw();
  }

  reportSolveFailures(): void {
    reportFailures(this.shownFailures, 'Volute');
  }

  protected buildCanvasLayers(): RenderLayer[] {
    let p = this.params;
    let s = this.s = solveScroll(p)!;
    // the pegbox's own failures are for its panel to say
    this.shownFailures = solveVolute(p)!.failures;
    this.extent = s.B2 ? calcScrollExtent(s) : null;
    let key = this.highlightedPart?.key ?? null;
    let arc = key === null ? null : typeof key === 'number' ? s.spiral?.[s.spiral.length - 1 - key] ?? null : s[key];
    // the rest of the scroll for context, under the volute's own arcs, once it all solves
    let layers = [renderScrollNeck(p, s, this.pal)];
    if (this.flags.showBounds && s.B2) layers.push(renderScrollBounds(s, this.pal));
    if (!s.failures.length) layers.push(renderPath(defineSideScrollPath(p, s), this.pal.neutral, STROKE_WEIGHT.trace));
    layers.push(renderVolute(p, s, this.pal, this.flags, true, arc ? { arc, color: this.highlightedPart!.color } : null));
    if (this.flags.showMeasurements && !s.failures.length) layers.push(renderSheetMarks(buildScrollSideMeasures(p, s), this.pal.neutral, this.headScale));
    layers.push(renderSolveFailures(this.shownFailures, this.pal.alert));
    return layers;
  }
}

// the volute and the back from B0 to B2, which the Pegbox panel's solve runs on from. Returns and
// never writes to the params
export function solveVolute(p: ViolinFamilyParams): ScrollSolve | null {
  if (!p.scroll || !p.neck) return null;
  let s: ScrollSolve = { eye: null, spiral: null, B0: null, B1: null, B2: null, B4: null, B6: null, F1: null, F3: null, failures: [] };

  try { solveEyeAndSpiral(p, s); } catch (e) { s.failures.push(readFailure(e, 'Volute')); }
  if (!s.spiral) return s;
  try { solveHead(p, s); } catch (e) { s.failures.push(readFailure(e, 'Back')); }
  return s;
}

// the eye's x, while the fit is on, is solved to bring the spiral's front flush with the neck's
// front, held to a hundredth as the field shows it
function solveEyeAndSpiral(p: ViolinFamilyParams, s: ScrollSolve): void {
  let v = p.scroll!;
  if (!(v.eye.r > 0)) throw new DraftError(needsAboveZero('Volute', 'eye radius'), 'scroll.eye.r');
  let arcs = solveSpiral(v);
  let x = v.eye.x;
  if (v.fitToNeck) {
    let front = Math.max(...arcs.flatMap(a => arcReach(a, 0)).map(pt => pt.x));
    x = Math.round(-front * 100) / 100;
  }
  if (!Number.isFinite(x)) throw new DraftError(needsValue('Volute', 'eye position'), 'scroll.eye.x');
  if (!Number.isFinite(v.eye.y)) throw new DraftError(needsValue('Volute', 'eye position'), 'scroll.eye.y');
  s.eye = new Circle(x, v.eye.y, v.eye.r);
  s.spiral = arcs.map(a => new Arc(a.x + x, a.y + v.eye.y, a.r, a.start, a.end));
}

// B0 to B2 run on tangent from the spiral's front, each through its own sweep. Each goes on the
// solve before the next is tried, so a bad one leaves those before it standing
function solveHead(p: ViolinFamilyParams, s: ScrollSolve): void {
  let v = p.scroll!;
  let outer = s.spiral![0];
  let joint = pointOnCircle(outer, outer.end);

  let B0End = v.B0Sweep * TURN.degree;
  if (!(v.B0R > 0)) throw new DraftError(needsAboveZero('Back', 'B0 radius'), 'scroll.B0R');
  if (!(B0End > 0) || B0End > TURN.full) throw new DraftError(outOfRange('Back', 'B0 sweep', 0, 360, '°'), 'scroll.B0Sweep');
  let B0 = placeCircleOnPointAtAngle(v.B0R, joint, 0);
  s.B0 = new Arc(B0.x, B0.y, B0.r, 0, B0End);
  joint = pointOnCircle(s.B0, B0End);

  let B1Sweep = v.B1Sweep * TURN.degree;
  if (!(v.B1R > 0)) throw new DraftError(needsAboveZero('Back', 'B1 radius'), 'scroll.B1R');
  if (!(B1Sweep > 0) || B1Sweep > TURN.full) throw new DraftError(outOfRange('Back', 'B1 sweep', 0, 360, '°'), 'scroll.B1Sweep');
  let B1 = placeCircleOnPointAtAngle(v.B1R, joint, B0End);
  s.B1 = new Arc(B1.x, B1.y, B1.r, B0End, B0End + B1Sweep);
  joint = pointOnCircle(s.B1, s.B1.end);

  let B2Sweep = v.B2Sweep * TURN.degree;
  if (!(v.B2R > 0)) throw new DraftError(needsAboveZero('Back', 'B2 radius'), 'scroll.B2R');
  if (!(B2Sweep > 0) || B2Sweep > TURN.full) throw new DraftError(outOfRange('Back', 'B2 sweep', 0, 360, '°'), 'scroll.B2Sweep');
  let B2 = placeCircleOnPointAtAngle(v.B2R, joint, s.B1.end);
  s.B2 = new Arc(B2.x, B2.y, B2.r, s.B1.end, s.B1.end + B2Sweep);
}

// the style's spiral in the eye's frame, outermost arc first.
// Each winds counterclockwise from the eye's front and ends two turns out heading straight up
export function solveSpiral(v: Pick<ScrollParams, 'style' | 'eye' | 'pitch' | 'seedLength' | 'arcRadii'>): Arc[] {
  switch (v.style) {
    case 'fourPoint': return solveFourPointSpiral(v.eye.r, v.arcRadii);
    case 'archimedean': return solveArchimedeanSpiral(v.eye.r, v.pitch);
    // the older authors started at the top of the eye; their figures are turned a quarter here
    case 'serlio': return solveSerlioSpiral(v.eye.r);
    case 'salviati': return solveSalviatiSpiral(v.eye.r);
    case 'goldmann': return solveGoldmannSpiral(v.eye.r);
    case 'kelly': return solveKellySpiral(v.eye.r, v.seedLength);
  }
}

// Four point: a quarter turn per radius, each centre stepping back from the last joint by the
// growth so the arcs stay tangent. The radii are the user's, since old scrolls rarely open evenly
function solveFourPointSpiral(eyeRadius: number, arcRadii: number[]): Arc[] {
  let radii = arcRadii.slice(0, TO_FRONT);
  for (let i = 0; i < TO_FRONT; i++) {
    if (!(radii[i] > 0) || radii[i] < radii[i - 1]) throw new DraftError(fourPointRadii(), `scroll.arcRadii[${i}]`);
  }
  let arcs: Arc[] = [];
  // straight behind the eye's front, so the first arc runs on tangent to the eye
  let center = new Pt(eyeRadius - radii[0], 0);
  for (let i = 0; i < TO_FRONT; i++) {
    if (i > 0) {
      let grow = radii[i] - radii[i - 1];
      center = new Pt(center.x - grow * Math.cos(TURN.quarter * i), center.y - grow * Math.sin(TURN.quarter * i));
    }
    let from = normalizeRadians(TURN.quarter * i);
    arcs.push(new Arc(center.x, center.y, radii[i], from, from + TURN.quarter));
  }
  return arcs.reverse();
}

function calcArchimedeanRadius(eyeRadius: number, pitch: number, k: number): number {
  return eyeRadius + pitch * k / 8;
}

function calcArchimedeanHeading(eyeRadius: number, pitch: number, k: number): number {
  let growth = pitch / TURN.full;
  let r = calcArchimedeanRadius(eyeRadius, pitch, k);
  let t = k * TURN.eighth;
  return Math.atan2(growth * Math.sin(t) + r * Math.cos(t), growth * Math.cos(t) - r * Math.sin(t));
}

function calcArchimedeanMiss(eyeRadius: number, pitch: number, k: number, chord: number): number {
  return normalizeRadians(calcArchimedeanHeading(eyeRadius, pitch, k) - chord + TURN.half) - TURN.half;
}

// Archimedes (c. 225 BC): the radius grows by `pitch` each turn from the eye's edge. Set out as
// arcs through points an eighth of a turn apart, each tangent to the last
function solveArchimedeanSpiral(eyeRadius: number, pitch: number): Arc[] {
  if (!(pitch > 0)) throw new DraftError(needsAboveZero('Volute', 'pitch'), 'scroll.pitch');
  let eighths = 2 * TO_FRONT;
  let points = Array.from({ length: eighths + 1 }, (_, k) => pointOnCircle({ x: 0, y: 0, r: calcArchimedeanRadius(eyeRadius, pitch, k) }, k * TURN.eighth));
  let chord = Math.atan2(points[1].y - points[0].y, points[1].x - points[0].x);

  // aimed to miss the curve's heading equally at both ends, or the arcs alternate flat and round
  let tangent = pointOnCircle({ x: 0, y: 0, r: 1 }, chord + (calcArchimedeanMiss(eyeRadius, pitch, 0, chord) - calcArchimedeanMiss(eyeRadius, pitch, 1, chord)) / 2);
  let arcs: Arc[] = [];
  for (let k = 0; k < eighths; k++) {
    let a = points[k];
    let b = points[k + 1];
    let len = Math.hypot(tangent.x, tangent.y);
    let normal = new Pt(-tangent.y / len, tangent.x / len);
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let r = (dx * dx + dy * dy) / (2 * (dx * normal.x + dy * normal.y));
    let center = new Pt(a.x + r * normal.x, a.y + r * normal.y);
    let from = angleFromCenter(center, a);
    let to = from + normalizeRadians(angleFromCenter(center, b) - from);
    arcs.push(new Arc(center.x, center.y, r, from, to));
    tangent = new Pt(center.y - b.y, b.x - center.x);
  }

  // the last arc reaches the front a little off vertical; roll it to end heading straight up
  let outer = arcs.pop()!;
  arcs.push(new Arc(outer.x, outer.y, outer.r, outer.start, Math.round(outer.end / TURN.full) * TURN.full));
  return arcs.reverse();
}

// Serlio (1537): semicircles about centres a sixth of his eye's diameter apart, stepping out to
// either side in turn. Two turns end on his 13/6-diameter semicircle
function solveSerlioSpiral(eyeRadius: number): Arc[] {
  // a semicircle is two quarter arcs about the same centre
  let centers: Pt[] = [];
  for (let k of [-1, 1, -2, 2]) {
    let center = new Pt(k * eyeRadius / 3, 0);
    centers.push(center, center);
  }
  // growing by the step between centres keeps the arcs tangent
  let arcs: Arc[] = [];
  let r = 4 * eyeRadius / 3;
  for (let i = 0; i < centers.length; i++) {
    if (i > 0) r += dist(centers[i - 1], centers[i]);
    let from = normalizeRadians(TURN.quarter * i);
    arcs.push(new Arc(centers[i].x, centers[i].y, r, from, from + TURN.quarter));
  }
  return arcs.reverse();
}

// Salviati (1552): quarter arcs about the corners of three nested squares on the eye's diagonals;
// two turns use the inner two. Vignola, Palladio and Scamozzi reprint the same centres
function solveSalviatiSpiral(eyeRadius: number): Arc[] {
  let g = eyeRadius * Math.SQRT2 / 6;
  let n = TO_FRONT;
  let centers = Array.from({ length: n }, (_, i) => pointOnCircle({ x: 0, y: 0, r: (2 - Math.floor(i / 4)) * g }, TURN.eighth - i * TURN.quarter));

  // the innermost arc leaves the front of the eye, so it runs a little over a quarter
  let radii = new Array<number>(n);
  let last = centers[n - 1];
  radii[n - 1] = Math.hypot(eyeRadius - last.x, last.y);
  for (let i = n - 2; i >= 0; i--) radii[i] = radii[i + 1] + dist(centers[i], centers[i + 1]);

  // arc i meets the one inside it on the line between their centres, which at a ring change isn't
  // a quarter turn on, so the two arcs there run a little long and short
  let joints = centers.slice(0, n - 1).map((c, i) => angleFromCenter(c, centers[i + 1]));
  return centers.map((center, i) => {
    let from = i < n - 1 ? joints[i] : Math.atan2(-last.y, eyeRadius - last.x);
    // the outermost has no ring change to end on: a quarter on to the front
    let end = i > 0 ? from + normalizeRadians(joints[i - 1] - from) : Math.round((from + TURN.quarter) / TURN.full) * TURN.full;
    return new Arc(center.x, center.y, radii[i], from, end);
  });
}

// Goldmann (1696): Salviati's squares hung below the eye's horizontal diameter instead, so every
// arc is an exact quarter. Two turns go round the inner two squares
function solveGoldmannSpiral(eyeRadius: number): Arc[] {
  // round each square from its upper left corner
  let centers: Pt[] = [];
  for (let k of [1, 2]) {
    let w = k * eyeRadius / 3;
    let h = k * eyeRadius / 6;
    centers.push(new Pt(-h, 0), new Pt(-h, -w), new Pt(h, -w), new Pt(h, 0));
  }
  let arcs: Arc[] = [];
  let r = 7 * eyeRadius / 6;
  for (let i = 0; i < centers.length; i++) {
    if (i > 0) r += dist(centers[i - 1], centers[i]);
    let from = normalizeRadians(TURN.quarter * i);
    arcs.push(new Arc(centers[i].x, centers[i].y, r, from, from + TURN.quarter));
  }
  return arcs.reverse();
}

// Kelly (2011): from the left end of the seed's middle line, then round the outer corners of its
// middle two squares and then its own. He varies the seed's length by scroll, so it's a field
function solveKellySpiral(eyeRadius: number, seedLength: number): Arc[] {
  if (!(seedLength > 0)) throw new DraftError(needsAboveZero('Volute', 'seed'), 'scroll.seedLength');
  let s = seedLength / 4;
  let centers = [new Pt(-s / 2, 0)];
  for (let t of [1, 2]) {
    centers.push(new Pt(-s / 2, -t * s), new Pt(s / 2, -t * s), new Pt(s / 2, t * s), new Pt(-s / 2, t * s));
  }
  let arcs: Arc[] = [];
  let r = eyeRadius + s / 2;
  for (let i = 0; i < TO_FRONT; i++) {
    if (i > 0) r += dist(centers[i - 1], centers[i]);
    let from = normalizeRadians(TURN.quarter * i);
    arcs.push(new Arc(centers[i].x, centers[i].y, r, from, from + TURN.quarter));
  }
  return arcs.reverse();
}

// a scroll arc runs counterclockwise from start to end, so one past a half turn is the long way round
export const isLongArc = (arc: Arc) => normalizeRadians(arc.end - arc.start) > TURN.half;

// how far each view carries the neck on below the scroll
export const calcScrollNeckStub = (p: ViolinFamilyParams) => 2 * p.neck!.upperThickness;

// how far the nut stands off the neck: the string setup's, and until it has one, or while its field
// is cleared, the thickness it would seed
export const calcNutThickness = (p: ViolinFamilyParams) => {
  let t = p.stringSetup?.nutThickness;
  return Number.isFinite(t) ? t! : Math.round(7.5 * p.body.height / 355 * 2) / 2;
};

// the curve from the eye's back, under the eye and out round the spiral to the end of B2, at the
// angle each arc reads it, wound on: 0 at the eye's front, the spiral's front two turns out at 4π.
// Null off either end. Every arc on it is tangent to the last and turns the same way, so the curve
// runs plumb at each multiple of π and level at each half. The Salviati and the Archimedean leave
// the eye on a corner a little before 0; the eye holds the angles they overlap it by
export function voluteAt(s: ScrollSolve, theta: number): Pt | null {
  let eye = s.eye!;
  let underEye = new Arc(eye.x, eye.y, eye.r, -TURN.half, 0);
  // the solve holds the spiral outermost first; the curve runs it from the eye out
  let spiralOutward = [...s.spiral!].reverse();
  let curve = [underEye, ...spiralOutward, s.B0, s.B1, s.B2];

  let to = -TURN.half;
  for (let arc of curve) {
    if (!arc) return null;
    let from = arc.start + Math.round((to - arc.start) / TURN.full) * TURN.full;
    if (theta < from - 1e-9) return null;
    to = from + arc.end - arc.start;
    if (theta <= to + 1e-9) return pointOnCircle(arc, arc.start + theta - from);
  }
  return null;
}

// the volute's turns as a maker callipers them, where the jaw touches: each width from a turn's
// back, at an odd multiple of π, to its front a half turn on; each height from a turn's underside to
// its top a half turn on. The first width is the eye's own; the back's last reach, with no front
// to pair with, is no turn's
export function calcVoluteTurns(s: ScrollSolve): { widths: [Pt, Pt][]; heights: [Pt, Pt][] } {
  let widths: [Pt, Pt][] = [], heights: [Pt, Pt][] = [];
  for (let k = 0; ; k++) {
    let back = voluteAt(s, (2 * k - 1) * TURN.half), front = voluteAt(s, 2 * k * TURN.half);
    if (!back || !front) break;
    widths.push([back, front]);
  }
  for (let k = 0; ; k++) {
    let under = voluteAt(s, (4 * k - 1) * TURN.quarter), over = voluteAt(s, (4 * k + 1) * TURN.quarter);
    if (!under || !over) break;
    heights.push([under, over]);
  }
  return { widths, heights };
}

// the side view's dimensions as the head page prints them: each turn's width stacked over the head,
// its height stacked behind it, and the head's depth under it. Needs the whole scroll solved
export function buildVoluteMeasures(p: ViolinFamilyParams, s: ScrollSolve): SheetMark[] {
  let sb = calcSideScrollBounds(p, s);
  let turns = calcVoluteTurns(s);
  let extent = calcScrollExtent(s);
  return [
    ...turns.widths.map(([from, to], i): SheetMark => ({ kind: 'dimension', from, to, along: new Pt(1, 0), through: new Pt(0, sb.maxY), offset: 3 + 3.8 * i })),
    ...turns.heights.map(([from, to], i): SheetMark => ({ kind: 'dimension', from, to, along: new Pt(0, 1), through: new Pt(sb.minX, 0), offset: 3 + 3.8 * i })),
    { kind: 'dimension', from: new Pt(-extent.width, sb.minY), to: new Pt(0, sb.minY), offset: -5 },
  ];
}

// the side view's dimensions on a panel: the head page's, and the head's height off the nut line, up
// the front, which the page has the faces' stacks to say
export function buildScrollSideMeasures(p: ViolinFamilyParams, s: ScrollSolve): SheetMark[] {
  let crown = [s.B0!, s.B1!, s.B2!].flatMap(arc => arcReach(arc, TURN.quarter)).reduce((top, pt) => pt.y > top.y ? pt : top);
  return [
    ...buildVoluteMeasures(p, s),
    { kind: 'dimension', from: new Pt(0, 0), to: crown, along: new Pt(0, 1), through: new Pt(Math.max(calcNutThickness(p), calcSideScrollBounds(p, s).maxX), 0), offset: -4 },
  ];
}

function calcSquarePolyline(left: number, right: number, bottom: number, top: number): Pt[] {
  return [new Pt(left, bottom), new Pt(right, bottom), new Pt(right, top), new Pt(left, top), new Pt(left, bottom)];
}

// the figure each style finds its centres on, as polylines in the eye's frame
export function calcVoluteConstruction(p: ViolinFamilyParams, s: ScrollSolve): Pt[][] {
  let v = p.scroll!;
  let eye = s.eye!;
  let r = v.eye.r;

  switch (v.style) {
    // the walk of centres
    case 'fourPoint':
      return [[...s.spiral!].reverse().map(a => new Pt(a.x - eye.x, a.y - eye.y))];

    // a ray out to the last point on each of the eight lines
    case 'archimedean':
      return Array.from({ length: 8 }, (_, ray) => {
        let eighths = ray ? 8 + ray : 2 * TO_FRONT;
        return [new Pt(0, 0), pointOnCircle({ x: 0, y: 0, r: r + v.pitch * eighths / 8 }, ray * TURN.eighth)];
      });

    // the line of centres
    case 'serlio':
      return [[new Pt(-r, 0), new Pt(r, 0)]];

    // the eye's inscribed square, and his outer square on its edge midpoints with its diagonals
    case 'salviati': {
      let h = r / 2;
      return [
        [0, 1, 2, 3, 4].map(i => pointOnCircle({ x: 0, y: 0, r }, i * TURN.quarter)),
        calcSquarePolyline(-h, h, -h, h),
        [new Pt(-h, -h), new Pt(h, h)],
        [new Pt(-h, h), new Pt(h, -h)],
      ];
    }

    // the eye's horizontal diameter and his three squares hanging from it
    case 'goldmann':
      return [
        [new Pt(-r, 0), new Pt(r, 0)],
        ...[1, 2, 3].map(k => calcSquarePolyline(-k * r / 6, k * r / 6, -k * r / 3, 0)),
      ];

    // the seed, its middle lines, and the eye's two axes out to the spiral's furthest reach
    case 'kelly': {
      let q = v.seedLength / 4;
      let reach = Math.max(r, ...s.spiral!.map(a => dist(eye, a) + a.r));
      return [
        calcSquarePolyline(-q / 2, q / 2, -2 * q, 2 * q),
        ...[-1, 0, 1].map(k => [new Pt(-q / 2, k * q), new Pt(q / 2, k * q)]),
        [new Pt(0, -reach), new Pt(0, reach)],
        [new Pt(-reach, 0), new Pt(reach, 0)],
      ];
    }
  }
}

// the nut on its seat and the neck's end below the scroll, for context: the neck's front up to the
// nut and its back up to where the nape meets it
export const renderScrollNeck = (p: ViolinFamilyParams, s: ScrollSolve, pal: PanelPalette) => (g: any, ui: any): void => {
  let { upperThickness: thickness, nutHeight } = p.neck!;
  let stub = calcScrollNeckStub(p);
  let t = calcNutThickness(p);
  renderPolygon([new Pt(0, 0), new Pt(0, nutHeight), new Pt(t, nutHeight), new Pt(t, 0)], pal.ink(0), STROKE_WEIGHT.section)(g, ui);
  renderSegment(new Pt(0, -stub), new Pt(0, 0), pal.neutral.faint(5), STROKE_WEIGHT.section)(g, ui);
  // the neck's back, leaning with the taper, runs on up to where the nape meets it, or to the nut's
  // level while it's unsolved
  let backTop = s.B6 ? pointOnCircle(s.B6, s.B6.start) : new Pt(-thickness, 0);
  let backFoot = new Pt(-thickness - calcNeckTaper(p) * stub, -stub);
  if (backTop.y > -stub) renderSegment(backFoot, backTop, pal.neutral.faint(5), STROKE_WEIGHT.section)(g, ui);
};

// the box the head stands in, once B2 has solved: the nut up to the crown's top, and the neck's front
// back to the scroll's furthest reach. A volute fitted to the neck touches its front edge
export const renderScrollBounds = (s: ScrollSolve, pal: PanelPalette) => (g: any, ui: any): void => {
  let { height, width } = calcScrollExtent(s);
  let corners = [new Pt(0, 0), new Pt(0, height), new Pt(-width, height), new Pt(-width, 0)];
  for (let i = 0; i < 4; i++) renderDashLine(corners[i], corners[(i + 1) % 4], pal.ink(1).faint(4), STROKE_WEIGHT.guide)(g, ui);
};

// the eye, the spiral and the back as far as the head reaches (B0 to B2). Drawn with its arcs, the
// figure the spiral's centres are found on goes under them
export const renderVolute = (
  p: ViolinFamilyParams,
  s: ScrollSolve,
  pal: PanelPalette,
  flags: Pick<ViolinFamilyViewFlags, 'showModuleArcs'>,
  currentModule: boolean,
  highlighted: { arc: Arc; color: string } | null,
) => (g: any, ui: any): void => {
  let fancy = currentModule && flags.showModuleArcs;
  if (highlighted) renderArcHalo(highlighted.arc, highlighted.color, undefined, undefined, isLongArc(highlighted.arc))(g, ui);
  if (!s.spiral || !s.eye) return;
  let eye = s.eye;
  renderCircle(eye, pal.ink(2))(g, ui);
  if (fancy) {
    for (let line of calcVoluteConstruction(p, s)) {
      let placed = line.map(pt => new Pt(eye.x + pt.x, eye.y + pt.y));
      for (let i = 1; i < placed.length; i++) renderSegment(placed[i - 1], placed[i], pal.ink(3), STROKE_WEIGHT.section)(g, ui);
    }
  }
  // innermost first, two tones alternating arc by arc, the same as the four point's fields
  let inward = [...s.spiral].reverse();
  if (fancy) {
    for (let i = 0; i < inward.length; i++) renderArcFromArcFancy(inward[i], i % 2 ? pal.ink(2).faint(1) : pal.ink(2).faint(-3), isLongArc(inward[i]))(g, ui);
    if (s.B0) renderArcFromArcFancy(s.B0, pal.ink(1).faint(3), isLongArc(s.B0))(g, ui);
    if (s.B1) renderArcFromArcFancy(s.B1, pal.ink(1), isLongArc(s.B1))(g, ui);
    if (s.B2) renderArcFromArcFancy(s.B2, pal.ink(1).faint(-3), isLongArc(s.B2))(g, ui);
  } else {
    for (let i = 0; i < inward.length; i++) renderArcFromArc(inward[i], i % 2 ? pal.ink(2).faint(1) : pal.ink(2).faint(-3), STROKE_WEIGHT.trace, isLongArc(inward[i]))(g, ui);
    if (s.B0) renderArcFromArc(s.B0, pal.ink(1).faint(3), STROKE_WEIGHT.trace, isLongArc(s.B0))(g, ui);
    if (s.B1) renderArcFromArc(s.B1, pal.ink(1), STROKE_WEIGHT.trace, isLongArc(s.B1))(g, ui);
    if (s.B2) renderArcFromArc(s.B2, pal.ink(1).faint(-3), STROKE_WEIGHT.trace, isLongArc(s.B2))(g, ui);
  }
};

// the readouts, off the back as far as it solved: the nut up to the crown's top, and the neck's
// front back to the scroll's furthest reach
export function calcScrollExtent(s: ScrollSolve): { height: number; width: number } {
  let back = [s.B0, s.B1, s.B2, s.B4].filter((a): a is Arc => !!a);
  return {
    height: Math.max(...back.flatMap(a => arcReach(a, TURN.quarter)).map(pt => pt.y)),
    width: -Math.min(...back.flatMap(a => arcReach(a, TURN.half)).map(pt => pt.x)),
  };
}
