import { Component } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { dist, perp, pointAtDistanceToward, stepAlong, subVec, TURN, unitVec, vecAtAngle } from '../../../../helpers/math/simpleGeometry';
import { applyMatrix, pathFromPolygon, pathFromPolyline } from '../../../../helpers/math/pathMath';
import { occludePath } from '../../../../helpers/math/pathVibes';
import {
  renderCircle, renderCrosshair, renderPath, renderPointHalo, renderPolygon, renderSegment, renderSegmentHalo, renderSheetMarks, renderSolveFailures, renderStroke, renderTranslatedLayers,
} from '../../../../helpers/renderFuncs';
import { formatMm, SheetMark } from '../../../../helpers/sheetDraft';
import { isLocalHost } from '../../../../helpers/debugDump';
import { DraftError, needFields, readFailure, reportFailures } from '../../../../helpers/validators';
import { Circle, Pt } from '../../../../models/types';
import { warn } from '../../../../shared/message-emitter';
import { NumberStepperDirective } from '../../../../shared/number-stepper';
import { STROKE_WEIGHT } from '../../../../theme/palettes';
import { PanelPalette, ThemeService } from '../../../../theme/theme.service';
import {
  RenderLayer,
  ViolinFamilyParams,
  ViolinFamilyToggleKey,
} from '../../violin-family-types';
import { PanelComponentBase } from '../panel-component-base';
import { solvedPlateContour } from '../plate-contour-panel/plate-contour-panel';
import {
  LongArchingSolve,
  PlateContourSolve,
  ScrollSolve,
  StringSetupSolve,
} from '../../violin-family-solves';
import { familyStandards } from '../../violin-family-seed';
import { defineFholePaths } from '../fhole-contours-panel/fhole-contours-panel';
import {
  channelCenterlineZAt, placeOnTopPlate, renderBodySideProfile, calcSideViewOffsetX, solveLongArching, calcTopPlatePlacement,
} from '../long-arching-panel/long-arching-panel';
import { neckHalfWidthAt, defineNeckInPlan, renderNeck, calcScrollOnNeck, solveNeck } from '../neck-panel/neck-panel';
import { buildScrollFrontViewStrokes, solveScrollWidths } from '../scroll-widths-panel/scroll-widths-panel';
import { drawFirst, needsAboveZero, needsZeroOrMore, outOfRange, tooSmall } from '../../../../docs/messages';

// The bridge, the soundpost, the fingerboard and the nut, stood on the neck and the arch: reference
// geometry, which never shapes the neck. Panel and solve, then the readings off the board, and the renders.

export type StringSetupHighlightKey =
  'length' | 'angle' | 'bodyStop' | 'bridgeHeight' | 'bridgeWidth' | 'nutThickness' | 'fbLength' | 'fbThickness' | 'fbNutRadius' | 'fbEndRadius' | 'soundPost' | 'soundPostDiameter';

const FINGERBOARD_CROWN_SAMPLES = 24;
const FINGERBOARD_CROWN_OPACITY = 0.45;
// how many semitones up the string to tick, and how far each tick reaches either side of it, mm on the
// paper. Plain semitones stay small so they read as a scale beside the landmarks: the fourth, fifth
// and octave here, the position marks in the dev fingerboard panel
const FRET_MARK_SEMITONES = 12;
const FRET_TICK_HALF_LENGTH = 0.5;
const LANDMARK_TICK_HALF_LENGTH = 1.2;
const LANDMARK_NAMES: Record<number, string> = { 5: '4th', 7: '5th', 12: '8ve' };
export const FRET_LANDMARKS = [5, 7, 12];

@Component({
  selector: 'app-vf-string-setup-panel',
  imports: [FormsModule, DecimalPipe, NumberStepperDirective],
  templateUrl: './string-setup-panel.html',
  styleUrls: ['../../../../sidebar.css', '../../violin-family.css'],
})
export class StringSetupPanel extends PanelComponentBase<StringSetupHighlightKey> {
  static readonly renderToggles: readonly ViolinFamilyToggleKey[] = ['showMeasurements', 'showFingerboard'];
  protected readonly pal = ThemeService.getPalette('varnish');
  // on trial, not offered off localhost; the params and the solve carry it all the same
  protected readonly showSoundPost = isLocalHost();

  static seed(p: ViolinFamilyParams): void {
    if (p.stringSetup || !p.neck) return;
    p.stringSetup = structuredClone(familyStandards(p.body.height).strings);
  }

  // what the last draw solved; the readout and reportSolveFailures() read it
  s!: StringSetupSolve;

  get stringLength(): number | null {
    return this.s?.nutTop && this.s.bridgeTop ? dist(this.s.nutTop, this.s.bridgeTop) : null;
  }

  // the neck's length is edited here too, so its failures are this panel's to report
  reportSolveFailures(): void {
    reportFailures(this.shownFailures, 'String Setup');
    if (this.s.lowNut) warn(this.s.lowNut.message, 'Low nut');
  }

  protected buildCanvasLayers(): RenderLayer[] {
    let s = this.s = solveStringSetup(this.params)!;
    this.shownFailures = [...s.neck.failures, ...s.failures];
    let side = this.flags.showMeasurements ? [
      renderFretTicks(s, FRET_LANDMARKS, this.pal, this.instrumentScale),
      renderSheetMarks(buildStringSetupMeasures(this.params, s), this.pal.neutral, this.instrumentScale),
    ] : [];
    let pc = solvedPlateContour(this.params)!;
    return renderStringSetupViews(this.params, s, pc, this.pal, { fingerboard: this.flags.showFingerboard, highlighted: this.highlightedPart, side });
  }
}

// a later panel reads the string setup by calling this; it returns and never writes to the params
export function solveStringSetup(p: ViolinFamilyParams): StringSetupSolve | null {
  if (!p.stringSetup || !p.neck) return null;
  let neck = solveNeck(p)!;
  let s: StringSetupSolve = { neck, bridgeFoot: null, bridge: null, bridgeTop: null, nutTop: null, fingerboardEnd: null, soundPost: null, lowNut: null, failures: [] };
  if (!neck.neckTop || !neck.root) {
    s.failures.push(readFailure(new DraftError(drawFirst('String setup', 'neck'), 'neck'), 'String setup'));
    return s;
  }

  try { solveBridge(p, s); } catch (e) { s.failures.push(readFailure(e, 'Bridge')); }
  try { solveSoundPost(p, s); } catch (e) { s.failures.push(readFailure(e, 'Soundpost')); }
  try { solveFingerboard(p, s); } catch (e) { s.failures.push(readFailure(e, 'Fingerboard')); }
  try { solveNut(p, s); } catch (e) { s.failures.push(readFailure(e, 'Nut')); }
  return s;
}

// the bridge's feet sit on the top's arch along the channel's centreline, centred the body stop down
// from the neck end. It stands plumb over them, whatever the arch and the rib taper do under it, and
// carries the string over the middle of its top
function solveBridge(p: ViolinFamilyParams, s: StringSetupSolve): void {
  let { bodyStop, bridgeHeight, bridgeWidth } = p.stringSetup!;
  needFields('Bridge', 'stringSetup', { bodyStop, bridgeHeight, bridgeWidth });
  if (!(bodyStop > 0 && bodyStop < p.body.height)) throw new DraftError(outOfRange('Bridge', 'stop', 0, p.body.height, 'mm'), 'stringSetup.bodyStop');
  if (!(bridgeHeight > 0)) throw new DraftError(needsAboveZero('Bridge', 'height'), 'stringSetup.bridgeHeight');
  if (!(bridgeWidth > 0)) throw new DraftError(needsAboveZero('Bridge', 'width'), 'stringSetup.bridgeWidth');

  let a = solveLongArching(p)!;
  let y = p.body.height - bodyStop;
  let blank = familyStandards(p.body.height).bridge;
  let neckFoot = calcPointOnArch(p, a, y + blank.footThickness / 2), tailFoot = calcPointOnArch(p, a, y - blank.footThickness / 2);
  let foot = s.bridgeFoot = calcPointOnArch(p, a, y);
  let top = s.bridgeTop = new Pt(foot.x + bridgeHeight, foot.y);
  s.bridge = [neckFoot, tailFoot, new Pt(top.x, top.y - blank.topThickness / 2), new Pt(top.x, top.y + blank.topThickness / 2)];
}

function solveSoundPost(p: ViolinFamilyParams, s: StringSetupSolve): void {
  let { soundPostOffset: offset, soundPostDiameter } = p.stringSetup!;
  let anchor = calcSoundPostAnchor(p, s);
  if (!anchor) throw new DraftError(drawFirst('Soundpost', 'bridge'), 'stringSetup');
  needFields('Soundpost', 'stringSetup.soundPostOffset', { x: offset?.x, y: offset?.y });
  needFields('Soundpost', 'stringSetup', { soundPostDiameter });
  if (!(soundPostDiameter > 0)) throw new DraftError(needsAboveZero('Soundpost', 'post diameter'), 'stringSetup.soundPostDiameter');
  s.soundPost = new Circle(anchor.x + offset.x, anchor.y + offset.y, soundPostDiameter / 2);
}

// the board runs its length down the fingerboard plane. A radius that can't span it leaves the board
// standing without its crown
function solveFingerboard(p: ViolinFamilyParams, s: StringSetupSolve): void {
  let { fingerboardLength, fingerboardThickness, fingerboardNutRadius, fingerboardEndRadius } = p.stringSetup!;
  let neckTop = s.neck.neckTop!, root = s.neck.root!;
  let normal = vecAtAngle(p.neck!.angle * TURN.degree);
  needFields('Fingerboard', 'stringSetup', { fingerboardLength, fingerboardThickness, fingerboardNutRadius, fingerboardEndRadius });
  if (!(fingerboardLength > 0)) throw new DraftError(needsAboveZero('Fingerboard', 'length'), 'stringSetup.fingerboardLength');
  if (fingerboardThickness < 0) throw new DraftError(needsZeroOrMore('Fingerboard', 'thickness'), 'stringSetup.fingerboardThickness');

  let end = s.fingerboardEnd = pointAtDistanceToward(neckTop, root, fingerboardLength);
  let halfAtNut = neckHalfWidthAt(p, s.neck, neckTop.y);
  let halfAtEnd = neckHalfWidthAt(p, s.neck, end.y);
  if (fingerboardNutRadius <= halfAtNut)
    throw new DraftError(tooSmall('Fingerboard', 'nut radius', halfAtNut), 'stringSetup.fingerboardNutRadius', [], [], [stepAlong(neckTop, normal, fingerboardThickness)]);
  if (fingerboardEndRadius <= halfAtEnd)
    throw new DraftError(tooSmall('Fingerboard', 'end radius', halfAtEnd), 'stringSetup.fingerboardEndRadius', [], [], [stepAlong(end, normal, fingerboardThickness)]);
}

// a nut below the crown still draws, since that's where the strings would lie on the board. The
// crown at the nut stands whenever the radius spans the board's half width there, a board too
// round to pass as one or not
function solveNut(p: ViolinFamilyParams, s: StringSetupSolve): void {
  let { nutThickness, fingerboardThickness, fingerboardNutRadius } = p.stringSetup!;
  let neckTop = s.neck.neckTop!;
  let normal = vecAtAngle(p.neck!.angle * TURN.degree);
  if (!(nutThickness > 0)) throw new DraftError(needsAboveZero('Nut', 'nut thickness'), 'stringSetup.nutThickness');
  s.nutTop = stepAlong(neckTop, normal, nutThickness);

  if (!s.fingerboardEnd || !(fingerboardNutRadius > neckHalfWidthAt(p, s.neck, neckTop.y))) return;
  let crownAtNut = fingerboardThickness + fingerboardCrownAt(p, s, neckTop.y);
  if (nutThickness < crownAtNut) s.lowNut = { message: tooSmall('Nut', 'nut thickness', crownAtNut), crown: stepAlong(neckTop, normal, crownAtNut) };
}

function calcPointOnArch(p: ViolinFamilyParams, a: LongArchingSolve, at: number): Pt {
  let outerZ = a.ribs!.zLower + p.arching!.top.thickness;
  return placeOnTopPlate(calcTopPlatePlacement(p, a.ribs!), new Pt(outerZ + channelCenterlineZAt(p, p.fluting!.top, a.top, at), at));
}

// what the soundpost's offset is measured from: the bridge's treble edge, across the middle of its
// feet, in plan. Null while the bridge doesn't solve
export function calcSoundPostAnchor(p: ViolinFamilyParams, s: StringSetupSolve): Pt | null {
  return s.bridgeFoot ? new Pt(p.stringSetup!.bridgeWidth / 2, s.bridgeFoot.y) : null;
}

// where y stands along the board: 0 at the nut, 1 at the end, held past either
export function calcAlongBoard(s: StringSetupSolve, y: number): number {
  let topY = s.neck.neckTop!.y, endY = s.fingerboardEnd!.y;
  return Math.min(1, Math.max(0, (topY - y) / (topY - endY)));
}

// the crown's radius at y: the nut's at the nut, the end's at the board's end, linear between
export function fingerboardRadiusAt(p: ViolinFamilyParams, s: StringSetupSolve, y: number): number {
  let { fingerboardNutRadius: nut, fingerboardEndRadius: end } = p.stringSetup!;
  return nut + (end - nut) * calcAlongBoard(s, y);
}

// how far the board's conical crown stands above its edges, over its width and radius at y
export function fingerboardCrownAt(p: ViolinFamilyParams, s: StringSetupSolve, y: number): number {
  let r = fingerboardRadiusAt(p, s, y);
  let half = neckHalfWidthAt(p, s.neck, y);
  return r - Math.sqrt(r * r - half * half);
}

// whether the crown stands: its radius spans the board's half width at both ends, and so everywhere
// between, both running linearly down the board
export function isBoardCrowned(p: ViolinFamilyParams, s: StringSetupSolve): boolean {
  let neckTop = s.neck.neckTop, end = s.fingerboardEnd;
  if (!neckTop || !end) return false;
  let { fingerboardNutRadius, fingerboardEndRadius } = p.stringSetup!;
  return fingerboardNutRadius > neckHalfWidthAt(p, s.neck, neckTop.y) && fingerboardEndRadius > neckHalfWidthAt(p, s.neck, end.y);
}

// the board's top along the centre, from its edge at the nut over the crown to its edge at the end.
// The crown's rise follows the board's width and radius, both growing linearly. Null while a radius
// can't span the board
export function calcFingerboardCrownLine(p: ViolinFamilyParams, s: StringSetupSolve): Pt[] | null {
  let neckTop = s.neck.neckTop;
  let end = s.fingerboardEnd;
  if (!neckTop || !end || !isBoardCrowned(p, s)) return null;
  let thickness = p.stringSetup!.fingerboardThickness;
  let normal = vecAtAngle(p.neck!.angle * TURN.degree);
  let line = [stepAlong(neckTop, normal, thickness)];
  for (let i = 0; i <= FINGERBOARD_CROWN_SAMPLES; i++) {
    let at = pointAtDistanceToward(neckTop, end, i * dist(neckTop, end) / FINGERBOARD_CROWN_SAMPLES);
    line.push(stepAlong(at, normal, thickness + fingerboardCrownAt(p, s, at.y)));
  }
  line.push(stepAlong(end, normal, thickness));
  return line;
}

// equal temperament: each semitone shortens the sounding length by the twelfth root of 2, so
// semitone n stops the string `length * (1 - 2^(-n/12))` from the nut
export function calcSemitoneStop(semitone: number, stringLength: number): number {
  return stringLength * (1 - 2 ** (-semitone / 12));
}

// the board in plan, nut to end, over the neck it covers. Null while the board doesn't solve
export function defineFingerboardInPlan(p: ViolinFamilyParams, s: StringSetupSolve): string | null {
  let n = s.neck;
  if (!n.neckTop || !s.fingerboardEnd) return null;
  let topY = n.neckTop.y, endY = s.fingerboardEnd.y;
  let topHalf = p.neck!.topWidth / 2, endHalf = neckHalfWidthAt(p, n, endY);
  return pathFromPolygon([new Pt(-endHalf, endY), new Pt(endHalf, endY), new Pt(topHalf, topY), new Pt(-topHalf, topY)]);
}

// the front view and the side elevation, the body under the neck in both. `front` and `side` are
// drawn over each view in its own frame, for a panel adding to the setup
export function renderStringSetupViews(
  p: ViolinFamilyParams,
  s: StringSetupSolve,
  pc: PlateContourSolve,
  pal: PanelPalette,
  opts: { fingerboard: boolean; highlighted?: { key: StringSetupHighlightKey; color: string } | null; front?: RenderLayer[]; side?: RenderLayer[] },
): RenderLayer[] {
  let a = solveLongArching(p)!;
  let w = p.scroll ? solveScrollWidths(p) : null;
  let scroll = w && !w.scroll.failures.length ? w.scroll : undefined;
  let scrollInPlan = scroll && !w!.failures.length ? scroll : null;
  let sideX = calcSideViewOffsetX(p);
  let side = [
    renderBodySideProfile(p, a, pc, pal, false, { ground: true }),
    renderNeck(p, s.neck, pal, { ground: true, scroll }),
    renderStringSetup(p, s, pal, { fingerboard: opts.fingerboard }),
    ...(opts.side ?? []),
    renderStringSetupHighlight(p, s, opts.highlighted ?? null),
    renderSolveFailures([...s.neck.failures, ...s.failures], pal.alert),
    ...(s.lowNut ? [renderCrosshair(s.lowNut.crown, pal.alert, 4)] : []),
  ];
  return [
    renderStringSetupFrontView(p, s, pc, scrollInPlan, pal, {
      fingerboard: opts.fingerboard,
      highlighted: opts.highlighted ?? null,
    }),
    ...(opts.front ?? []),
    renderTranslatedLayers(side, sideX),
  ];
}

// the string over the board's length, and the bridge's stop down the body and its height off the top
export function buildStringSetupMeasures(p: ViolinFamilyParams, s: StringSetupSolve): SheetMark[] {
  let h = p.body.height;
  let { nutTop, bridgeTop, bridgeFoot, fingerboardEnd } = s;
  let marks: SheetMark[] = [];
  if (nutTop && bridgeTop) marks.push({ kind: 'dimension', from: nutTop, to: bridgeTop, offset: 14 });
  if (fingerboardEnd) marks.push({ kind: 'dimension', from: s.neck.neckTop!, to: fingerboardEnd, offset: 12, textAt: 0.75 });
  if (bridgeFoot && bridgeTop) {
    marks.push(
      { kind: 'dimension', from: new Pt(bridgeFoot.x, h), to: new Pt(bridgeFoot.x, h - p.stringSetup!.bodyStop), through: bridgeTop, offset: 19 },
      { kind: 'dimension', from: bridgeFoot, to: bridgeTop, text: formatMm(p.stringSetup!.bridgeHeight), offset: -5 },
    );
  }
  return marks;
}

// ticks stop at the board's end
const renderFretTick = (s: StringSetupSolve, semitone: number, halfLength: number, color: string, scale: number, label?: string): RenderLayer => (g: any, ui: any): void => {
  let nut = s.nutTop!, bridge = s.bridgeTop!;
  let stringLength = dist(nut, bridge);
  let d = calcSemitoneStop(semitone, stringLength);
  if (d > dist(s.neck.neckTop!, s.fingerboardEnd!)) return;
  let along = unitVec(subVec(bridge, nut));
  let across = perp(along);
  let center = stepAlong(nut, along, d);
  let a = stepAlong(center, across, halfLength * scale);
  let b = stepAlong(center, across, -halfLength * scale);
  renderSegment(a, b, color, STROKE_WEIGHT.guide)(g, ui);
  if (label) renderSheetMarks([{ kind: 'callout', at: a.x > b.x ? a : b, text: label, bare: true, anchor: 'start' }], color, scale)(g, ui);
};

// the first octave's semitones ticked up the string in the side elevation, the landmarks standing
// taller and named, by their interval over the open string or else their semitone
export const renderFretTicks = (s: StringSetupSolve, landmarks: number[], pal: PanelPalette, scale: number): RenderLayer => (g: any, ui: any): void => {
  if (!s.nutTop || !s.bridgeTop || !s.neck.neckTop || !s.fingerboardEnd) return;
  for (let semitone = 1; semitone <= FRET_MARK_SEMITONES; semitone++) {
    if (!landmarks.includes(semitone)) renderFretTick(s, semitone, FRET_TICK_HALF_LENGTH, pal.ink(0).faint(-3), scale)(g, ui);
  }
  for (let semitone of landmarks) if (Number.isInteger(semitone) && semitone > 0) renderFretTick(s, semitone, LANDMARK_TICK_HALF_LENGTH, pal.ink(3), scale, LANDMARK_NAMES[semitone] ?? String(semitone))(g, ui);
};

// the bridge, the board, the nut and the string, over the neck renderNeck draws. The neck's front is
// in colour since its length is set here
export const renderStringSetup = (
  p: ViolinFamilyParams,
  s: StringSetupSolve,
  pal: PanelPalette,
  opts: { fingerboard?: boolean } = {},
) => (g: any, ui: any): void => {
  let n = s.neck;
  if (!n.neckTop || !n.root || !n.bottomFront) return;
  let ss = p.stringSetup!;
  let up = vecAtAngle(p.neck!.angle * TURN.degree + TURN.quarter);
  let normal = vecAtAngle(p.neck!.angle * TURN.degree);

  if (s.bridge) renderPolygon(s.bridge, pal.ink(1), STROKE_WEIGHT.section)(g, ui);

  if (opts.fingerboard && s.fingerboardEnd) {
    // the board's edge solid, the crown above it faded so the two read apart
    let edgeAtNut = stepAlong(n.neckTop, normal, ss.fingerboardThickness);
    let edgeAtEnd = stepAlong(s.fingerboardEnd, normal, ss.fingerboardThickness);
    renderPolygon([n.neckTop, edgeAtNut, edgeAtEnd, s.fingerboardEnd], pal.ink(0), STROKE_WEIGHT.section)(g, ui);
    let crown = calcFingerboardCrownLine(p, s);
    if (crown) renderPath(pathFromPolyline(crown), pal.ink(0), STROKE_WEIGHT.section, FINGERBOARD_CROWN_OPACITY)(g, ui);
  }

  if (s.nutTop) {
    let nutFar = stepAlong(n.neckTop, up, p.neck!.nutHeight);
    let nutFarTop = stepAlong(nutFar, normal, ss.nutThickness);
    renderPolygon([n.neckTop, nutFar, nutFarTop, s.nutTop], pal.ink(0).faint(-3), STROKE_WEIGHT.section)(g, ui);
  }

  renderSegment(n.bottomFront, n.root, pal.ink(2), STROKE_WEIGHT.section)(g, ui);
  renderSegment(n.root, n.neckTop, pal.ink(2), STROKE_WEIGHT.section)(g, ui);

  if (s.nutTop && s.bridgeTop) renderSegment(s.nutTop, s.bridgeTop, pal.neutral, STROKE_WEIGHT.section)(g, ui);
};

const renderStringSetupHighlight = (
  p: ViolinFamilyParams,
  s: StringSetupSolve,
  highlighted: { key: StringSetupHighlightKey; color: string } | null,
) => (g: any, ui: any): void => {
  let n = s.neck;
  if (!highlighted || !n.neckTop || !n.bottomFront) return;
  let { key, color } = highlighted;
  let ss = p.stringSetup!;
  let normal = vecAtAngle(p.neck!.angle * TURN.degree);
  let end = s.fingerboardEnd;

  switch (key) {
    case 'length': renderSegmentHalo(n.bottomFront, n.neckTop, color)(g, ui); break;
    case 'angle': if (n.root) renderSegmentHalo(n.root, n.neckTop, color)(g, ui); break;
    case 'bodyStop': if (s.bridgeFoot) renderSegmentHalo(new Pt(s.bridgeFoot.x, p.body.height), s.bridgeFoot, color)(g, ui); break;
    case 'bridgeHeight': if (s.bridgeFoot && s.bridgeTop) renderSegmentHalo(s.bridgeFoot, s.bridgeTop, color)(g, ui); break;
    case 'nutThickness': if (s.nutTop) renderSegmentHalo(n.neckTop, s.nutTop, color)(g, ui); break;
    case 'fbLength': if (end) renderSegmentHalo(n.neckTop, end, color)(g, ui); break;
    case 'fbThickness':
      if (end) {
        renderSegmentHalo(n.neckTop, stepAlong(n.neckTop, normal, ss.fingerboardThickness), color)(g, ui);
        renderSegmentHalo(end, stepAlong(end, normal, ss.fingerboardThickness), color)(g, ui);
      }
      break;
    // each radius lights its own half of the crown
    case 'fbNutRadius':
    case 'fbEndRadius': {
      let crown = calcFingerboardCrownLine(p, s);
      if (!crown) break;
      let mid = Math.ceil(crown.length / 2);
      let half = key === 'fbNutRadius' ? crown.slice(0, mid) : crown.slice(mid - 1);
      for (let i = 1; i < half.length; i++) renderSegmentHalo(half[i - 1], half[i], color)(g, ui);
      break;
    }
  }
};

// the instrument from the front: the top plate with whatever the neck and board cover cut away, the
// bridge across the upper eyes' inner edges, the board (or the bare neck with the board off), the nut
// past its end and the scroll's front on up from it. Worked out here, once a draw; the canvas replays
// the layer on every pan and zoom
const renderStringSetupFrontView = (
  p: ViolinFamilyParams,
  s: StringSetupSolve,
  pc: PlateContourSolve,
  scroll: ScrollSolve | null,
  pal: PanelPalette,
  opts: { fingerboard: boolean; highlighted: { key: StringSetupHighlightKey; color: string } | null },
): RenderLayer => {
  let n = s.neck;
  if (!n.neckTop) return () => {};
  let nk = p.neck!;
  let topY = n.neckTop.y;
  let onNeck = calcScrollOnNeck(p, n);
  let neck = defineNeckInPlan(p, n);
  let board = opts.fingerboard ? defineFingerboardInPlan(p, s) : null;
  let nutY = applyMatrix(onNeck, new Pt(0, nk.nutHeight)).y;
  let nut = [new Pt(-nk.nutWidth / 2, topY), new Pt(nk.nutWidth / 2, topY), new Pt(nk.nutWidth / 2, nutY), new Pt(-nk.nutWidth / 2, nutY)];

  // the neck too under the board, in case a short board ends above the mortise floor
  let cover = board ? [neck, board] : [neck];
  let holes = defineFholePaths(p);
  let plate = pc.top ? occludePath(pc.top, cover).visible : '';
  let lines = [pc.purfling, pc.outerPurfling, holes.right, holes.left].map(d => d ? occludePath(d, cover).visible : '');

  // from above, the feet
  let bridge: Pt[] | null = null;
  if (s.bridge) {
    let [neckFoot, tailFoot] = s.bridge;
    let half = p.stringSetup!.bridgeWidth / 2;
    bridge = [new Pt(-half, tailFoot.y), new Pt(half, tailFoot.y), new Pt(half, neckFoot.y), new Pt(-half, neckFoot.y)];
  }
  // on trial, not drawn off localhost
  let post = isLocalHost() ? s.soundPost : null;
  let anchor = calcSoundPostAnchor(p, s);
  let halo = opts.highlighted;

  // the scroll's frame seen from the front: across stays across, up the neck foreshortens by the angle
  let head: ReturnType<typeof buildScrollFrontViewStrokes> | null = null;
  if (scroll) head = buildScrollFrontViewStrokes(p, scroll, (x, y) => new Pt(x, onNeck[3] * y + onNeck[5]), 0);

  return (g: any, ui: any): void => {
    renderPath(plate, pal.neutral, STROKE_WEIGHT.trace)(g, ui);
    for (let d of lines) renderPath(d, pal.neutral, STROKE_WEIGHT.guide)(g, ui);
    if (bridge) renderPolygon(bridge, pal.ink(1), STROKE_WEIGHT.section)(g, ui);
    // under the top, so hidden
    if (post) renderCircle(post, pal.ink(3), false, '2 2')(g, ui);
    if (bridge && halo?.key === 'bridgeWidth') renderSegmentHalo(bridge[0], bridge[1], halo.color)(g, ui);
    if (post && anchor && halo?.key === 'soundPost') renderSegmentHalo(anchor, post, halo.color)(g, ui);
    if (post && halo?.key === 'soundPostDiameter') renderPointHalo(post, halo.color, post.r)(g, ui);
    renderPath(board ?? neck, board ? pal.ink(0) : pal.neutral, STROKE_WEIGHT.section)(g, ui);
    renderPolygon(nut, pal.ink(0).faint(-3), STROKE_WEIGHT.section)(g, ui);
    // the nut and the neck below it are this view's own
    if (head) {
      let { nut: _, neck: __, ...rest } = head;
      for (let stroke of Object.values(rest).flat()) renderStroke(stroke, pal.neutral)(g, ui);
    }
  };
};
