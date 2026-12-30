import { Component } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  angleFromCenter, angleOnDrawnArc, flipCircleAboutY, flipPointAboutY, flipRectAboutY, lineCircleIntersection, lineFromPointAndSlope, lineNormal, offsetArcRadius, pointInPolygon, pointOnCircle, signedArcSweep, stepAlong, TURN,
} from '../../../../helpers/math/simpleGeometry';
import { circleCircleIntersections, filletRightAngleCorner, solveTangentCircleAndLine } from '../../../../helpers/math/draftMath';
import { combinePathStrings, pathFromCircle, pathFromRect, pathFromSlot, pathsBounds, samplePathToPolyline, translatePath } from '../../../../helpers/math/pathMath';
import { buildPolylineIndex, distPointToPolylineIndexed, rayPolylineIntersection } from '../../../../helpers/math/vibeMath';
import { differenceFromManyPaths, intersectionFromTwoPaths, mirroredLoop } from '../../../../helpers/math/pathVibes';
import { renderPath, renderRect, renderSolveFailures } from '../../../../helpers/renderFuncs';
import { DraftError, needFields, readFailure, reportFailures } from '../../../../helpers/validators';
import { Arc, arcFromCircle, arcFromCircleAndPoints, Circle, Line, Pt, Rectangle } from '../../../../models/types';
import { MmInchField } from '../../../../shared/mm-inch-field';
import { warn } from '../../../../shared/message-emitter';
import { NumberStepperDirective } from '../../../../shared/number-stepper';
import { STROKE_WEIGHT } from '../../../../theme/palettes';
import { PanelPalette, ThemeService } from '../../../../theme/theme.service';
import { RenderLayer, ViolinFamilyParams, ViolinFamilyToggleKey, ViolinFamilyViewFlags } from '../../violin-family-types';
import { PanelComponentBase } from '../panel-component-base';
import { MouldSolve } from '../../violin-family-solves';
import { familyStandards } from '../../violin-family-seed';
import { solveMainBouts } from '../main-bouts-panel/main-bouts-panel';
import { calcCornerPoints, RibArcs, solvedRibArcs } from '../corners-panel/corners-panel';
import { defineChannelPath } from '../fluting-panel/fluting-panel';
import { definePurflingPath } from '../plate-contour-panel/plate-contour-panel';
import { drawFirst, leftOut, mouldInPieces, needsAboveZero, needsZeroOrMore, tooLarge, tooSmall } from '../../../../docs/messages';
import { IconDirective } from '../../../../icons/icon.directive';

// The inside mould the ribs are bent round: the rib outline with the blocks cut out of it, and the
// clamp box's windows or holes behind them. Panel, then the solve, the blocks' cutting layout and
// the render.

// used to be a user-facing param; in practice one depth suited every instrument, so it's fixed
const MOULD_CHANNEL_DEPTH = 4;
const MOULD_WALL = 1.1;
// the export samples the outline ten times finer than the panel's preview
export const MOULD_EXPORT_STEP = 0.1;
// a notch's relief is cut this much over the bit's radius, and set in from the corner by as much
const RELIEF_EASE = 0.5;

type MouldBlocks = NonNullable<MouldSolve['blocks']>;
type WindowPiece = Arc | [Pt, Pt];

@Component({
  selector: 'app-vf-mould-panel',
  imports: [FormsModule, IconDirective, MmInchField, NumberStepperDirective],
  templateUrl: './mould-panel.html',
  styleUrls: ['../../../../sidebar.css', '../../violin-family.css'],
})
export class MouldPanel extends PanelComponentBase {
  static readonly renderToggles: readonly ViolinFamilyToggleKey[] = ['showBlocks', 'showRibOutline', 'showRibJoin'];
  protected readonly pal = ThemeService.getPalette('classicCremona');

  // the blocks by size class, each corner block padded the same distance out and toward the waist.
  // The neck and end blocks are three times as wide as they are high, half again the Ceruti
  // recipe's, which left too little glue face for the ribs; a viol neck's block spans the neck's
  // root and 2 mm past it each side
  static seed(p: ViolinFamilyParams): void {
    if (p.mould || !p.corners) return;
    let size = familyStandards(p.body.height).blocks;
    let neckWidth = 3 * size.end;
    let V0 = p.bouts!.useViolNeck ? solveMainBouts(p)?.V0 : null;
    if (V0) neckWidth = 2 * Math.abs(pointOnCircle(V0, V0.start).x) + 4;
    p.mould = {
      neckBlock: { width: neckWidth, height: size.end },
      upperCornerBlock: { width: size.width, height: size.height, pad: { x: size.pad, y: -size.pad } },
      lowerCornerBlock: { width: size.width, height: size.height, pad: { x: size.pad, y: size.pad } },
      endBlock: { width: 3 * size.end, height: size.end },
      // Carbide's 1/4", the bit the moulds are cut with
      bitDiameter: 6.35,
      clampBox: 'windows',
      // a wall a little more than the end blocks and the channel behind them
      windowInset: MOULD_WALL * (size.end + MOULD_CHANNEL_DEPTH),
      alignmentHoles: false,
    };
  }

  // what the last draw solved; reportSolveFailures() reads it
  s!: MouldSolve;

  reportSolveFailures(): void {
    reportFailures(this.s.failures, 'Mould');
    if (this.s.inPieces) warn(mouldInPieces(), 'Mould');
  }

  protected buildCanvasLayers(): RenderLayer[] {
    let p = this.params;
    let s = this.s = solveMould(p)!;
    this.shownFailures = s.failures;
    // the fluting channel's corner joins struck on the rib line: the wood the blocks have to fill
    let rib = this.flags.showRibJoin && !p.corners!.cornerless ? solvedRibArcs(p) : null;
    let join = rib ? defineChannelPath(p, rib, p.body.overhang + p.body.rib, p.body.overhang + p.body.rib).path : null;
    return [
      renderMould(s, this.pal, this.flags),
      ...(join ? [renderPath(join, this.pal.ink(2), STROKE_WEIGHT.guide)] : []),
      renderSolveFailures(s.failures, this.pal.alert),
    ];
  }
}

// a later panel reads the mould by calling this; it returns and never writes to the params. `step`
// is how finely the outline is sampled where the blocks cut it
export function solveMould(p: ViolinFamilyParams, step = 1): MouldSolve | null {
  if (!p.mould || !p.corners || !p.bouts) return null;
  let s: MouldSolve = { blocks: null, ribOutline: null, outline: null, notchOutline: null, inPieces: false, reliefs: [], clampBox: [], alignmentHoles: [], failures: [] };
  let { clampBox, windowInset, alignmentHoles } = p.mould;

  let rib = solvedRibArcs(p);
  if (!rib) {
    s.failures.push(readFailure(new DraftError(drawFirst('Mould', 'bouts and corners'), 'corners'), 'Mould'));
    return s;
  }
  s.ribOutline = definePurflingPath(p, rib, 0)!;

  let neck: Rectangle | null = null;
  let upperCorner: Rectangle | null = null;
  let lowerCorner: Rectangle | null = null;
  let end: Rectangle | null = null;
  try { neck = solveNeckBlock(p, rib); } catch (e) { s.failures.push(readFailure(e, 'Neck block')); }
  let { cornerless } = p.corners;
  if (!cornerless) {
    try { upperCorner = solveUpperCornerBlock(p); } catch (e) { s.failures.push(readFailure(e, 'Upper corner blocks')); }
    try { lowerCorner = solveLowerCornerBlock(p); } catch (e) { s.failures.push(readFailure(e, 'Lower corner blocks')); }
  }
  try { end = solveEndBlock(p); } catch (e) { s.failures.push(readFailure(e, 'End block')); }
  if (!neck || !end || (!cornerless && (!upperCorner || !lowerCorner))) return s;
  let b = s.blocks = { neck, upperCorner, lowerCorner, end };

  try { solveOutline(p, b, s, step); } catch (e) { s.failures.push(readFailure(e, 'Mould')); }
  if (!s.outline) return s;

  if (clampBox === 'windows' && !(windowInset > 0)) {
    s.failures.push(readFailure(new DraftError(needsAboveZero('Clamp box', 'window inset'), 'mould.windowInset'), 'Clamp box'));
  }
  else if (clampBox === 'windows') {
    let solveUpper = p.bouts.useViolNeck ? solveUpperViolWindow : solveUpperWindow;
    try { s.clampBox.push(solveUpper(p, rib, b)); } catch (e) { s.failures.push(readFailure(e, 'Upper window')); }
    let solveCenter = cornerless ? solveCornerlessCenterWindow : solveCenterWindow;
    try { s.clampBox.push(solveCenter(p, rib, b)); } catch (e) { s.failures.push(readFailure(e, 'Center window')); }
    try { s.clampBox.push(solveLowerWindow(p, rib, b)); } catch (e) { s.failures.push(readFailure(e, 'Lower window')); }
  }
  if (clampBox === 'holes') {
    try { s.clampBox.push(solveNeckSlot(p, b, s)); } catch (e) { s.failures.push(readFailure(e, 'Neck slot')); }
    if (b.upperCorner) try { s.clampBox.push(...solveUpperCornerHoles(b.upperCorner, s)); } catch (e) { s.failures.push(readFailure(e, 'Upper corner holes')); }
    if (b.lowerCorner) try { s.clampBox.push(...solveLowerCornerHoles(b.lowerCorner, s)); } catch (e) { s.failures.push(readFailure(e, 'Lower corner holes')); }
    try { s.clampBox.push(solveEndSlot(p, b, s)); } catch (e) { s.failures.push(readFailure(e, 'End slot')); }
  }
  if (alignmentHoles) try { s.alignmentHoles = solveAlignmentHoles(p, b, s); } catch (e) { s.failures.push(readFailure(e, 'Alignment holes')); }
  return s;
}

// the blocks stand inside the ribs. The neck and end blocks run bottom left to top right; a corner
// block runs from its outer corner, out past the tip, in to the notch's inner corner
function solveNeckBlock(p: ViolinFamilyParams, rib: RibArcs): Rectangle {
  let { width, height } = p.mould!.neckBlock;
  needFields('Neck block', 'mould.neckBlock', { width, height });
  if (!(width > 0)) throw new DraftError(needsAboveZero('Neck block', 'width'), 'mould.neckBlock.width');
  if (!(height > 0)) throw new DraftError(needsAboveZero('Neck block', 'height'), 'mould.neckBlock.height');

  // a viol neck's block hangs from the neck's join rather than the outline's end
  let top = p.bouts!.useViolNeck ? pointOnCircle(rib.V0!, rib.V0!.start).y : p.body.height - p.body.overhang - p.body.rib;
  return new Rectangle(new Pt(-width / 2, top - height), new Pt(width / 2, top));
}

function solveUpperCornerBlock(p: ViolinFamilyParams): Rectangle {
  let { width, height, pad } = p.mould!.upperCornerBlock;
  let { UCr } = p.corners!;
  needFields('Upper corner blocks', 'mould.upperCornerBlock', { width, height });
  needFields('Upper corner blocks', 'mould.upperCornerBlock.pad', { x: pad.x, y: pad.y });
  if (!(width > 0)) throw new DraftError(needsAboveZero('Upper corner blocks', 'width'), 'mould.upperCornerBlock.width');
  if (!(height > 0)) throw new DraftError(needsAboveZero('Upper corner blocks', 'height'), 'mould.upperCornerBlock.height');

  let outer = new Pt(UCr.x + pad.x, UCr.y + pad.y);
  return new Rectangle(outer, new Pt(outer.x - width, outer.y + height));
}

function solveLowerCornerBlock(p: ViolinFamilyParams): Rectangle {
  let { width, height, pad } = p.mould!.lowerCornerBlock;
  let { LCr } = p.corners!;
  needFields('Lower corner blocks', 'mould.lowerCornerBlock', { width, height });
  needFields('Lower corner blocks', 'mould.lowerCornerBlock.pad', { x: pad.x, y: pad.y });
  if (!(width > 0)) throw new DraftError(needsAboveZero('Lower corner blocks', 'width'), 'mould.lowerCornerBlock.width');
  if (!(height > 0)) throw new DraftError(needsAboveZero('Lower corner blocks', 'height'), 'mould.lowerCornerBlock.height');

  let outer = new Pt(LCr.x + pad.x, LCr.y + pad.y);
  return new Rectangle(outer, new Pt(outer.x - width, outer.y - height));
}

function solveEndBlock(p: ViolinFamilyParams): Rectangle {
  let { width, height } = p.mould!.endBlock;
  needFields('End block', 'mould.endBlock', { width, height });
  if (!(width > 0)) throw new DraftError(needsAboveZero('End block', 'width'), 'mould.endBlock.width');
  if (!(height > 0)) throw new DraftError(needsAboveZero('End block', 'height'), 'mould.endBlock.height');

  let bottom = p.body.overhang + p.body.rib;
  return new Rectangle(new Pt(-width / 2, bottom), new Pt(width / 2, bottom + height));
}

// the rib outline with its blocks cut out of it, and each notch's inner corners eased for the bit
function solveOutline(p: ViolinFamilyParams, b: MouldBlocks, s: MouldSolve, step: number): void {
  let { bitDiameter } = p.mould!;
  needFields('Mould', 'mould', { bitDiameter });
  if (bitDiameter < 0) throw new DraftError(needsZeroOrMore('Mould', 'bit diameter'), 'mould.bitDiameter');

  let upperLeft = b.upperCorner && flipRectAboutY(b.upperCorner);
  let lowerLeft = b.lowerCorner && flipRectAboutY(b.lowerCorner);
  let notches = [b.neck, b.upperCorner, upperLeft, b.lowerCorner, lowerLeft, b.end].filter(block => block !== null).map(pathFromRect);
  s.notchOutline = differenceFromManyPaths(s.ribOutline!, notches, step);

  // a round bit can't cut a square inside corner, so a circle its size, a little over, is set back
  // along the corner's diagonal and reaches just past it
  if (bitDiameter > 0) {
    let d = Math.SQRT1_2;
    let reach = RELIEF_EASE * Math.SQRT2;
    s.reliefs = [
      { corner: b.neck.Pt1, inward: new Pt(d, d), reach },
      { corner: new Pt(b.neck.Pt2.x, b.neck.Pt1.y), inward: new Pt(-d, d), reach },
      ...(b.upperCorner && upperLeft ? [{ corner: b.upperCorner.Pt2, inward: new Pt(d, -d), reach }, { corner: upperLeft.Pt2, inward: new Pt(-d, -d), reach }] : []),
      ...(b.lowerCorner && lowerLeft ? [{ corner: b.lowerCorner.Pt2, inward: new Pt(d, d), reach }, { corner: lowerLeft.Pt2, inward: new Pt(-d, d), reach }] : []),
      { corner: new Pt(b.end.Pt1.x, b.end.Pt2.y), inward: new Pt(d, -d), reach },
      { corner: b.end.Pt2, inward: new Pt(-d, -d), reach },
    ];
    let r = bitDiameter / 2 + RELIEF_EASE;
    let circles = s.reliefs.map(({ corner, inward }) => pathFromCircle({ ...stepAlong(corner, inward, r - reach), r }));
    s.outline = differenceFromManyPaths(s.ribOutline!, [...notches, ...circles], step);
  }
  else s.outline = s.notchOutline;

  s.inPieces = (s.outline.match(/M/g) ?? []).length > 1;
}

// The clamp box is three closed windows rather than free chords: flanks ride the inset bout arcs,
// and the horizontal faces sit a fixed web back from every block face, so blocks always keep solid
// material behind them and the beams between windows contain the corner blocks. The web is half the
// window inset, and is also the radius every corner is rounded to, comfortably above any sane bit.
// A cornerless body keeps both beams for stiffness, a web thick, each centred where the inset line
// passes from the bout to the C bout.

function calcUpperBeamY(p: ViolinFamilyParams, rib: RibArcs): number {
  return pointOnCircle({ ...rib.U2!, r: rib.U2!.r - p.mould!.windowInset }, rib.U2!.end).y;
}

function calcLowerBeamY(p: ViolinFamilyParams, rib: RibArcs): number {
  return pointOnCircle({ ...rib.L2!, r: rib.L2!.r - p.mould!.windowInset }, rib.L2!.end).y;
}

// the upper window's bottom: a face a web over the corner blocks, or up where the inset flank itself
// stops, and the round and flank that carry it up to U1
function calcUpperWindowFoot(p: ViolinFamilyParams, rib: RibArcs, b: MouldBlocks) {
  let { windowInset } = p.mould!;
  let web = windowInset / 2;
  // blocks that reach each other leave nothing between them, whatever the inset
  if (b.upperCorner && b.neck.Pt1.y <= b.upperCorner.Pt2.y) {
    if (b.neck.height! > b.upperCorner.height!) throw new DraftError(leftOut('Clamp box', 'upper window', false, 'neck block height'), 'mould.neckBlock.height');
    throw new DraftError(leftOut('Clamp box', 'upper window', false, 'upper corner block height'), 'mould.upperCornerBlock.height');
  }
  // the window's top rounds into U1, so it needs the block to stop short of U1's end
  if (b.neck.Pt1.y <= pointOnCircle(rib.U1, rib.U1.end).y) throw new DraftError(leftOut('Clamp box', 'upper window', false, 'neck block height'), 'mould.neckBlock.height');

  // below U1 the flank is U2, or a viol corner's U4, which curves out from the body when its tip flares
  let outer = b.upperCorner && p.corners!.useViolCornerUC ? rib.U4! : rib.U2!;
  let flares = signedArcSweep(outer) > 0;
  if (rib.U1.r <= windowInset || (!flares && outer.r <= windowInset)) throw new DraftError(tooLarge('Clamp box', 'window inset'), 'mould.windowInset');
  let U1 = offsetArcRadius(rib.U1, -windowInset);
  let flank = offsetArcRadius(outer, flares ? windowInset : -windowInset);

  let y = b.upperCorner ? Math.max(b.upperCorner.Pt2.y + web, pointOnCircle(flank, flank.end).y) : calcUpperBeamY(p, rib) + web / 2;
  let face = lineFromPointAndSlope(new Pt(0, y), 0);
  let round = calcWindowRound(face, flank, web, !flares, -1, pointOnCircle(flank, flank.end));
  if (round && angleOnDrawnArc(flank, round.angle)) return { y, flat: round.flat, U1, pieces: [arcFromCircle(flank, flank.start, round.angle), round.arc] };

  // a viol neck drops the bout's widest point, so the face's round can land above the flank, on U1
  round = calcWindowRound(face, U1, web, true, -1, pointOnCircle(U1, U1.end));
  if (!round || !angleOnDrawnArc(U1, round.angle)) throw new DraftError(leftOut('Clamp box', 'upper window', false, 'window inset'), 'mould.windowInset');
  return { y, flat: round.flat, U1: arcFromCircle(U1, U1.start, round.angle), pieces: [round.arc] };
}

function solveUpperWindow(p: ViolinFamilyParams, rib: RibArcs, b: MouldBlocks): string {
  let { windowInset, neckBlock } = p.mould!;
  let foot = calcUpperWindowFoot(p, rib, b);
  let web = windowInset / 2;
  let U1 = foot.U1;

  let topY = Math.min(b.neck.Pt1.y - web, pointOnCircle(U1, U1.start).y);
  let top = calcWindowRound(lineFromPointAndSlope(new Pt(0, topY), 0), U1, web, true, 1, pointOnCircle(U1, U1.start));
  // a round that leaves its face too close to the centerline would cross its own mirror image, and
  // one that meets the flank past U1's end would double back
  if (!top || top.flat.x <= web || foot.flat.x <= web || topY - foot.y < 2 * web || top.touch.y <= pointOnCircle(U1, U1.end).y)
    throw new DraftError(leftOut('Clamp box', 'upper window', false, 'window inset'), 'mould.windowInset');

  // the web alone leaves the frame skinny behind the block, right where the clamp bears, so a
  // bump stands into the window there: the full inset of wood across the block's width, each
  // end falling away in an S. Left out where it would close the window or has nowhere to land
  let bumpY = b.neck.Pt1.y - windowInset;
  let bump = new Pt(neckBlock.width / 2, bumpY);
  let shoulder = bumpY < topY && bumpY - foot.y >= 2 * web ? solveBumpShoulder(bump, 1, topY, top, U1, web) : null;
  if (shoulder) return mirroredLoop([...shoulder, ...foot.pieces], [[new Pt(-bump.x, bumpY), bump], [flipPointAboutY(foot.flat), foot.flat]]);

  return mirroredLoop([top.arc, arcFromCircle(U1, top.angle, U1.end), ...foot.pieces], [[flipPointAboutY(top.flat), top.flat], [flipPointAboutY(foot.flat), foot.flat]]);
}

// a viol's window runs on up the inset of U0 and V0 to a face the full inset behind the neck
// block, or lower where the two sides' V0 insets close in first, so its rounds just meet
function solveUpperViolWindow(p: ViolinFamilyParams, rib: RibArcs, b: MouldBlocks): string {
  let { windowInset } = p.mould!;
  let foot = calcUpperWindowFoot(p, rib, b);
  let web = windowInset / 2;
  if (rib.U0.r <= windowInset) throw new DraftError(tooLarge('Clamp box', 'window inset'), 'mould.windowInset');
  let V0 = offsetArcRadius(rib.V0!, windowInset);
  let U0 = offsetArcRadius(rib.U0, -windowInset);
  let U1 = foot.U1;

  let closeY = V0.x < V0.r + web ? V0.y - Math.sqrt((V0.r + web) ** 2 - V0.x ** 2) + web : Infinity;
  let faceY = Math.min(b.neck.Pt1.y - windowInset, closeY);
  let face = lineFromPointAndSlope(new Pt(0, faceY), 0);

  // the round's centre is a web under the face; the arc it lands on is the one running at that height
  let roundY = faceY - web;
  let V0Foot = V0.y + (V0.r + web) * Math.sin(V0.end);
  let U0Foot = U0.y + (U0.r - web) * Math.sin(U0.end);
  let round: WindowRound | null;
  let flank: Arc[];
  if (roundY >= V0Foot) {
    round = calcWindowRound(face, V0, web, false, 1, pointOnCircle(V0, V0.end));
    flank = round ? [arcFromCircle(V0, round.angle, V0.end), U0, U1] : [];
  }
  else if (roundY >= U0Foot) {
    round = calcWindowRound(face, U0, web, true, 1, pointOnCircle(U0, U0.end));
    flank = round ? [arcFromCircle(U0, round.angle, U0.end), U1] : [];
  }
  else {
    round = calcWindowRound(face, U1, web, true, 1, pointOnCircle(U1, U1.start));
    flank = round ? [arcFromCircle(U1, round.angle, U1.end)] : [];
  }
  if (!round || round.flat.x < -1e-9 || foot.flat.x <= web || faceY - foot.y < 2 * web || round.touch.y <= pointOnCircle(U1, U1.end).y)
    throw new DraftError(leftOut('Clamp box', 'upper window', false, 'window inset'), 'mould.windowInset');

  let faces: [Pt, Pt][] = [[flipPointAboutY(foot.flat), foot.flat]];
  // where the rounds just meet there is no face between them
  if (round.flat.x > 1e-3) faces.push([flipPointAboutY(round.flat), round.flat]);
  return mirroredLoop([round.arc, ...flank, ...foot.pieces], faces);
}

// center window: a flat face flush with each corner block's inner end, walled off from the
// C0 waist arc by a vertical run at the block's own x. That flat face is what a caul clamps
// against to press the corner block home, so its position and span aren't touched; only the
// two sharp corners on each side (arc-into-wall, wall-into-face) are eased, and only as far
// as their own leg lengths allow.
function solveCenterWindow(p: ViolinFamilyParams, rib: RibArcs, b: MouldBlocks): string {
  let { windowInset } = p.mould!;
  let upperCorner = b.upperCorner!, lowerCorner = b.lowerCorner!;
  let web = windowInset / 2;
  let waist = rib.C0.x - rib.C0.r;
  if (waist <= windowInset) throw new DraftError(tooLarge('Clamp box', 'window inset', waist), 'mould.windowInset');
  let C0 = offsetArcRadius(rib.C0, windowInset);

  // each wall stands where C0's inset passes the corner block's outer edge
  let upper = lineCircleIntersection(lineFromPointAndSlope(upperCorner.Pt1, 0), C0).sort((a, c) => a.x - c.x)[0];
  let lower = lineCircleIntersection(lineFromPointAndSlope(lowerCorner.Pt1, 0), C0).sort((a, c) => a.x - c.x)[0];
  if (!upper || !lower) throw new DraftError(leftOut('Clamp box', 'center window'), 'mould.windowInset');
  if (upper.x >= upperCorner.Pt2.x) throw new DraftError(leftOut('Clamp box', 'center window', false, 'upper corner block width'), 'mould.upperCornerBlock.width');
  if (lower.x >= lowerCorner.Pt2.x) throw new DraftError(leftOut('Clamp box', 'center window', false, 'lower corner block width'), 'mould.lowerCornerBlock.width');

  let topY = upperCorner.Pt2.y;
  let bottomY = lowerCorner.Pt2.y;
  if (topY >= b.neck.Pt1.y) throw new DraftError(leftOut('Clamp box', 'center window', false, 'neck block height'), 'mould.neckBlock.height');
  if (bottomY <= b.end.Pt2.y) throw new DraftError(leftOut('Clamp box', 'center window', false, 'end block height'), 'mould.endBlock.height');

  let topR = Math.min(web, upperCorner.height! / 3, upper.x / 3);
  let bottomR = Math.min(web, lowerCorner.height! / 3, lower.x / 3);
  // C0's waist curves opposite U1/U2/L1/L2 (concave toward the centerline, not away from it),
  // so its rounds touch it from outside
  let topRound = calcWindowRound({ m: Infinity, y: NaN, x: upper.x }, C0, topR, false, -1, upper);
  let bottomRound = calcWindowRound({ m: Infinity, y: NaN, x: lower.x }, C0, bottomR, false, -1, lower);
  let topCorner = filletRightAngleCorner(new Pt(upper.x, topY), new Pt(-1, -1), topR);
  let bottomCorner = filletRightAngleCorner(new Pt(lower.x, bottomY), new Pt(-1, 1), bottomR);
  if (!topRound || !bottomRound || !topCorner || !bottomCorner) throw new DraftError(leftOut('Clamp box', 'center window', false, 'window inset'), 'mould.windowInset');

  return mirroredLoop([
    bottomCorner,
    [new Pt(lower.x, bottomCorner.y), bottomRound.flat],
    bottomRound.arc,
    arcFromCircle(C0, bottomRound.angle, topRound.angle),
    topRound.arc,
    [topRound.flat, new Pt(upper.x, topCorner.y)],
    topCorner,
  ], [
    [new Pt(topCorner.x, topY), new Pt(-topCorner.x, topY)],
    [new Pt(bottomCorner.x, bottomY), new Pt(-bottomCorner.x, bottomY)],
  ]);
}

// with no corner blocks to clamp, the center window is C0's inset between the two beams
function solveCornerlessCenterWindow(p: ViolinFamilyParams, rib: RibArcs): string {
  let { windowInset } = p.mould!;
  let web = windowInset / 2;
  let waist = rib.C0.x - rib.C0.r;
  if (waist <= windowInset) throw new DraftError(tooLarge('Clamp box', 'window inset', waist), 'mould.windowInset');
  let C0 = offsetArcRadius(rib.C0, windowInset);

  let topY = calcUpperBeamY(p, rib) - web / 2;
  let bottomY = calcLowerBeamY(p, rib) + web / 2;
  let top = calcWindowRound(lineFromPointAndSlope(new Pt(0, topY), 0), C0, web, false, 1, pointOnCircle(C0, C0.start));
  let bottom = calcWindowRound(lineFromPointAndSlope(new Pt(0, bottomY), 0), C0, web, false, -1, pointOnCircle(C0, C0.end));
  if (!top || !bottom || top.flat.x <= web || bottom.flat.x <= web || topY - bottomY < 2 * web || top.touch.y <= bottom.touch.y)
    throw new DraftError(leftOut('Clamp box', 'center window', false, 'window inset'), 'mould.windowInset');

  return mirroredLoop([top.arc, arcFromCircle(C0, top.angle, bottom.angle), bottom.arc], [[flipPointAboutY(top.flat), top.flat], [flipPointAboutY(bottom.flat), bottom.flat]]);
}

// the upper window turned over: a web under the corner blocks, and a web over the end block
function solveLowerWindow(p: ViolinFamilyParams, rib: RibArcs, b: MouldBlocks): string {
  let { windowInset, endBlock } = p.mould!;
  let web = windowInset / 2;
  if (b.lowerCorner && b.end.Pt2.y >= b.lowerCorner.Pt2.y) {
    if (b.end.height! > b.lowerCorner.height!) throw new DraftError(leftOut('Clamp box', 'lower window', false, 'end block height'), 'mould.endBlock.height');
    throw new DraftError(leftOut('Clamp box', 'lower window', false, 'lower corner block height'), 'mould.lowerCornerBlock.height');
  }
  // the window's bottom rounds into L1, so it needs the block to stop short of L1's end
  if (b.end.Pt2.y >= pointOnCircle(rib.L1, rib.L1.end).y) throw new DraftError(leftOut('Clamp box', 'lower window', false, 'end block height'), 'mould.endBlock.height');

  // above L1 the flank is L2, or a viol corner's L4, which curves out from the body when its tip flares
  let outer = b.lowerCorner && p.corners!.useViolCornerLC ? rib.L4! : rib.L2!;
  let flares = signedArcSweep(outer) < 0;
  if (rib.L1.r <= windowInset || (!flares && outer.r <= windowInset)) throw new DraftError(tooLarge('Clamp box', 'window inset'), 'mould.windowInset');
  let L1 = offsetArcRadius(rib.L1, -windowInset);
  let flank = offsetArcRadius(outer, flares ? windowInset : -windowInset);

  let topY = b.lowerCorner ? Math.min(b.lowerCorner.Pt2.y - web, pointOnCircle(flank, flank.end).y) : calcLowerBeamY(p, rib) - web / 2;
  let topFace = lineFromPointAndSlope(new Pt(0, topY), 0);
  let top = calcWindowRound(topFace, flank, web, !flares, 1, pointOnCircle(flank, flank.end));
  let pieces: WindowPiece[];
  if (top && angleOnDrawnArc(flank, top.angle)) pieces = [top.arc, arcFromCircle(flank, flank.start, top.angle)];
  else {
    // tall corner blocks bring the face down past the flank, and its round lands on L1
    top = calcWindowRound(topFace, L1, web, true, 1, pointOnCircle(L1, L1.end));
    if (!top) throw new DraftError(leftOut('Clamp box', 'lower window', false, 'window inset'), 'mould.windowInset');
    L1 = arcFromCircle(L1, L1.start, top.angle);
    pieces = [top.arc];
  }

  let bottomY = Math.max(b.end.Pt2.y + web, pointOnCircle(L1, L1.start).y);
  let bottom = calcWindowRound(lineFromPointAndSlope(new Pt(0, bottomY), 0), L1, web, true, -1, pointOnCircle(L1, L1.start));
  if (!bottom || bottom.flat.x <= web || top.flat.x <= web || topY - bottomY < 2 * web || bottom.touch.y >= pointOnCircle(L1, L1.end).y)
    throw new DraftError(leftOut('Clamp box', 'lower window', false, 'window inset'), 'mould.windowInset');

  // the end block's bump, as the neck block's
  let bumpY = b.end.Pt2.y + windowInset;
  let bump = new Pt(endBlock.width / 2, bumpY);
  let shoulder = bumpY > bottomY && topY - bumpY >= 2 * web ? solveBumpShoulder(bump, -1, bottomY, bottom, L1, web) : null;
  if (shoulder) return mirroredLoop([...pieces, ...shoulder], [[flipPointAboutY(top.flat), top.flat], [new Pt(-bump.x, bumpY), bump]]);

  return mirroredLoop([...pieces, arcFromCircle(L1, bottom.angle, L1.end), bottom.arc], [[flipPointAboutY(top.flat), top.flat], [flipPointAboutY(bottom.flat), bottom.flat]]);
}

// The hole pattern, each cutout sized from its own block. A corner hole spans the block's inside
// face, from the block's end in the mould to where the rib line cuts the face off, so it never
// reaches past the block along the body; it stands its own diameter in from that face, and twin
// holes keep a diameter of wood between them across the centre line. Behind the neck and end blocks
// a slot the block's height, its straight the block's width, that same height off the block. The
// slots stop their own height short of the corner blocks, so a beam is left across the mould

function solveNeckSlot(p: ViolinFamilyParams, b: MouldBlocks, s: MouldSolve): string {
  let r = p.mould!.neckBlock.height / 2;
  let end = new Pt(p.mould!.neckBlock.width / 2, b.neck.Pt1.y - 3 * r);
  let beamY = b.upperCorner ? b.upperCorner.Pt2.y : calcCornerPoints(p)!.upper.y;
  if (end.y - r < beamY + 2 * r) throw new DraftError(leftOut('Clamp box', 'neck slot', false, 'neck block height'), 'mould.neckBlock.height');
  if (!isClampHoleClear(end, r, s)) throw new DraftError(leftOut('Clamp box', 'neck slot', false, 'neck block width'), 'mould.neckBlock.width');
  return pathFromSlot(flipPointAboutY(end), end, r);
}

function solveUpperCornerHoles(block: Rectangle, s: MouldSolve): string[] {
  let { Pt1: outer, Pt2: inner } = block;
  let cut = rayPolylineIntersection(inner, -TURN.quarter, samplePathToPolyline(s.ribOutline!, 1, true));
  let bottom = cut ? Math.max(cut.point.y, outer.y) : outer.y;
  let r = (inner.y - bottom) / 2;
  let hole = new Circle(inner.x - 3 * r, bottom + r, r);
  // the inside face is off the mould altogether
  if (r <= 0) throw new DraftError(tooSmall('Clamp box', 'upper corner block height'), 'mould.upperCornerBlock.height');
  if (hole.x < 2 * r) throw new DraftError(leftOut('Clamp box', 'upper corner holes', true, 'upper corner block height'), 'mould.upperCornerBlock.height');
  // a wider block stands the hole further in from the ribs
  if (!isClampHoleClear(hole, r, s)) throw new DraftError(tooSmall('Clamp box', 'upper corner block width'), 'mould.upperCornerBlock.width');
  return [pathFromCircle(hole), pathFromCircle(flipCircleAboutY(hole))];
}

function solveLowerCornerHoles(block: Rectangle, s: MouldSolve): string[] {
  let { Pt1: outer, Pt2: inner } = block;
  let cut = rayPolylineIntersection(inner, TURN.quarter, samplePathToPolyline(s.ribOutline!, 1, true));
  let top = cut ? Math.min(cut.point.y, outer.y) : outer.y;
  let r = (top - inner.y) / 2;
  let hole = new Circle(inner.x - 3 * r, inner.y + r, r);
  // the inside face is off the mould altogether
  if (r <= 0) throw new DraftError(tooSmall('Clamp box', 'lower corner block height'), 'mould.lowerCornerBlock.height');
  if (hole.x < 2 * r) throw new DraftError(leftOut('Clamp box', 'lower corner holes', true, 'lower corner block height'), 'mould.lowerCornerBlock.height');
  // a wider block stands the hole further in from the ribs
  if (!isClampHoleClear(hole, r, s)) throw new DraftError(tooSmall('Clamp box', 'lower corner block width'), 'mould.lowerCornerBlock.width');
  return [pathFromCircle(hole), pathFromCircle(flipCircleAboutY(hole))];
}

function solveEndSlot(p: ViolinFamilyParams, b: MouldBlocks, s: MouldSolve): string {
  let r = p.mould!.endBlock.height / 2;
  let end = new Pt(p.mould!.endBlock.width / 2, b.end.Pt2.y + 3 * r);
  let beamY = b.lowerCorner ? b.lowerCorner.Pt2.y : calcCornerPoints(p)!.lower.y;
  if (end.y + r > beamY - 2 * r) throw new DraftError(leftOut('Clamp box', 'end slot', false, 'end block height'), 'mould.endBlock.height');
  if (!isClampHoleClear(end, r, s)) throw new DraftError(leftOut('Clamp box', 'end slot', false, 'end block width'), 'mould.endBlock.width');
  return pathFromSlot(flipPointAboutY(end), end, r);
}

// each hole half its block's height behind the neck or the end block: midway through the wall the
// hole pattern's slot leaves there, and well inside the window's bump, so it stays put whichever is
// cut. It keeps half a bit of wood round it
function solveAlignmentHoles(p: ViolinFamilyParams, b: MouldBlocks, s: MouldSolve): Circle[] {
  let { bitDiameter, neckBlock, endBlock, clampBox } = p.mould!;
  if (!(bitDiameter > 0)) throw new DraftError(needsAboveZero('Alignment holes', 'bit diameter'), 'mould.bitDiameter');
  let room = Math.min(neckBlock.height, endBlock.height) / 2;
  if (bitDiameter > room) throw new DraftError(tooLarge('Alignment holes', 'bit diameter', room), 'mould.bitDiameter');

  let neckHole = new Circle(0, b.neck.Pt1.y - neckBlock.height / 2, bitDiameter / 2);
  let endHole = new Circle(0, b.end.Pt2.y + endBlock.height / 2, bitDiameter / 2);
  if (!isAlignmentHoleClear(neckHole, s) || !isAlignmentHoleClear(endHole, s)) {
    if (clampBox === 'windows') throw new DraftError(tooSmall('Alignment holes', 'window inset'), 'mould.windowInset');
    throw new DraftError(leftOut('Alignment holes', 'alignment holes', true, 'neck block height'), 'mould.neckBlock.height');
  }
  return [neckHole, endHole];
}

type WindowRound = { arc: Arc; flat: Pt; touch: Pt; angle: number };

// the round of radius r between a window's straight edge and one of its flank arcs, tangent to both:
// `flat` where it leaves the edge, `touch` where it meets the arc, `angle` the same point on the arc.
// It sits inside the arc's circle on a flank that bulges out, outside it on one that curves in
function calcWindowRound(edge: Line, flank: Arc, r: number, inside: boolean, side: 1 | -1, near: Pt): WindowRound | null {
  if (inside && flank.r <= r) return null;
  let round = solveTangentCircleAndLine(edge, flank, r, inside, side, near);
  if (!round) return null;
  let flat = stepAlong(round, lineNormal(edge), -side * r);
  let angle = angleFromCenter(flank, round);
  let touch = pointOnCircle(flank, angle);
  return { arc: arcFromCircleAndPoints(round, flat, touch), flat, touch, angle };
}

// a bump's shoulder, from the end of its flat `top` to the bout's inset arc Q: an S of two arcs of
// radius r, the first centred `away` (+1 up, -1 down) from the top. While the window's face is
// still flat where the S comes down it lands level on the face, and the face runs on into its
// round; past that it lands tangent on Q itself. Null when neither landing is there to take
function solveBumpShoulder(top: Pt, away: 1 | -1, faceY: number, round: WindowRound, Q: Arc, r: number): WindowPiece[] | null {
  let c1 = new Circle(top.x, top.y + away * r, r);
  let rise = Math.abs(top.y - faceY);
  let footX = top.x + 2 * r * Math.sqrt(1 - (1 - rise / (2 * r)) ** 2);
  if (rise <= 2 * r && footX <= round.flat.x) {
    let c2 = new Circle(footX, faceY - away * r, r);
    let join = new Pt((c1.x + c2.x) / 2, (c1.y + c2.y) / 2);
    let foot = new Pt(footX, faceY);
    // the path joiner loses a straight too short to tell its ends apart
    let face: WindowPiece[] = round.flat.x - footX > 1e-3 ? [[foot, round.flat]] : [];
    return [arcFromCircleAndPoints(c1, top, join), arcFromCircleAndPoints(c2, join, foot), ...face, round.arc, arcFromCircle(Q, round.angle, Q.end)];
  }

  if (Q.r <= r) return null;
  let c2 = circleCircleIntersections(new Circle(c1.x, c1.y, 2 * r), new Circle(Q.x, Q.y, Q.r - r)).sort((a, b) => b.x - a.x)[0];
  if (!c2 || c2.x <= top.x) return null;
  let join = new Pt((c1.x + c2.x) / 2, (c1.y + c2.y) / 2);
  let landing = angleFromCenter(Q, c2);
  let foot = pointOnCircle(Q, landing);
  let end = pointOnCircle(Q, Q.end);
  if (foot.x < round.touch.x - 1e-6 || (foot.y - round.touch.y) * (end.y - foot.y) < 0) return null;
  return [arcFromCircleAndPoints(c1, top, join), arcFromCircleAndPoints({ ...c2, r }, join, foot), arcFromCircle(Q, landing, Q.end)];
}

// a clamp hole of radius r at `centre` is in the mould with half its radius of wood to the cut edge
function isClampHoleClear(centre: Pt, r: number, s: MouldSolve): boolean {
  let edge = samplePathToPolyline(s.notchOutline!, 1, true);
  return pointInPolygon(centre, edge) && distPointToPolylineIndexed(centre, buildPolylineIndex(edge)) >= 1.5 * r;
}

// in the mould and out of every cutout, with half a bit of wood to the nearest cut
function isAlignmentHoleClear(hole: Circle, s: MouldSolve): boolean {
  let edge = samplePathToPolyline(s.outline!, 1, true);
  let cutouts = s.clampBox.map(cutout => samplePathToPolyline(cutout, 1, true));
  if (!pointInPolygon(hole, edge) || cutouts.some(cutout => pointInPolygon(hole, cutout))) return false;
  return [edge, ...cutouts].every(cut => distPointToPolylineIndexed(hole, buildPolylineIndex(cut)) >= 2 * hole.r);
}

export type LabelledBlock = { path: string; label: 'U' | 'L'; x: number; y: number };

// Expand a rect by 1mm on the face that may be flush with the inner path boundary,
// so polygon-clipping has a clean crossing rather than a tangent touch point.
function expandRectTop(r: Rectangle): Rectangle {
  return new Rectangle(new Pt(r.Pt1.x, Math.min(r.Pt1.y, r.Pt2.y)), new Pt(r.Pt2.x, Math.max(r.Pt1.y, r.Pt2.y) + 1));
}

function expandRectBottom(r: Rectangle): Rectangle {
  return new Rectangle(new Pt(r.Pt1.x, Math.min(r.Pt1.y, r.Pt2.y) - 1), new Pt(r.Pt2.x, Math.max(r.Pt1.y, r.Pt2.y)));
}

function calcRectMinX(r: Rectangle): number {
  return Math.min(r.Pt1.x, r.Pt2.x);
}

function calcRectMinY(r: Rectangle): number {
  return Math.min(r.Pt1.y, r.Pt2.y);
}

function calcRowWidth(items: Array<{ rect: Rectangle }>, padding: number): number {
  return items.reduce((sum, { rect }) => sum + rect.width!, 0) + padding * (items.length - 1);
}

function calcRowHeight(items: Array<{ rect: Rectangle }>): number {
  return Math.max(...items.map(({ rect }) => rect.height!));
}

// a row of items horizontally centered on x=0 at the given yOffset
function buildBlockRow(items: Array<{ rect: Rectangle; path: string }>, yOffset: number, label: 'U' | 'L', padding: number): LabelledBlock[] {
  let xCursor = -calcRowWidth(items, padding) / 2;
  return items.map(({ rect, path }) => {
    const dx = xCursor - calcRectMinX(rect);
    const dy = yOffset - calcRectMinY(rect);
    const translated = translatePath(path, dx, dy);
    xCursor += rect.width! + padding;
    const bounds = pathsBounds([translated]);
    return { path: translated, label, x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 };
  });
}

// the blocks as the outline cuts them, laid out to cut from one board: the end block at the
// bottom, then the lower corner pair, the upper pair, the neck block on top, each row centred
export function buildBlockLayout(s: MouldSolve, padding = 5): LabelledBlock[] {
  let b = s.blocks!;
  let ribOutline = s.ribOutline!;

  const upperCorners = b.upperCorner ? [flipRectAboutY(b.upperCorner), b.upperCorner] : [];
  const lowerCorners = b.lowerCorner ? [flipRectAboutY(b.lowerCorner), b.lowerCorner] : [];
  const uClipped = intersectionFromTwoPaths(pathFromRect(expandRectTop(b.neck)), ribOutline);
  const lClipped = intersectionFromTwoPaths(pathFromRect(expandRectBottom(b.end)), ribOutline);

  const rowUpper = [{ rect: b.neck, path: uClipped }];
  const rowUpperCorners = upperCorners.map(rect => ({ rect, path: intersectionFromTwoPaths(pathFromRect(expandRectTop(rect)), ribOutline) }));
  const rowLowerCorners = lowerCorners.map(rect => ({ rect, path: intersectionFromTwoPaths(pathFromRect(expandRectBottom(rect)), ribOutline) }));
  const rowLower = [{ rect: b.end, path: lClipped }];

  // stack rows top-to-bottom, advancing by each row's tallest piece
  let yCursor = 0;
  const r3 = buildBlockRow(rowLower, yCursor, 'L', padding); yCursor += calcRowHeight(rowLower) + padding;
  const r2 = buildBlockRow(rowLowerCorners, yCursor, 'L', padding);
  if (rowLowerCorners.length) yCursor += calcRowHeight(rowLowerCorners) + padding;
  const r1 = buildBlockRow(rowUpperCorners, yCursor, 'U', padding);
  if (rowUpperCorners.length) yCursor += calcRowHeight(rowUpperCorners) + padding;
  const r0 = buildBlockRow(rowUpper, yCursor, 'U', padding);

  return [...r0, ...r1, ...r2, ...r3];
}

// the mould and its clamp box in grey, the blocks each in their own ink, the rib outline under it all
// when asked for
export const renderMould = (s: MouldSolve, pal: PanelPalette, flags: ViolinFamilyViewFlags) => (g: any, ui: any): void => {
  if (flags.showRibOutline && s.ribOutline) renderPath(s.ribOutline, pal.neutral, STROKE_WEIGHT.guide)(g, ui);
  if (s.outline) renderPath(combinePathStrings([...s.clampBox, ...s.alignmentHoles.map(pathFromCircle), s.outline]), pal.neutral)(g, ui);
  if (flags.showBlocks && s.blocks) {
    let b = s.blocks;
    renderRect(b.neck, pal.ink(1))(g, ui);
    if (b.upperCorner) {
      renderRect(b.upperCorner, pal.ink(4))(g, ui);
      renderRect(flipRectAboutY(b.upperCorner), pal.ink(4))(g, ui);
    }
    if (b.lowerCorner) {
      renderRect(b.lowerCorner, pal.ink(2))(g, ui);
      renderRect(flipRectAboutY(b.lowerCorner), pal.ink(2))(g, ui);
    }
    renderRect(b.end, pal.ink(0))(g, ui);
  }
};
