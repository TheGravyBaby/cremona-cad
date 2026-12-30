import { Component } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { calcCornerCubic, circleCircleIntersections, isArcCrossing } from '../../../../helpers/math/draftMath';
import {
  addVec, angleFromCenter, angleOnDrawnArc, cross, dist, dot, flipArcAboutY, flipPointAboutY, lineCircleIntersection, lineFromTwoPoints,
  normalizeRadians, offsetArcRadius, pointOnCircle, scaleVec, signedArcSweep, signedRadianDelta, subVec, TURN, unitVec,
} from '../../../../helpers/math/simpleGeometry';
import { combinePathStrings, pathFromArc, pathFromCubic, pathFromLine, translatePath } from '../../../../helpers/math/pathMath';
import { OutlinePieces } from '../../../../helpers/math/vibeMath';
import { unifyConnectedSvgPaths } from '../../../../helpers/math/pathVibes';
import { renderArcFromArcFancy, renderMirroredArc, renderMirroredArcFancy, renderPath, renderSolveFailures } from '../../../../helpers/renderFuncs';
import { DraftError, needFields, readFailure, reportFailures } from '../../../../helpers/validators';
import { Arc, arcFromCircle, Circle, Pt } from '../../../../models/types';
import { NumberStepperDirective } from '../../../../shared/number-stepper';
import { STROKE_WEIGHT } from '../../../../theme/palettes';
import { PanelPalette, ThemeService } from '../../../../theme/theme.service';
import { ButtonParams, RenderLayer, ViolinFamilyParams, ViolinFamilyToggleKey, ViolinFamilyViewFlags } from '../../violin-family-types';
import { PanelComponentBase } from '../panel-component-base';
import { updateSolved } from '../../violin-family-solved';
import { PlateContourSolve, OuterCornerKey } from '../../violin-family-solves';
import { SEED_RATIOS, ViolinFamilyRatios } from '../../violin-family-seed';
import { calcViolNeckCap } from '../main-bouts-panel/main-bouts-panel';
import { solveCorners, calcCornerTurn, RibArcs, solvedRibArcs } from '../corners-panel/corners-panel';
import { renderFholes } from '../fhole-contours-panel/fhole-contours-panel';
import { drawFirst, needsAboveZero, needsZeroOrMore, tooFarFromZero, tooLarge, tooSmall } from '../../../../docs/messages';
import { IconDirective } from '../../../../icons/icon.directive';

// the back sits a body's width and a bit to the left of the top, as the sheets lay the plates out
export const PLATE_LAYOUT_GAP = 1.1;

@Component({
  selector: 'app-vf-plate-contour-panel',
  imports: [FormsModule, IconDirective, NumberStepperDirective],
  templateUrl: './plate-contour-panel.html',
  styleUrls: ['../../../../sidebar.css', '../../violin-family.css'],
})
export class PlateContourPanel extends PanelComponentBase<never, ViolinFamilyRatios> {
  static readonly renderToggles: readonly ViolinFamilyToggleKey[] = ['showModuleArcs'];
  protected readonly pal = ThemeService.getPalette('classicCremona');

  // the first draft of the plate edge, once the C bout has solved: each corner arc runs on a few
  // degrees past the rib corner so the plate's corner stands proud of the ribs', a compound
  // corner carrying that on its second arc scaled by radius so the run along the edge is the
  // same; the purfling a channel's width in from the edge; the button off the seed ratios. A viol
  // neck's purfling arc is seeded whenever the neck is on and it isn't, since the neck can be
  // turned on after the plates were drafted
  static seed(p: ViolinFamilyParams): void {
    if (p.plateContour) {
      let rib = p.bouts?.useViolNeck && p.plateContour.neckPurflingRadius === undefined ? solvedRibArcs(p) : null;
      let r = rib ? calcNeckPurflingRadius(p, rib) : null;
      if (r !== null) p.plateContour.neckPurflingRadius = r;
      return;
    }
    if (!p.corners) return;
    let c = solveCorners(p);
    let k = p.corners;
    if (!c?.C0 || (!k.cornerless && (!c.C2 || !c.C1))) return;
    let inset = p.body.overhang + p.body.rib;
    let buttonWidth = Math.round(p.body.width * SEED_RATIOS.BWtoLBW);
    let C2Sign = calcCornerTurn(c.C2, c.C0);
    let C1Sign = calcCornerTurn(c.C1, c.C0);
    let U3Cutoff = 2.5;
    let C2Cutoff = 10;
    let C1Cutoff = 5;
    let L3Cutoff = 2.5;

    p.plateContour = {
      button: { width: buttonWidth, height: Math.round(buttonWidth * SEED_RATIOS.BHtoBW) },
      purflingOffset: inset + 1.2,
      purflingChannelDepth: 1.2,
      U3Cutoff,
      U31Cutoff: U3Cutoff * (k.U3R - inset) / (k.U31R - inset),
      C2Cutoff,
      C21Cutoff: C2Cutoff * (k.C2R + C2Sign * inset) / (k.C21R + C2Sign * inset),
      C1Cutoff,
      C11Cutoff: C1Cutoff * (k.C1R + C1Sign * inset) / (k.C11R + C1Sign * inset),
      L3Cutoff,
      L31Cutoff: L3Cutoff * (k.L3R - inset) / (k.L31R - inset),
      upperRounding: 0,
      lowerRounding: 0,
    };
    PlateContourPanel.seed(p);
  }

  reportSolveFailures(): void {
    let pc = solvedPlateContour(this.params)!;
    reportFailures(pc.failures, 'Plate Contour');
  }

  protected buildCanvasLayers(): RenderLayer[] {
    let p = this.params;
    let pc = solvedPlateContour(p)!;
    this.shownFailures = pc.failures;
    this.ratios = calcPlateContourRatios(p);
    // the holes, once cut, ride on the top plate here as on every panel after this one
    return [
      renderPlateContour(p, pc, this.pal, this.flags, true),
      renderFholes(p, this.pal),
      renderSolveFailures(pc.failures, this.pal.alert, true),
    ];
  }
}

export function solvePlateContour(p: ViolinFamilyParams): PlateContourSolve | null {
  if (!p.plateContour || !p.corners || !p.bouts) return null;
  let s: PlateContourSolve = { top: null, back: null, topPieces: null, backPieces: null, purfling: null, outerPurfling: null, corners: {}, button: null, failures: [] };

  // the plates stand off the whole rib outline, so there are none until all of it is drawn
  let rib = solvedRibArcs(p);
  if (!rib) {
    s.failures.push({ message: drawFirst('Plate contour', 'bouts and corners'), unsolved: ['Plate contour'], circles: [], segments: [] });
    return s;
  }

  try { solveUpperFlat(p, rib, s); } catch (e) { s.failures.push(readFailure(e, 'Upper corner')); }
  try { solveLowerFlat(p, rib, s); } catch (e) { s.failures.push(readFailure(e, 'Lower corner')); }
  if (!s.failures.length) {
    try { solveTop(p, rib, s); } catch (e) { s.failures.push(readFailure(e, 'Top plate')); }
    if (s.top) try { solveBack(p, rib, s); } catch (e) { s.failures.push(readFailure(e, 'Back plate')); }
  }
  try { solvePurfling(p, rib, s); } catch (e) { s.failures.push(readFailure(e, 'Purfling')); }
  return s;
}

// the upper corner's arcs run on to their cutoffs, with the flat across their ends. A viol corner has none, nor has a cornerless body
function solveUpperFlat(p: ViolinFamilyParams, rib: RibArcs, s: PlateContourSolve): void {
  let { cornerless, useViolCornerUC, U31DoubleArc, C21DoubleArc } = p.corners!;
  let { U3Cutoff, U31Cutoff, C2Cutoff, C21Cutoff, upperRounding } = p.plateContour!;
  if (cornerless || useViolCornerUC) return;
  needFields('Upper corner', 'plateContour', { ...(U31DoubleArc ? { U31Cutoff } : { U3Cutoff }), ...(C21DoubleArc ? { C21Cutoff } : { C2Cutoff }), upperRounding });

  let { U3, U31, C2, C21 } = solveOuterCorners(p, rib, p.body.overhang + p.body.rib);
  Object.assign(s.corners, { U3, U31, C2, C21 });
  if (!isFlatCrossed(U31 ?? U3!, U31 ? rib.U31! : rib.U3!, C21 ?? C2!, C21 ? rib.C21! : rib.C2!)) return;
  if (Math.abs(U31 ? U31Cutoff : U3Cutoff) > Math.abs(C21 ? C21Cutoff : C2Cutoff))
    throw new DraftError(tooFarFromZero('Upper corner', 'top cutoff'), U31 ? 'plateContour.U31Cutoff' : 'plateContour.U3Cutoff');
  throw new DraftError(tooFarFromZero('Upper corner', 'bottom cutoff'), C21 ? 'plateContour.C21Cutoff' : 'plateContour.C2Cutoff');
}

function solveLowerFlat(p: ViolinFamilyParams, rib: RibArcs, s: PlateContourSolve): void {
  let { cornerless, useViolCornerLC, C11DoubleArc, L31DoubleArc } = p.corners!;
  let { C1Cutoff, C11Cutoff, L3Cutoff, L31Cutoff, lowerRounding } = p.plateContour!;
  if (cornerless || useViolCornerLC) return;
  needFields('Lower corner', 'plateContour', { ...(C11DoubleArc ? { C11Cutoff } : { C1Cutoff }), ...(L31DoubleArc ? { L31Cutoff } : { L3Cutoff }), lowerRounding });

  let { C1, C11, L3, L31 } = solveOuterCorners(p, rib, p.body.overhang + p.body.rib);
  Object.assign(s.corners, { C1, C11, L3, L31 });
  if (!isFlatCrossed(C11 ?? C1!, C11 ? rib.C11! : rib.C1!, L31 ?? L3!, L31 ? rib.L31! : rib.L3!)) return;
  if (Math.abs(C11 ? C11Cutoff : C1Cutoff) > Math.abs(L31 ? L31Cutoff : L3Cutoff))
    throw new DraftError(tooFarFromZero('Lower corner', 'top cutoff'), C11 ? 'plateContour.C11Cutoff' : 'plateContour.C1Cutoff');
  throw new DraftError(tooFarFromZero('Lower corner', 'bottom cutoff'), L31 ? 'plateContour.L31Cutoff' : 'plateContour.L3Cutoff');
}

function solveTop(p: ViolinFamilyParams, rib: RibArcs, s: PlateContourSolve): void {
  let inset = p.body.overhang + p.body.rib;
  // moved out by the inset, a small V0 turns back before it reaches the neck's top face
  if (p.bouts!.useViolNeck && !calcViolNeckCap(rib.V0!, inset)) throw new DraftError(tooSmall('Main bouts', 'V0 radius'), 'bouts.viol.V0R');
  // C0 moves in toward its own centre, so on a cornerless body a small one is used up before the edge
  if (p.corners!.cornerless && rib.C0.r <= inset) throw new DraftError(tooSmall('Center bout', 'C0 radius', inset), 'bouts.C0R');
  let top = defineOuterPath(p, rib, inset, false, true);
  s.top = top.path;
  s.topPieces = top.pieces;
}

function solveBack(p: ViolinFamilyParams, rib: RibArcs, s: PlateContourSolve): void {
  let { width, height } = p.plateContour!.button;
  let inset = p.body.overhang + p.body.rib;
  needFields('Button', 'plateContour.button', { width, height });
  if (height < 0) throw new DraftError(needsZeroOrMore('Button', 'height'), 'plateContour.button.height');
  if (!(width > 0)) throw new DraftError(needsAboveZero('Button', 'width'), 'plateContour.button.width');
  // the button stands on U0, so it can be no wider than U0 runs. On a viol neck it stops at the face's ends
  let widest = 2 * pointOnCircle(offsetArcRadius(rib.U0, inset), rib.U0.end).x;
  if (width > widest && !p.bouts!.useViolNeck) throw new DraftError(tooLarge('Button', 'width', widest), 'plateContour.button.width');

  let back = defineOuterPath(p, rib, inset, true, true);
  s.back = back.path;
  s.backPieces = back.pieces;
  s.button = back.button;
}

function solvePurfling(p: ViolinFamilyParams, rib: RibArcs, s: PlateContourSolve): void {
  let { purflingOffset, purflingChannelDepth } = p.plateContour!;
  let neckPurflingRadius = calcNeckPurflingRadius(p, rib);
  needFields('Purfling', 'plateContour', { purflingOffset, purflingChannelDepth, ...(p.bouts!.useViolNeck ? { neckPurflingRadius } : {}) });
  if (!(purflingOffset > 0)) throw new DraftError(needsAboveZero('Purfling', 'offset'), 'plateContour.purflingOffset');
  if (!(purflingChannelDepth > 0)) throw new DraftError(needsAboveZero('Purfling', 'width'), 'plateContour.purflingChannelDepth');

  // both lines are measured off the ribs, out when positive
  let inset = p.body.overhang + p.body.rib;
  let inner = inset - purflingOffset;
  let outer = inner + purflingChannelDepth;
  // in past half the waist, the two sides would run over each other. An inverted corner's arc shrinks to nothing first
  let deepest = rib.C0.x - rib.C0.r;
  if (calcCornerTurn(rib.C2, rib.C0) === 1) deepest = Math.min(deepest, rib.C2!.r);
  if (calcCornerTurn(rib.C1, rib.C0) === 1) deepest = Math.min(deepest, rib.C1!.r);
  // with no corner to cut them short, U2 and L2 can shrink to nothing first
  if (p.corners!.cornerless) deepest = Math.min(deepest, rib.U2!.r, rib.L2!.r);
  if (-inner >= deepest) throw new DraftError(tooLarge('Purfling', 'offset', inset + deepest), 'plateContour.purflingOffset');
  // out past the ribs, the corner arcs draw apart until they no longer meet
  if (outer > inset || (outer > 0 && !solveOffsetArcs(p, rib, outer, 'meet').corners)) {
    if (inner < 0 && purflingChannelDepth > purflingOffset / 2) throw new DraftError(tooLarge('Purfling', 'width'), 'plateContour.purflingChannelDepth');
    throw new DraftError(tooSmall('Purfling', 'offset'), 'plateContour.purflingOffset');
  }

  let range = calcNeckPurflingRange(p, rib);
  if (range && range.max <= 0) throw new DraftError(tooLarge('Purfling', 'offset'), 'plateContour.purflingOffset');
  if (range && range.min > range.max) throw new DraftError(tooSmall('Main bouts', 'V0 radius'), 'bouts.viol.V0R');
  if (range && neckPurflingRadius! < range.min) throw new DraftError(tooSmall('Purfling', 'neck radius', range.min), 'plateContour.neckPurflingRadius');
  if (range && neckPurflingRadius! > range.max) throw new DraftError(tooLarge('Purfling', 'neck radius', range.max), 'plateContour.neckPurflingRadius');

  let purfling = definePurflingPath(p, rib, inner, neckPurflingRadius);
  let outerPurfling = definePurflingPath(p, rib, outer, neckPurflingRadius);
  if (!purfling || !outerPurfling) throw new DraftError(tooLarge('Purfling', 'offset'), 'plateContour.purflingOffset');
  s.purfling = purfling;
  s.outerPurfling = outerPurfling;
}

// the plates as held on the params, solved first if an edit has cleared them
export function solvedPlateContour(p: ViolinFamilyParams): PlateContourSolve | null {
  updateSolved(p);
  let held = p.solved!.plateContour;
  if (held.solve === undefined) held.solve = solvePlateContour(p);
  return held.solve;
}

export type OuterCorners = Partial<Record<OuterCornerKey, Arc>>;

function solveCutoffArc(arc: Arc, offset: number, cutoff: number): Arc {
  let out = offsetArcRadius(arc, offset);
  let dir = Math.sign(signedRadianDelta(arc.end - arc.start)) || 1;
  out.end = arc.end + dir * cutoff * TURN.degree;
  return out;
}

// the corner arcs at the plate edge with their cutoffs: each runs on past the rib outline's corner
// by its cutoff along its own direction of travel, so an inverted corner's follows it round. A
// compound corner's first arc is the plain offset and its second takes the cutoff. A viol corner
// has none: its flank and C arc are cut where they meet
function solveOuterCorners(p: ViolinFamilyParams, rib: RibArcs, inset: number): OuterCorners {
  let pc = p.plateContour!;
  let k = p.corners!;
  let C2Sign = calcCornerTurn(rib.C2, rib.C0);
  let C1Sign = calcCornerTurn(rib.C1, rib.C0);
  let outer: OuterCorners = {};

  if (!k.useViolCornerUC) {
    outer.U3 = k.U31DoubleArc ? offsetArcRadius(rib.U3!, -inset) : solveCutoffArc(rib.U3!, -inset, pc.U3Cutoff);
    if (k.U31DoubleArc) outer.U31 = solveCutoffArc(rib.U31!, -inset, pc.U31Cutoff);
    outer.C2 = k.C21DoubleArc ? offsetArcRadius(rib.C2!, C2Sign * inset) : solveCutoffArc(rib.C2!, C2Sign * inset, pc.C2Cutoff);
    if (k.C21DoubleArc) outer.C21 = solveCutoffArc(rib.C21!, C2Sign * inset, pc.C21Cutoff);
  }
  if (!k.useViolCornerLC) {
    outer.C1 = k.C11DoubleArc ? offsetArcRadius(rib.C1!, C1Sign * inset) : solveCutoffArc(rib.C1!, C1Sign * inset, pc.C1Cutoff);
    if (k.C11DoubleArc) outer.C11 = solveCutoffArc(rib.C11!, C1Sign * inset, pc.C11Cutoff);
    outer.L3 = k.L31DoubleArc ? offsetArcRadius(rib.L3!, -inset) : solveCutoffArc(rib.L3!, -inset, pc.L3Cutoff);
    if (k.L31DoubleArc) outer.L31 = solveCutoffArc(rib.L31!, -inset, pc.L31Cutoff);
  }
  return outer;
}

// Given a scaled corner arc and the cutoff line defined by two full-inset endpoints,
// returns the angle at which the scaled arc intersects that line.
// Picks the intersection closest to refPt (i.e. the full-inset endpoint for that arc).
// Falls back to `fallback` if no intersection exists.
function calcCutoffEndAtOffset(scaledArc: Arc, cutPt1: Pt, cutPt2: Pt, refPt: Pt, fallback: number): number {
  const ints = lineCircleIntersection(lineFromTwoPoints(cutPt1, cutPt2), scaledArc);
  if (ints.length === 0) return fallback;
  const best = ints.sort((a, b) => dist(a, refPt) - dist(b, refPt))[0];
  return angleFromCenter(scaledArc, best);
}

// the flat across a corner, moved in from the plate edge by `delta`, parallel to itself
function calcInsetCutoffLine(pt1: Pt, pt2: Pt, delta: number, interior: Pt): { p1: Pt; p2: Pt } {
  const dx = pt2.x - pt1.x;
  const dy = pt2.y - pt1.y;
  const len = Math.sqrt(dx * dx + dy * dy);
  const nx = -dy / len;
  const ny = dx / len;
  const sign = (interior.x - pt1.x) * nx + (interior.y - pt1.y) * ny >= 0 ? -1 : 1;
  return {
    p1: { x: pt1.x + sign * delta * nx, y: pt1.y + sign * delta * ny },
    p2: { x: pt2.x + sign * delta * nx, y: pt2.y + sign * delta * ny },
  };
}

// where two corner arcs meet once offset. Their centres stay where they were, so the meeting stays
// on the rib corner's side of the line through them
function calcCornerMeeting(tip: Arc, side: Arc, ribCorner: Pt): Pt | null {
  let centers = subVec(side, tip);
  let ribSide = cross(centers, subVec(ribCorner, tip));
  let hits = circleCircleIntersections(tip, side);
  return hits.find(q => cross(centers, subVec(q, tip)) * ribSide > 0) ?? hits[0] ?? null;
}

// moved in far enough, an arc is cut before it begins, and there is none of it left
function isUsedUp(arc: Arc, at: Pt): boolean {
  return signedRadianDelta(angleFromCenter(arc, at) - arc.start) * signedArcSweep(arc) <= 0;
}

// trims a corner's two sides to where they meet, each given in order out to the tip. Moved in, a
// short last arc can be used up, and the one before it meets instead
function meetCornerArcs(tips: Arc[], sides: Arc[], ribCorner: Pt, movedIn: boolean): boolean {
  let at = calcCornerMeeting(tips.at(-1)!, sides.at(-1)!, ribCorner);
  if (at && movedIn && tips.length > 1 && isUsedUp(tips.at(-1)!, at)) {
    tips.pop();
    at = calcCornerMeeting(tips.at(-1)!, sides.at(-1)!, ribCorner);
  }
  while (at && movedIn && sides.length > 1 && isUsedUp(sides.at(-1)!, at)) {
    sides.pop();
    at = calcCornerMeeting(tips.at(-1)!, sides.at(-1)!, ribCorner);
  }
  if (!at || (movedIn && (isUsedUp(tips.at(-1)!, at) || isUsedUp(sides.at(-1)!, at)))) return false;
  tips.at(-1)!.end = angleFromCenter(tips.at(-1)!, at);
  sides.at(-1)!.end = angleFromCenter(sides.at(-1)!, at);
  return true;
}

// the rib corner is its tip, except where the arcs are so nearly in line that they cross on the way there
function calcRibCorner(tip: Arc, side: Arc, ribTip: Pt): Pt {
  return circleCircleIntersections(tip, side).find(q =>
    dist(q, ribTip) > 1e-3 && angleOnDrawnArc(tip, angleFromCenter(tip, q)) && angleOnDrawnArc(side, angleFromCenter(side, q))) ?? ribTip;
}

// the flat is the line between the two cutoff ends at the plate edge, moved in by `delta`
function cutArcsAtFlat(a: Arc, c: Arc, outerA: Arc, outerC: Arc, delta: number, interior: Pt): [Arc, Arc] {
  let line = calcInsetCutoffLine(pointOnCircle(outerA, outerA.end), pointOnCircle(outerC, outerC.end), delta, interior);
  a.end = calcCutoffEndAtOffset(a, line.p1, line.p2, line.p1, outerA.end);
  c.end = calcCutoffEndAtOffset(c, line.p1, line.p2, line.p2, outerC.end);
  return [a, c];
}

// how the corner arcs finish: left off for a line that makes its own way round the corner, pure
// offsets meeting at a new tip as the purfling runs, or cut across the flat at the plate edge. A
// viol corner has no flat, so its flank and C arc meet either way
export type CornerFinish = 'none' | 'meet' | 'flat';

export type OffsetArcs = { bouts: Arc[]; corners: Arc[] | null; upperFlat: [Arc, Arc] | null; lowerFlat: [Arc, Arc] | null };

// the rib outline's arcs stood off by `offset` (out when positive), one side of the centreline.
// `corners` comes back null when they're left off, or when an offset is too far in for a corner's arcs
// to meet; a cornerless body's are empty, its bouts running straight into C0. C0 alone can
// take its own offset, for a channel that narrows through the waist. `neckStart` is where V0 leaves
// a purfling arc turned across the neck, in place of the neck's top face
export function solveOffsetArcs(p: ViolinFamilyParams, rib: RibArcs, offset: number, finish: CornerFinish, centerOffset = offset, neckStart?: number): OffsetArcs {
  let k = p.corners!;
  let b = p.bouts!;
  let bouts: Arc[] = [];
  // an arc offset past its own centre has nothing left for the bouts to run into
  if (k.cornerless && [rib.U2!.r + offset, rib.L2!.r + offset, rib.C0.r - centerOffset].some(r => r <= 0)) return { bouts, corners: null, upperFlat: null, lowerFlat: null };

  // a viol corner's flank (L4/U4) is itself the arc that reaches the corner tip,
  // so the corner arcs below carry it trimmed to the new intersection.
  // don't add it here as well — the untrimmed copy runs past the corner.
  bouts.push(offsetArcRadius(rib.L0, offset), offsetArcRadius(rib.L1, offset));
  if (k.cornerless || !k.useViolCornerLC) bouts.push(offsetArcRadius(rib.L2!, offset));
  let C0 = offsetArcRadius(rib.C0, -centerOffset);
  bouts.push(C0);
  if (k.cornerless || !k.useViolCornerUC) bouts.push(offsetArcRadius(rib.U2!, offset));
  bouts.push(offsetArcRadius(rib.U1, offset));
  bouts.push(offsetArcRadius(rib.U0, offset));
  if (b.useViolNeck && rib.V0) {
    let cap = neckStart === undefined ? calcViolNeckCap(rib.V0, offset) : null;
    let V0off = offsetArcRadius(rib.V0, -offset);
    if (neckStart !== undefined) V0off.start = neckStart;
    else if (cap) V0off.start = cap.v0Start;
    bouts.push(V0off);
  }

  let none: OffsetArcs = { bouts, corners: null, upperFlat: null, lowerFlat: null };
  if (finish === 'none') return none;
  if (k.cornerless) return { ...none, corners: [] };

  let C2Sign = calcCornerTurn(rib.C2, rib.C0);
  let C1Sign = calcCornerTurn(rib.C1, rib.C0);
  let U3Offset = k.useViolCornerUC ? null : offsetArcRadius(rib.U3!, -offset);
  let U31Offset = !k.useViolCornerUC && k.U31DoubleArc ? offsetArcRadius(rib.U31!, -offset) : null;
  let C2Offset = offsetArcRadius(rib.C2!, C2Sign * offset);
  let C21Offset = !k.useViolCornerUC && k.C21DoubleArc ? offsetArcRadius(rib.C21!, C2Sign * offset) : null;
  let L3Offset = k.useViolCornerLC ? null : offsetArcRadius(rib.L3!, -offset);
  let L31Offset = !k.useViolCornerLC && k.L31DoubleArc ? offsetArcRadius(rib.L31!, -offset) : null;
  let C1Offset = offsetArcRadius(rib.C1!, C1Sign * offset);
  let C11Offset = !k.useViolCornerLC && k.C11DoubleArc ? offsetArcRadius(rib.C11!, C1Sign * offset) : null;

  let U4Offset = k.useViolCornerUC ? offsetArcRadius(rib.U4!, offset) : null;
  let L4Offset = k.useViolCornerLC ? offsetArcRadius(rib.L4!, offset) : null;

  // a compound corner's first arc keeps its own end; only the arc that reaches the tip or flat is
  // cut. A viol flank meets C2 itself, even under a compound C corner
  let upperTip = U4Offset ?? U31Offset ?? U3Offset!;
  let upperSide = C21Offset ?? C2Offset;
  let lowerTip = L4Offset ?? L31Offset ?? L3Offset!;
  let lowerSide = C11Offset ?? C1Offset;

  // an offset past a corner arc's own radius has eaten that corner: the circles still cross on
  // paper, but there is no arc left to run
  if (finish === 'meet' && [upperTip, upperSide, lowerTip, lowerSide].some(arc => arc.r <= 0)) return none;

  let inset = p.body.overhang + p.body.rib;
  let outer = finish === 'flat' ? solveOuterCorners(p, rib, inset) : null;

  let upperFlat: [Arc, Arc] | null = null;
  let lowerFlat: [Arc, Arc] | null = null;
  // the C bout's side of each corner, from C0 out to the tip. A viol flank meets C2 itself, even under a compound C corner
  let upperTips = [U4Offset ?? U3Offset!, U31Offset].filter(arc => arc !== null);
  let lowerTips = [L4Offset ?? L3Offset!, L31Offset].filter(arc => arc !== null);
  let upperSides = [arcFromCircle(C0, C0.end, C0.start), C2Offset, C21Offset].filter(arc => arc !== null);
  let lowerSides = [arcFromCircle(C0, C0.start, C0.end), C1Offset, C11Offset].filter(arc => arc !== null);

  if (outer && !U4Offset) upperFlat = cutArcsAtFlat(upperTip, upperSide, outer.U31 ?? outer.U3!, outer.C21 ?? outer.C2!, inset - offset, rib.C0);
  else {
    let ribCorner = U4Offset ? k.UCr : calcRibCorner(U31Offset ? rib.U31! : rib.U3!, C21Offset ? rib.C21! : rib.C2!, k.UCr);
    if (!meetCornerArcs(upperTips, upperSides, ribCorner, offset < 0)) return none;
    C0.start = upperSides[0].end;
  }
  if (outer && !L4Offset) lowerFlat = cutArcsAtFlat(lowerSide, lowerTip, outer.C11 ?? outer.C1!, outer.L31 ?? outer.L3!, inset - offset, rib.C0);
  else {
    let ribCorner = L4Offset ? k.LCr : calcRibCorner(L31Offset ? rib.L31! : rib.L3!, C11Offset ? rib.C11! : rib.C1!, k.LCr);
    if (!meetCornerArcs(lowerTips, lowerSides, ribCorner, offset < 0)) return none;
    C0.end = lowerSides[0].end;
  }

  let corners = [...upperTips, ...upperSides.slice(1)];
  corners.push(...(L4Offset ? [...lowerTips, ...lowerSides.slice(1)] : [...lowerSides.slice(1), ...lowerTips]));
  return { bouts, corners, upperFlat, lowerFlat };
}

function defineButton(b: ButtonParams, topY: number, U0: Arc | null): { paths: string[]; lines: [Pt, Pt][]; leaves: Pt; cap: Arc } | null {
  if (b.height <= 0) return null;
  let circle: Circle = { x: 0, y: topY + b.height - b.width / 2, r: b.width / 2 };

  let hits = U0 ? circleCircleIntersections(circle, U0) : lineCircleIntersection(lineFromTwoPoints(new Pt(0, topY), new Pt(1, topY)), circle);
  let hit = hits.find(h => h.x > 0 && h.y > circle.y);
  if (hit) {
    let from = angleFromCenter(circle, hit);
    let cap = arcFromCircle(circle, from, TURN.half - from);
    if (U0) U0.start = angleFromCenter(U0, hit);
    return { leaves: hit, cap, lines: [], paths: [pathFromArc(cap)] };
  }

  let foot = U0
    ? lineCircleIntersection(lineFromTwoPoints(new Pt(circle.r, topY), new Pt(circle.r, 0)), U0).sort((a, c) => a.y - c.y).pop()
    : new Pt(circle.r, topY);
  if (!foot || foot.y > circle.y) return null;
  let shoulder = new Pt(circle.r, circle.y);
  let cap = arcFromCircle(circle, 0, TURN.half);
  if (U0) U0.start = angleFromCenter(U0, foot);
  let lines: [Pt, Pt][] = [[foot, shoulder], [flipPointAboutY(foot), flipPointAboutY(shoulder)]];
  return { leaves: foot, cap, lines, paths: [...lines.map(([a, c]) => pathFromLine(a, c)), pathFromArc(cap)] };
}

// the straight across a viol neck's top face, `d` in from the rib outline, or null without one
export function calcViolNeckFace(p: ViolinFamilyParams, rib: RibArcs, d: number): [Pt, Pt] | null {
  const cap = p.bouts!.useViolNeck && rib.V0 ? calcViolNeckCap(rib.V0, d) : null;
  return cap ? [new Pt(cap.topX, cap.topY), new Pt(-cap.topX, cap.topY)] : null;
}

// the radii a viol neck's purfling arc can take, on the inner line. It stands on the centreline
// touching the purfling's run down V0 both sides; a larger radius touches lower and flattens. The
// least is the arc whose crown just meets the line across the neck's top face, the most the one
// touching V0 at its end, past which it would have to land on U0
export function calcNeckPurflingRange(p: ViolinFamilyParams, rib: RibArcs): { min: number; max: number } | null {
  if (!p.bouts!.useViolNeck || !rib.V0) return null;
  let V0 = rib.V0;
  let o = p.body.overhang + p.body.rib - p.plateContour!.purflingOffset;
  let Rp = V0.r - o;
  let a = V0.y - (pointOnCircle(V0, V0.start).y + o);
  let min = (V0.x * V0.x + a * a - Rp * Rp) / (2 * (Rp - a));
  let max = Math.cos(V0.end) < 0 ? -V0.x / Math.cos(V0.end) - Rp : Infinity;
  return { min, max };
}

// the inner line's radius as set, or as the seed would set it where the panel hasn't been opened
// since the viol neck went on: the least radius, rounded up
export function calcNeckPurflingRadius(p: ViolinFamilyParams, rib: RibArcs): number | null {
  let range = calcNeckPurflingRange(p, rib);
  if (!range) return null;
  // a cleared field is null, and stays so for the blank check
  let r = p.plateContour!.neckPurflingRadius;
  return r === undefined ? Math.min(Math.ceil(range.min), range.max) : r;
}

// the purfling arc across a viol neck, for the line `arcOffset` off the rib outline. Every line
// following it, purfling or fluting, shares the inner purfling line's centre, so each stays tangent
// to its own offset of V0. A line further in than that centre has no arc left: its two V0 offsets
// meet on the centreline, as an arc offset past its radius does. Null where V0 can't take it
export function solveNeckPurflingArc(p: ViolinFamilyParams, rib: RibArcs, arcOffset: number, r: number): { arc: Arc | null; v0Start: number } | null {
  let V0 = rib.V0!;
  let o = p.body.overhang + p.body.rib - p.plateContour!.purflingOffset;
  let reach = r + V0.r - o;
  if (reach <= V0.x) return null;
  let cy = V0.y - Math.sqrt(reach * reach - V0.x * V0.x);
  let ar = r + arcOffset - o;
  let Rv = V0.r - arcOffset;
  let meet = ar > 0 ? cy : V0.y - Math.sqrt(Rv * Rv - V0.x * V0.x);
  let v0Start = normalizeRadians(Math.atan2(meet - V0.y, -V0.x));
  if (v0Start >= normalizeRadians(V0.end)) return null;
  let arc = ar > 0 ? arcFromCircle({ x: 0, y: cy, r: ar }, v0Start - TURN.half, TURN.full - v0Start) : null;
  return { arc, v0Start };
}

// a corner's flat, onto the path and the outline's pieces: rounding > 0 uses a shaped bezier, 0 a
// straight line
function pushCornerConnector(paths: string[], pieces: OutlinePieces, a1: Arc, a2: Arc, rounding: number): void {
  let cubic = rounding > 0 ? calcCornerCubic(a1, a2, rounding) : null;
  if (cubic) {
    pieces.cubics.push(cubic);
    paths.push(pathFromCubic(cubic));
    return;
  }
  let flat: [Pt, Pt] = [pointOnCircle(a1, a1.end), pointOnCircle(a2, a2.end)];
  pieces.lines.push(flat);
  paths.push(pathFromLine(flat[0], flat[1]));
}

// the plate's edge as one closed path at `offset` from the rib outline: the bouts' offset arcs, the
// corner arcs cut at their flats with the flat across each, the viol neck's face,
// and on the back the button. `offset` is the inset for the plates; a later panel takes the same
// edge further in with a smaller offset, the flats moving in with it. `rounded` swaps the flats for
// the corners' rounding, on the plate's own edge only: a later panel's edge keeps the flats. Given `neckR`, the purfling's
// inner line radius, a viol neck is crossed on the purfling's arc rather than along its face
export function defineOuterPath(p: ViolinFamilyParams, rib: RibArcs, offset: number, withButton: boolean, rounded: boolean, neckR: number | null = null): { path: string; pieces: OutlinePieces; button: { path: string; cap: Arc } | null } {
  let pc = p.plateContour!;
  let b = p.bouts!;
  const across = neckR !== null ? solveNeckPurflingArc(p, rib, offset, neckR) : null;
  if (neckR !== null && !across) throw new Error('the neck arc does not reach V0');
  let { bouts, corners, upperFlat, lowerFlat } = solveOffsetArcs(p, rib, offset, 'flat', offset, across?.v0Start);
  if (!corners) throw new Error('the corner arcs do not meet');

  // the face runs out to the plate's edge, so a button as wide as the face stands flush with it, and
  // one wider has nothing to stand on
  const neck = !across && b.useViolNeck && rib.V0 ? calcViolNeckCap(rib.V0, offset) : null;
  let bt: ReturnType<typeof defineButton> = null;
  if (withButton && neck) bt = defineButton({ width: Math.min(pc.button.width, 2 * neck.topX), height: pc.button.height }, neck.topY, null);
  // U0 is the last arc pushed when there's no viol neck
  else if (withButton && !b.useViolNeck) bt = defineButton(pc.button, p.body.height, bouts[bouts.length - 1]);

  let arcs = [...bouts, ...bouts.map(arc => flipArcAboutY(arc)), ...corners.flatMap(arc => [arc, flipArcAboutY(arc)])];

  // the path and the pieces it's drawn from, which crossings and distances read exactly
  let paths: string[] = [];
  let pieces: OutlinePieces = { arcs: [], lines: [], cubics: [] };

  if (upperFlat) {
    const [a1, a2] = upperFlat;
    let rounding = rounded ? pc.upperRounding : 0;
    pushCornerConnector(paths, pieces, a1, a2, rounding);
    pushCornerConnector(paths, pieces, flipArcAboutY(a1), flipArcAboutY(a2), rounding);
  }
  if (lowerFlat) {
    const [a1, a2] = lowerFlat;
    let rounding = rounded ? pc.lowerRounding : 0;
    pushCornerConnector(paths, pieces, a1, a2, rounding);
    pushCornerConnector(paths, pieces, flipArcAboutY(a1), flipArcAboutY(a2), rounding);
  }

  pieces.arcs.push(...arcs);
  paths.push(...arcs.map(arc => pathFromArc(arc)));
  // spans the centreline, so it isn't mirrored with the rest
  if (across?.arc) {
    pieces.arcs.push(across.arc);
    paths.push(pathFromArc(across.arc));
  }

  // V0 already came through solveOffsetArcs above, run on to the face; all that is left is the face
  if (neck) {
    const faceEnd = new Pt(neck.topX, neck.topY);
    let face: [Pt, Pt][] = bt
      ? [[faceEnd, bt.leaves], [flipPointAboutY(faceEnd), flipPointAboutY(bt.leaves)]]
      : [[faceEnd, flipPointAboutY(faceEnd)]];
    pieces.lines.push(...face);
    paths.push(...face.map(([a, b]) => pathFromLine(a, b)));
  }
  if (bt) {
    pieces.arcs.push(bt.cap);
    pieces.lines.push(...bt.lines);
  }

  let path = unifyConnectedSvgPaths([...paths, ...(bt?.paths ?? [])]);
  return { path, pieces, button: bt && !neck ? { path: combinePathStrings(bt.paths), cap: bt.cap } : null };
}

// a purfling line: the rib outline at `arcOffset` out (in when negative), its corners pure offsets
// of the corner arcs meeting at a new tip rather than cut across; at 0 the rib outline itself. Null
// once the offset is too far in for a corner's arcs to meet. Given `neckR`, the purfling's inner
// line radius, a viol neck turns across on an arc rather than along its top face
export function definePurflingPath(p: ViolinFamilyParams, rib: RibArcs, arcOffset: number, neckR: number | null = null): string | null {
  const pieces = solvePurflingArcs(p, rib, arcOffset, neckR);
  if (!pieces) return null;
  return unifyConnectedSvgPaths([...pieces.arcs.map(arc => pathFromArc(arc)), ...pieces.lines.map(([a, b]) => pathFromLine(a, b))]);
}

// the pieces definePurflingPath draws: the arcs and their mirrors, then the arc or face across the
// neck. Null where it has no path
export function solvePurflingArcs(p: ViolinFamilyParams, rib: RibArcs, arcOffset: number, neckR: number | null = null): OutlinePieces | null {
  const neck = neckR !== null ? solveNeckPurflingArc(p, rib, arcOffset, neckR) : null;
  if (neckR !== null && !neck) return null;
  const { bouts, corners } = solveOffsetArcs(p, rib, arcOffset, 'meet', arcOffset, neck?.v0Start);
  if (!corners) return null;
  const arcs = [...bouts, ...corners];
  const pieces: OutlinePieces = { arcs: [...arcs, ...arcs.map(arc => flipArcAboutY(arc))], lines: [], cubics: [] };
  const face = neck ? null : calcViolNeckFace(p, rib, arcOffset);
  if (neck?.arc) pieces.arcs.push(neck.arc);
  if (face) pieces.lines.push(face);
  return pieces;
}

// the plates side by side as the sheets show them: the top at the body's place, the back to its
// left with the button, unless `showBack` is off. On this panel the corner arcs, the button and the purfling take their own
// inks over the neutral outlines; grey under a later panel's work
export const renderPlateContour = (
  p: ViolinFamilyParams,
  pc: PlateContourSolve,
  pal: PanelPalette,
  flags: Pick<ViolinFamilyViewFlags, 'showModuleArcs'>,
  currentModule: boolean,
  showBack = true,
) => (g: any, ui: any): void => {
  let dx = -p.body.width * PLATE_LAYOUT_GAP;
  let upper = currentModule ? pal.ink(4) : pal.neutral;
  let lower = currentModule ? pal.ink(2) : pal.neutral;
  let button = currentModule ? pal.ink(0) : pal.neutral;
  let fancy = currentModule && flags.showModuleArcs;

  if (pc.top) renderPath(pc.top, pal.neutral, STROKE_WEIGHT.trace)(g, ui);
  for (let d of [pc.purfling, pc.outerPurfling]) if (d) renderPath(d, pal.neutral, STROKE_WEIGHT.guide)(g, ui);
  if (showBack && pc.back) {
    renderPath(translatePath(pc.back, dx, 0), pal.neutral, STROKE_WEIGHT.trace)(g, ui);
    for (let d of [pc.purfling, pc.outerPurfling]) if (d) renderPath(translatePath(d, dx, 0), pal.neutral, STROKE_WEIGHT.guide)(g, ui);
  }
  if (showBack && pc.button) {
    renderPath(translatePath(pc.button.path, dx, 0), button, STROKE_WEIGHT.trace)(g, ui);
    if (fancy) renderArcFromArcFancy(arcFromCircle({ ...pc.button.cap, x: pc.button.cap.x + dx }, pc.button.cap.start, pc.button.cap.end), button)(g, ui);
  }

  // the corner arcs with their cutoffs, over the top plate's edge, where the fields can see them move
  if (fancy) {
    if (pc.corners.U3) renderMirroredArcFancy(pc.corners.U3, upper)(g, ui);
    if (pc.corners.U31) renderMirroredArcFancy(pc.corners.U31, upper)(g, ui);
    if (pc.corners.C2) renderMirroredArcFancy(pc.corners.C2, upper)(g, ui);
    if (pc.corners.C21) renderMirroredArcFancy(pc.corners.C21, upper)(g, ui);
    if (pc.corners.C1) renderMirroredArcFancy(pc.corners.C1, lower)(g, ui);
    if (pc.corners.C11) renderMirroredArcFancy(pc.corners.C11, lower)(g, ui);
    if (pc.corners.L3) renderMirroredArcFancy(pc.corners.L3, lower)(g, ui);
    if (pc.corners.L31) renderMirroredArcFancy(pc.corners.L31, lower)(g, ui);
  } else if (currentModule) {
    if (pc.corners.U3) renderMirroredArc(pc.corners.U3, upper, STROKE_WEIGHT.trace)(g, ui);
    if (pc.corners.U31) renderMirroredArc(pc.corners.U31, upper, STROKE_WEIGHT.trace)(g, ui);
    if (pc.corners.C2) renderMirroredArc(pc.corners.C2, upper, STROKE_WEIGHT.trace)(g, ui);
    if (pc.corners.C21) renderMirroredArc(pc.corners.C21, upper, STROKE_WEIGHT.trace)(g, ui);
    if (pc.corners.C1) renderMirroredArc(pc.corners.C1, lower, STROKE_WEIGHT.trace)(g, ui);
    if (pc.corners.C11) renderMirroredArc(pc.corners.C11, lower, STROKE_WEIGHT.trace)(g, ui);
    if (pc.corners.L3) renderMirroredArc(pc.corners.L3, lower, STROKE_WEIGHT.trace)(g, ui);
    if (pc.corners.L31) renderMirroredArc(pc.corners.L31, lower, STROKE_WEIGHT.trace)(g, ui);
  }
};

// the button's proportions, read off the params every solve so they can't drift: its width
// against the lower bout, its height against its width
export function calcPlateContourRatios(p: ViolinFamilyParams): Partial<ViolinFamilyRatios> {
  if (!p.plateContour) return {};
  let b = p.plateContour.button;
  return { BWtoLBW: b.width / p.body.width, BHtoBW: b.height / b.width };
}

// whether a corner's edge crosses itself: a cutoff turning its arc the wrong way round, the arcs
// running on across each other, or the flat coming back over one of them
function isFlatCrossed(a: Arc, ribA: Arc, c: Arc, ribC: Arc): boolean {
  if (signedArcSweep(a) * signedArcSweep(ribA) <= 0 || signedArcSweep(c) * signedArcSweep(ribC) <= 0) return true;
  return isArcCrossing(a, c) || isChordOverArc(a, pointOnCircle(c, c.end)) || isChordOverArc(c, pointOnCircle(a, a.end));
}

// whether the straight from an arc's end to a point crosses back over the arc
function isChordOverArc(arc: Arc, to: Pt): boolean {
  let from = pointOnCircle(arc, arc.end);
  let along = unitVec(subVec(to, from));
  let chord = 2 * dot(subVec(arc, from), along);
  return chord > 1e-6 && chord < dist(from, to) && angleOnDrawnArc(arc, angleFromCenter(arc, addVec(from, scaleVec(along, chord))));
}
