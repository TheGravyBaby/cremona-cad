import { Component } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { nearestFraction } from '../../../../helpers/nearestFraction';
import { isArcChainCrossed, isArcCrossing, solveBiarcAt } from '../../../../helpers/math/draftMath';
import { calcChannelHalfWidth, calcChannelSweep } from '../../../../helpers/math/archMath';
import {
  angleFromCenter, clamp, dist, flipArcAboutY, flipPointAboutY, normalizeRadians, pointOnCircle, signedRadianDelta,
  TURN,
} from '../../../../helpers/math/simpleGeometry';
import { pathFromArc, pathFromLine, translatePath } from '../../../../helpers/math/pathMath';
import { isInsideCrossings, outlineCrossingsAtY, outlineDistanceAt, OutlinePieces } from '../../../../helpers/math/vibeMath';
import { unifyConnectedSvgPaths } from '../../../../helpers/math/pathVibes';
import { renderCrosshair, renderFilledPath, renderPath, renderPointHalo, renderSolveFailures } from '../../../../helpers/renderFuncs';
import { DraftError, needFields, readFailure, reportFailures } from '../../../../helpers/validators';
import { cBoutTakeoffsOverlap, drawFirst, needsAboveZero, needsZeroOrMore, takeoffOutOfRange, takeoffTooFarBelowZero, tooFarBelowZero, tooFarFrom, tooLarge, tooSmall } from '../../../../docs/messages';
import { Arc, Pt } from '../../../../models/types';
import { NumberStepperDirective } from '../../../../shared/number-stepper';
import { STROKE_WEIGHT } from '../../../../theme/palettes';
import { PanelPalette, ThemeService } from '../../../../theme/theme.service';
import { RenderLayer, TakeoffParams, ViolinFamilyParams, ViolinFamilyToggleKey } from '../../violin-family-types';
import { PanelComponentBase } from '../panel-component-base';
import { updateSolved } from '../../violin-family-solved';
import { ChannelSolve, FlutingSolve } from '../../violin-family-solves';
import { familyStandards } from '../../violin-family-seed';
import { calcCornerTurn, solvedRibArcs, RibArcs } from '../corners-panel/corners-panel';
import { renderFholes } from '../fhole-contours-panel/fhole-contours-panel';
import {
  solveOffsetArcs, defineOuterPath, PLATE_LAYOUT_GAP, renderPlateContour, solvedPlateContour, calcViolNeckFace,
  calcNeckPurflingRadius, solveNeckPurflingArc,
} from '../plate-contour-panel/plate-contour-panel';
import { IconDirective } from '../../../../icons/icon.directive';

// The fluting channel: the hollow cut into each plate inside the flat left round its edge. The
// channel follows the outline and bypasses the corners, leaving the fluting edge at each takeoff,
// back from where its corner begins or on into it, and crossing to the C bout by an S of two arcs;
// the wedge of wood that leaves at each corner is taken down by hand afterwards. Panel and solve, then the
// channel's runs and path, and the renders.

// each plate's channel takes its own ink; the top's is also what a later panel draws its channel
// edge in
export const TOP_CHANNEL_INK = 3;
export const BACK_CHANNEL_INK = 0;

export type FlutingHighlightKey = keyof TakeoffParams;

@Component({
  selector: 'app-vf-fluting-panel',
  imports: [FormsModule, IconDirective, NumberStepperDirective],
  templateUrl: './fluting-panel.html',
  styleUrls: ['../../../../sidebar.css', '../../violin-family.css'],
})
export class FlutingPanel extends PanelComponentBase<FlutingHighlightKey> {
  static readonly renderToggles: readonly ViolinFamilyToggleKey[] = [];
  protected readonly pal = ThemeService.getPalette('classicCremona');

  // the first channels, sized by instrument family, with a narrower one through the waist, the flat
  // at the edge half the overhang wide, and each S taking off where its corner begins
  static seed(p: ViolinFamilyParams): void {
    if (p.fluting || !p.plateContour) return;
    let [width, depth, cBoutWidth] =
      { violin: [11, 1, 7.5], viola: [14.5, 1.5, 10], cello: [21, 2, 14.5], bass: [27, 2.5, 19] }[familyStandards(p.body.height).family];
    p.fluting = {
      flutingEdge: p.body.overhang * 0.5,
      takeoff: { upperBout: 0, upperCBout: 0, lowerBout: 0, lowerCBout: 0 },
      top: { width, depth, cBoutWidth },
      back: { width, depth, cBoutWidth },
    };
  }

  // what the last draw solved; the template's width readouts and reportSolveFailures() read it
  f!: FlutingSolve;

  // most instruments leave every takeoff at 0, so the fields stay folded away until asked for or set
  private takeoffsOpen = false;

  protected get showTakeoffs(): boolean {
    return this.takeoffsOpen || Object.values(this.params.fluting!.takeoff).some(t => t !== 0);
  }

  protected setTakeoffs(on: boolean): void {
    this.takeoffsOpen = on;
    if (on) return;
    this.params.fluting!.takeoff = { upperBout: 0, upperCBout: 0, lowerBout: 0, lowerCBout: 0 };
    this.recordEditAndRedraw();
  }

  // the channel's width as a fraction of the body's lower bout width
  protected widthRatio(width: number): string {
    let ratio = width / this.params.body.width;
    return Number.isFinite(ratio) ? nearestFraction(ratio) : '–';
  }

  reportSolveFailures(): void {
    reportFailures(this.f.failures, 'Fluting');
  }

  protected buildCanvasLayers(): RenderLayer[] {
    let p = this.params;
    let pc = solvedPlateContour(p)!;
    let f = this.f = solvedFluting(p)!;
    this.shownFailures = f.failures;
    return [
      renderPlateContour(p, pc, this.pal, this.flags, false),
      renderFholes(p, this.pal),
      renderFluting(p, f, this.pal, true),
      renderTakeoff(p, this.highlightedPart),
      renderSolveFailures(f.failures, this.pal.alert, true),
    ];
  }
}

// the channels from the params, calculated at every call (~90ms) and never writing to them.
// Everything but a spec reads solvedFluting() rather than calling this.
// Each plate's channel is anchored at the fluting edge and grows inward by its width, so
// its outer edge sits on the fluting edge by construction. A second width through the waist moves only
// the C bout's inward offsets; the joins either side re-solve at the new radius
export function solveFluting(p: ViolinFamilyParams): FlutingSolve | null {
  if (!p.fluting || !p.plateContour || !p.corners || !p.bouts) return null;
  let s: FlutingSolve = { flutingEdge: null, flutingEdgePieces: null, top: null, back: null, failures: [] };

  // both plates' channels leave one fluting edge at the same takeoffs, so there are none until these stand
  let cuts: TakeoffCuts | null = null;
  try { cuts = solveFlutingEdge(p, s); } catch (e) { s.failures.push(readFailure(e, 'Fluting')); }
  if (!cuts) return s;

  // the plates usually take the same channels, and an edge is the same cut on either
  let paths: ChannelPaths = new Map();
  try { s.top = solvePlateChannel(p, 'top', s.flutingEdgePieces, cuts, paths); } catch (e) { s.failures.push(readFailure(e, 'Top plate')); }
  try { s.back = solvePlateChannel(p, 'back', s.flutingEdgePieces, cuts, paths); } catch (e) { s.failures.push(readFailure(e, 'Back plate')); }
  return s;
}

function solveFlutingEdge(p: ViolinFamilyParams, s: FlutingSolve): TakeoffCuts {
  let { flutingEdge, takeoff } = p.fluting!;
  let rib = solvedRibArcs(p);
  if (!rib || !solvedPlateContour(p)!.top) throw new DraftError(drawFirst('Fluting', 'plate contour'), 'plateContour');
  if (!(Number.isFinite(flutingEdge) && flutingEdge >= 0)) throw new DraftError(needsZeroOrMore('Fluting', 'fluting edge'), 'fluting.flutingEdge');
  // a viol neck's channel follows the purfling's arc across it, so the purfling has to stand first
  if (p.bouts!.useViolNeck && !solvedPlateContour(p)!.purfling) throw new DraftError(drawFirst('Fluting', 'purfling'), 'plateContour');
  needFields('Fluting', 'fluting.takeoff', takeoff);

  let edge = defineFlutingEdgePath(p, rib, flutingEdge, calcNeckPurflingRadius(p, rib));
  s.flutingEdge = edge?.path ?? null;
  s.flutingEdgePieces = edge?.pieces ?? null;
  let runs = solveFlutingEdgeRuns(p, rib);
  if (!runs) throw new DraftError(tooLarge('Fluting', 'fluting edge'), 'fluting.flutingEdge');
  return calcTakeoffCuts(runs, takeoff);
}

function solvePlateChannel(p: ViolinFamilyParams, plate: 'top' | 'back', flutingEdge: OutlinePieces | null, cuts: TakeoffCuts, paths: ChannelPaths): ChannelSolve {
  let { flutingEdge: edge, takeoff } = p.fluting!;
  let { width, depth, cBoutWidth } = p.fluting![plate];
  let label = plate === 'top' ? 'Top plate' : 'Back plate';
  needFields(label, `fluting.${plate}`, { width, depth, cBoutWidth });
  if (!(width > 0)) throw new DraftError(needsAboveZero(label, 'channel width'), `fluting.${plate}.width`);
  if (!(depth > 0)) throw new DraftError(needsAboveZero(label, 'channel depth'), `fluting.${plate}.depth`);
  let w = calcChannelHalfWidth(width, depth);
  if (w <= 0) throw new DraftError(tooLarge(label, 'channel depth', width / 2), `fluting.${plate}.depth`);
  let wC = calcChannelHalfWidth(cBoutWidth, depth);
  if (wC <= 0) throw new DraftError(tooSmall(label, 'C bout width', 2 * depth), `fluting.${plate}.cBoutWidth`);

  let rib = solvedRibArcs(p)!;
  let neckR = calcNeckPurflingRadius(p, rib);
  let outer = defineCachedChannelPath(paths, p, rib, edge, edge, neckR, cuts);
  let center = defineCachedChannelPath(paths, p, rib, edge + w, edge + wC, neckR, cuts);
  let inner = defineCachedChannelPath(paths, p, rib, edge + 2 * w, edge + 2 * wC, neckR, cuts);
  let edges = [outer, center, inner];

  // a takeoff run on into its corner is the likelier cause than the channel's width
  let furthest = (Object.keys(takeoff) as (keyof TakeoffParams)[]).sort((a, b) => takeoff[a] - takeoff[b])[0];
  let forward = takeoff[furthest] < 0;
  if (edges.some(e => !e.joined)) {
    if (forward) throw new DraftError(takeoffTooFarBelowZero(label), `fluting.takeoff.${furthest}`);
    throw new DraftError(tooFarFrom(label, 'C bout width', 'channel width', width), `fluting.${plate}.cBoutWidth`);
  }

  // an edge leaving a corner from beyond the fluting edge has run across the corner, so far in that the gouge can't follow
  let across = flutingEdge && edges.some(e => e.takeoffs.some(q =>
    !isInsideCrossings(q.x, outlineCrossingsAtY(flutingEdge, q.y)) && outlineDistanceAt(flutingEdge, q) > 1e-6));
  // the band folds over itself when any two of its edges cross
  let [outerArcs, centerArcs, innerArcs] = edges.map(e => e.pieces?.arcs ?? []);
  let folded = [[outerArcs, centerArcs], [centerArcs, innerArcs], [outerArcs, innerArcs]].some(([a, b]) => a.some(x => b.some(y => isArcCrossing(x, y))));
  if (forward && (edges.some(e => e.crossed) || across || folded)) throw new DraftError(takeoffTooFarBelowZero(label), `fluting.takeoff.${furthest}`);
  if (across || folded || !outer.path || !center.path || !inner.path) throw new DraftError(tooLarge(label, 'channel width'), `fluting.${plate}.width`);

  return {
    outer: outer.path, center: center.path, inner: inner.path, centerPieces: center.pieces!,
    sweep: calcChannelSweep(2 * w, depth), cBoutSweep: calcChannelSweep(2 * wC, depth),
    innerEdgeOffset: edge + 2 * w, innerEdgeOffset_cBout: edge + 2 * wC,
  };
}

// the channels as held on the params, solved first if an edit has cleared them
export function solvedFluting(p: ViolinFamilyParams): FlutingSolve | null {
  updateSolved(p);
  let held = p.solved!.fluting;
  if (held.solve === undefined) held.solve = solveFluting(p);
  return held.solve;
}

// where the S's joint sits between the bout's takeoff (0) and the C bout's (1), along the circle
// every joint between those two ends lies on. 0.5 is the S with the least jump in curvature at its joint
const JOIN_JOINT_FROM_BOUT = 0.5;

// the S run from arc1 into arc2 with its joint JOIN_JOINT_FROM_BOUT of the way from the bout. Each
// end's heading is the way the channel runs there, so no way round is guessed. Null when the joint
// lands on an end, or one of its arcs passes a half turn, which an Arc can't draw
function solveSJoinAt(arc1: Arc, side1: 'start' | 'end', arc2: Arc, side2: 'start' | 'end', cBoutSide: 1 | 2): Arc[] | null {
  const a1 = side1 === 'end' ? arc1.end : arc1.start;
  const a2 = side2 === 'end' ? arc2.end : arc2.start;
  const P1 = pointOnCircle(arc1, a1);
  const P2 = pointOnCircle(arc2, a2);
  const turn1 = (side1 === 'end' ? 1 : -1) * Math.sign(signedRadianDelta(arc1.end - arc1.start));
  const turn2 = (side2 === 'end' ? -1 : 1) * Math.sign(signedRadianDelta(arc2.end - arc2.start));
  // the family runs its joint from arc1's end as p nears 0 to arc2's as it grows
  const t = cBoutSide === 2 ? JOIN_JOINT_FROM_BOUT : 1 - JOIN_JOINT_FROM_BOUT;
  const fits = solveBiarcAt(P1, a1 + turn1 * TURN.quarter, P2, a2 + turn2 * TURN.quarter, t / (1 - t));
  if (!fits || fits.some(f => normalizeRadians(f.endAngle - f.startAngle) > TURN.half)) return null;
  const [f1, f2] = fits;
  const joint = [f1.startAngle, f1.endAngle].map(a => pointOnCircle({ x: f1.center.x, y: f1.center.y, r: f1.radius }, a))
    .sort((p, q) => dist(q, P1) - dist(p, P1))[0];
  return [
    new Arc(f1.center.x, f1.center.y, f1.radius, angleFromCenter(f1.center, P1), angleFromCenter(f1.center, joint)),
    new Arc(f2.center.x, f2.center.y, f2.radius, angleFromCenter(f2.center, joint), angleFromCenter(f2.center, P2)),
  ];
}

// the fluting's edge, the plate edge `delta` in with the corners followed: the line the channel is cut
// inside. Null when the offset is too far in for the corner arcs to exist
function defineFlutingEdgePath(p: ViolinFamilyParams, rib: RibArcs, delta: number, neckR: number | null): { path: string; pieces: OutlinePieces } | null {
  let inset = p.body.overhang + p.body.rib;
  try {
    return defineOuterPath(p, rib, inset - delta, false, false, neckR);
  } catch {
    return null;
  }
}

// where a viol flank's corner is taken to begin, for the takeoff: its share of the flank's sweep
// from the shoulder (0) to the corner tip (1)
const FLANK_TAKEOFF_ALONG = 0.75;

// how far each side of the touch a cornerless body's channel takes to change width, as a share of C0's
// length: long enough that the S reads as a taper rather than a jog
const TAPER_ALONG_C0 = 0.2;

// how near a joint between two arcs, in mm, a takeoff counts as on it
const RUN_JOINT_MM = 1e-6;

// one arc of a run along the outline, `ahead` when the run goes from its start to its end
interface RunArc {
  arc: Arc;
  ahead: boolean;
}

// where a takeoff cuts a run: its `at`th arc, at `angle` about that arc's centre
export interface RunCut {
  at: number;
  angle: number;
}

export interface TakeoffCuts {
  lowerBout: RunCut;
  lowerCBout: RunCut;
  upperCBout: RunCut;
  upperBout: RunCut;
}

// the outline one side as the channel follows it, in three runs split at the corners' tips, each in
// the order the channel runs: the lower bout out to its corner's tip, the C bout from that tip round
// the waist to the upper corner's, and the upper bout from its tip to the top. `origins` are where
// each corner begins, the takeoffs' zero. On a cornerless body the runs meet where the bouts touch C0,
// and the zero stands `taper` mm back from there each way
interface ChannelRuns {
  lower: RunArc[];
  c: RunArc[];
  upper: RunArc[];
  origins: TakeoffCuts;
  taper: number;
}

// a run arc's angles in the order the run takes them, and its way round, +1 counterclockwise
function calcRunArcWay(r: RunArc): { entry: number; exit: number; turn: number } {
  let turn = Math.sign(signedRadianDelta(r.arc.end - r.arc.start));
  return r.ahead ? { entry: r.arc.start, exit: r.arc.end, turn } : { entry: r.arc.end, exit: r.arc.start, turn: -turn };
}

function calcRunArcLength(r: RunArc): number {
  return Math.abs(signedRadianDelta(r.arc.end - r.arc.start)) * r.arc.r;
}

// the rib arcs offset by `offset` (out when positive), each way round read off the joint it shares
// with its neighbour on the rib line, where every arc stands. An arc offset past its own centre keeps
// its radius below 0 rather than throwing, and fails only where the channel uses it
function solveRunArcs(ribArcs: { arc: Arc; out: number }[], offset: number): RunArc[] {
  return ribArcs.map(({ arc, out }, i) => {
    let next = ribArcs[i + 1]?.arc ?? ribArcs[i - 1].arc;
    let ends = [next.start, next.end].map(t => pointOnCircle(next, t));
    let [fromStart, fromEnd] = [arc.start, arc.end].map(t => Math.min(...ends.map(q => dist(q, pointOnCircle(arc, t)))));
    // the joint with the next arc is where this one leaves it; the last arc's joint is where it enters
    let ahead = (fromEnd < fromStart) === (i + 1 < ribArcs.length);
    return { arc: new Arc(arc.x, arc.y, arc.r + out * offset, arc.start, arc.end), ahead };
  });
}

// the outline's runs for the channel, the bouts at `offset` from the rib line and the C bout's at
// `centerOffset`, its corner arcs with it. A viol corner's flank is the bout run's last arc, and its
// corner begins FLANK_TAKEOFF_ALONG down it
function solveChannelRuns(p: ViolinFamilyParams, rib: RibArcs, offset: number, centerOffset: number): ChannelRuns {
  let k = p.corners!;
  if (k.cornerless) {
    let lower = solveRunArcs([{ arc: rib.L0, out: 1 }, { arc: rib.L1, out: 1 }, { arc: rib.L2!, out: 1 }], offset);
    // C0 is drawn down the body, and the channel runs up it
    let c = [{ arc: new Arc(rib.C0.x, rib.C0.y, rib.C0.r - centerOffset, rib.C0.start, rib.C0.end), ahead: false }];
    let upper = solveRunArcs([{ arc: rib.U2!, out: 1 }, { arc: rib.U1, out: 1 }, { arc: rib.U0, out: 1 }], offset);
    return {
      lower, c, upper,
      origins: {
        lowerBout: { at: 2, angle: calcRunArcWay(lower[2]).exit },
        lowerCBout: { at: 0, angle: calcRunArcWay(c[0]).entry },
        upperCBout: { at: 0, angle: calcRunArcWay(c[0]).exit },
        upperBout: { at: 0, angle: calcRunArcWay(upper[0]).entry },
      },
      taper: TAPER_ALONG_C0 * calcRunArcLength(c[0]),
    };
  }
  let C1Sign = calcCornerTurn(rib.C1, rib.C0);
  let C2Sign = calcCornerTurn(rib.C2, rib.C0);
  let lowerTip = k.useViolCornerLC ? [] : [{ arc: rib.L3!, out: -1 }, ...(k.L31DoubleArc ? [{ arc: rib.L31!, out: -1 }] : [])];
  let upperTip = k.useViolCornerUC ? [] : [...(k.U31DoubleArc ? [{ arc: rib.U31!, out: -1 }] : []), { arc: rib.U3!, out: -1 }];
  let lowerSide = [...(!k.useViolCornerLC && k.C11DoubleArc ? [{ arc: rib.C11!, out: C1Sign }] : []), { arc: rib.C1!, out: C1Sign }];
  let upperSide = [{ arc: rib.C2!, out: C2Sign }, ...(!k.useViolCornerUC && k.C21DoubleArc ? [{ arc: rib.C21!, out: C2Sign }] : [])];
  let lowerBout = k.useViolCornerLC ? rib.L4! : rib.L2!;
  let upperBout = k.useViolCornerUC ? rib.U4! : rib.U2!;

  let lower = solveRunArcs([{ arc: rib.L0, out: 1 }, { arc: rib.L1, out: 1 }, { arc: lowerBout, out: 1 }, ...lowerTip], offset);
  let c = solveRunArcs([...lowerSide, { arc: rib.C0, out: -1 }, ...upperSide], centerOffset);
  let upper = solveRunArcs([...upperTip, { arc: upperBout, out: 1 }, { arc: rib.U1, out: 1 }, { arc: rib.U0, out: 1 }], offset);
  let C0 = calcRunArcWay(c[lowerSide.length]);
  return {
    lower, c, upper,
    origins: {
      lowerBout: { at: 2, angle: k.useViolCornerLC ? lowerBout.start + FLANK_TAKEOFF_ALONG * signedRadianDelta(lowerBout.end - lowerBout.start) : calcRunArcWay(lower[2]).exit },
      lowerCBout: { at: lowerSide.length, angle: C0.entry },
      upperCBout: { at: lowerSide.length, angle: C0.exit },
      upperBout: { at: upperTip.length, angle: k.useViolCornerUC ? upperBout.start + FLANK_TAKEOFF_ALONG * signedRadianDelta(upperBout.end - upperBout.start) : calcRunArcWay(upper[upperTip.length]).entry },
    },
    taper: 0,
  };
}

// the runs along the fluting edge itself, which the takeoffs are measured on: each corner's tip arcs
// cut where the fluting edge's flat crosses them, or a viol flank where it meets its C arc. Null when
// the corner arcs don't reach at this offset
function solveFlutingEdgeRuns(p: ViolinFamilyParams, rib: RibArcs): ChannelRuns | null {
  let at = p.body.overhang + p.body.rib - p.fluting!.flutingEdge;
  let runs = solveChannelRuns(p, rib, at, at);
  let { corners } = solveOffsetArcs(p, rib, at, 'flat');
  if (!corners) return null;
  for (let r of [...runs.lower, ...runs.c, ...runs.upper]) {
    let cut = corners.find(a => a.x === r.arc.x && a.y === r.arc.y && Math.abs(a.r - r.arc.r) < 1e-9);
    if (cut) r.arc.end = cut.end;
  }
  return runs;
}

// how far along a run, in mm on its own arcs, a cut lies
function calcRunPosition(run: RunArc[], cut: RunCut): number {
  let from = 0;
  for (let i = 0; i < cut.at; i++) from += calcRunArcLength(run[i]);
  let { entry, turn } = calcRunArcWay(run[cut.at]);
  return from + turn * signedRadianDelta(cut.angle - entry) * run[cut.at].arc.r;
}

// the cut `pos` mm along a run. A joint between two arcs is the earlier one's exit, or with `later`
// the later one's entry, so a run kept up to a cut or on from it never starts on a sliver
function calcRunCut(run: RunArc[], pos: number, later: boolean): RunCut | null {
  let from = 0;
  for (let [i, r] of run.entries()) {
    let len = calcRunArcLength(r);
    if (later ? pos - from < len - RUN_JOINT_MM : pos - from <= len + RUN_JOINT_MM) {
      let { entry, turn } = calcRunArcWay(r);
      return { at: i, angle: entry + turn * clamp(pos - from, 0, len) / r.arc.r };
    }
    from += len;
  }
  return null;
}

// the takeoffs as cuts on the runs, each walked along the fluting edge from where its corner begins:
// back toward the waist or the ends when positive, on toward the corner's tip when negative. A run's
// arcs keep their angles at every offset, so the cuts hold for every edge of the channel, each
// leaving on the same radial line. Throws when a takeoff runs off its run, or past the other along the C bout
function calcTakeoffCuts(edge: ChannelRuns, t: TakeoffParams): TakeoffCuts {
  let o = edge.origins;
  let lowerPos = calcRunPosition(edge.lower, o.lowerBout) - edge.taper - t.lowerBout;
  let lowerCPos = calcRunPosition(edge.c, o.lowerCBout) + edge.taper + t.lowerCBout;
  let upperCPos = calcRunPosition(edge.c, o.upperCBout) - edge.taper - t.upperCBout;
  let upperPos = calcRunPosition(edge.upper, o.upperBout) + edge.taper + t.upperBout;
  let lowerLength = edge.lower.reduce((sum, r) => sum + calcRunArcLength(r), 0);
  let cLength = edge.c.reduce((sum, r) => sum + calcRunArcLength(r), 0);
  let upperLength = edge.upper.reduce((sum, r) => sum + calcRunArcLength(r), 0);
  if (lowerPos <= RUN_JOINT_MM) throw new DraftError(tooLarge('Fluting', 'lower bout takeoff'), 'fluting.takeoff.lowerBout');
  if (lowerPos > lowerLength + RUN_JOINT_MM) throw new DraftError(tooFarBelowZero('Fluting', 'lower bout takeoff'), 'fluting.takeoff.lowerBout');
  if (lowerCPos < -RUN_JOINT_MM) throw new DraftError(tooFarBelowZero('Fluting', 'lower C bout takeoff'), 'fluting.takeoff.lowerCBout');
  if (upperCPos > cLength + RUN_JOINT_MM) throw new DraftError(tooFarBelowZero('Fluting', 'upper C bout takeoff'), 'fluting.takeoff.upperCBout');
  if (upperCPos - lowerCPos <= RUN_JOINT_MM) throw new DraftError(cBoutTakeoffsOverlap(), `fluting.takeoff.${t.lowerCBout > t.upperCBout ? 'lowerCBout' : 'upperCBout'}`);
  if (upperPos >= upperLength - RUN_JOINT_MM) throw new DraftError(tooLarge('Fluting', 'upper bout takeoff'), 'fluting.takeoff.upperBout');
  if (upperPos < -RUN_JOINT_MM) throw new DraftError(tooFarBelowZero('Fluting', 'upper bout takeoff'), 'fluting.takeoff.upperBout');
  let lowerBout = calcRunCut(edge.lower, lowerPos, false);
  let lowerCBout = calcRunCut(edge.c, lowerCPos, true);
  let upperCBout = calcRunCut(edge.c, upperCPos, false);
  let upperBout = calcRunCut(edge.upper, upperPos, true);
  if (!lowerBout || !lowerCBout || !upperCBout || !upperBout) throw new DraftError(takeoffOutOfRange(), 'fluting.takeoff.lowerCBout');
  return { lowerBout, lowerCBout, upperCBout, upperBout };
}

// where the channel leaves the fluting edge at one takeoff, on the treble side; null when the
// takeoffs don't stand
export function calcTakeoffPoint(p: ViolinFamilyParams, rib: RibArcs, key: keyof TakeoffParams): Pt | null {
  let edge = solveFlutingEdgeRuns(p, rib);
  if (!edge) return null;
  let cuts: TakeoffCuts;
  try { cuts = calcTakeoffCuts(edge, p.fluting!.takeoff); } catch { return null; }
  let run = key === 'lowerBout' ? edge.lower : key === 'upperBout' ? edge.upper : edge.c;
  return pointOnCircle(run[cuts[key].at].arc, cuts[key].angle);
}

// a run's arcs from one cut to another, open at either end to the run's own, trimmed on the cuts'
// radial lines
function solveRunPieces(run: RunArc[], from: RunCut | null, to: RunCut | null): RunArc[] {
  let first = from?.at ?? 0;
  return run.slice(first, (to?.at ?? run.length - 1) + 1).map((r, j) => {
    let arc = new Arc(r.arc.x, r.arc.y, r.arc.r, r.arc.start, r.arc.end);
    if (from && first + j === from.at) {
      if (r.ahead) arc.start = from.angle;
      else arc.end = from.angle;
    }
    if (to && first + j === to.at) {
      if (r.ahead) arc.end = to.angle;
      else arc.start = to.angle;
    }
    return { ...r, arc };
  });
}

// one side of the channel's loop: the three runs cut at the takeoffs, every edge on the same radial
// lines, and across each corner the S from the bout's cut to the C bout's. Where the S runs is the
// maker's eye, so one that dips into the flat is drawn as it is. `joined` false when an S can't be
// made; `crossed` when a corner arc the channel runs along is eaten at this offset, or the side
// crosses itself. `takeoffs` are the S's four ends. A cornerless body has no corner to cross, so where
// both widths are the same the runs simply follow on, and where they aren't the S is the taper between them
function solveChannelSide(
  p: ViolinFamilyParams, rib: RibArcs, offset: number, centerOffset: number, cuts: TakeoffCuts | null,
): { arcs: Arc[]; joined: boolean; crossed: boolean; takeoffs: Pt[] } {
  let runs = solveChannelRuns(p, rib, offset, centerOffset);
  if (p.corners!.cornerless && offset === centerOffset) {
    let arcs = [...runs.lower, ...runs.c, ...runs.upper].map(r => r.arc);
    let eaten = arcs.some(arc => !(arc.r > 0));
    return { arcs: eaten ? [] : arcs, joined: true, crossed: eaten || isArcChainCrossed(arcs), takeoffs: [] };
  }
  let t = cuts ?? runs.origins;
  let lower = solveRunPieces(runs.lower, null, t.lowerBout);
  let c = solveRunPieces(runs.c, t.lowerCBout, t.upperCBout);
  let upper = solveRunPieces(runs.upper, t.upperBout, null);
  let none = { arcs: [], joined: true, crossed: true, takeoffs: [] };
  if ([...lower, ...c, ...upper].some(r => !(r.arc.r > 0))) return none;

  let lowerOut = lower[lower.length - 1], cIn = c[0], cOut = c[c.length - 1], upperIn = upper[0];
  let lowerJoin = solveSJoinAt(lowerOut.arc, lowerOut.ahead ? 'end' : 'start', cIn.arc, cIn.ahead ? 'start' : 'end', 2);
  let upperJoin = solveSJoinAt(cOut.arc, cOut.ahead ? 'end' : 'start', upperIn.arc, upperIn.ahead ? 'start' : 'end', 1);
  if (!lowerJoin || !upperJoin) return { ...none, crossed: false, joined: false };
  let arcs = [...lower.map(r => r.arc), ...lowerJoin, ...c.map(r => r.arc), ...upperJoin, ...upper.map(r => r.arc)];
  let takeoffs = [lowerJoin[0], lowerJoin[1], upperJoin[0], upperJoin[1]].map((arc, i) => pointOnCircle(arc, i % 2 ? arc.end : arc.start));
  return { arcs, joined: true, crossed: isArcChainCrossed(arcs), takeoffs };
}

// one closed loop `offset` from the rib line (in when negative), the C bout's run at `centerOffset`,
// each corner bypassed by an S between the takeoffs' cuts (see calcTakeoffCuts), or where each corner
// begins without them. `joined` false when an S can't be made; `crossed` when the channel runs so far
// into a corner that it crosses itself; no path with both fine when the loop doesn't close, as
// across a neck face the loop has eaten. Given `neckR`, the purfling's inner line radius, a viol neck
// is crossed on the purfling's arc rather than along its face. The graduation reads its boundary
// loop through this
export function defineChannelLoop(
  p: ViolinFamilyParams, rib: RibArcs, offset: number, centerOffset: number, neckR: number | null = null, cuts: TakeoffCuts | null = null,
): { path: string | null; pieces: OutlinePieces | null; joined: boolean; crossed: boolean; takeoffs: Pt[] } {
  let neck = neckR !== null ? solveNeckPurflingArc(p, rib, offset, neckR) : null;
  if (neckR !== null && !neck) return { path: null, pieces: null, joined: true, crossed: false, takeoffs: [] };
  let side = solveChannelSide(p, rib, offset, centerOffset, cuts);
  if (!side.joined || side.crossed) return { path: null, pieces: null, joined: side.joined, crossed: side.crossed, takeoffs: [] };
  let arcs = side.arcs;
  // V0 is the last of the bouts with a viol neck, run on to the neck
  if (p.bouts!.useViolNeck && rib.V0) {
    let bouts = solveOffsetArcs(p, rib, offset, 'none', centerOffset, neck?.v0Start).bouts;
    arcs.push(bouts[bouts.length - 1]);
  }
  let pieces: OutlinePieces = { arcs: [...arcs, ...arcs.map(arc => flipArcAboutY(arc))], lines: [], cubics: [] };
  let paths = pieces.arcs.map(arc => pathFromArc(arc));
  let face = neck ? null : calcViolNeckFace(p, rib, offset);
  if (neck?.arc) {
    pieces.arcs.push(neck.arc);
    paths.push(pathFromArc(neck.arc));
  }
  if (face) {
    pieces.lines.push(face);
    paths.push(pathFromLine(face[0], face[1]));
  }
  try {
    return { path: unifyConnectedSvgPaths(paths), pieces, joined: true, crossed: false, takeoffs: side.takeoffs };
  } catch {
    return { path: null, pieces: null, joined: true, crossed: false, takeoffs: [] };
  }
}

// one edge of the channel, `offset` in from the plate edge, the C bout's run at `centerOffset`
export function defineChannelPath(
  p: ViolinFamilyParams, rib: RibArcs, offset: number, centerOffset: number, neckR: number | null = null, cuts: TakeoffCuts | null = null,
): ReturnType<typeof defineChannelLoop> {
  let inset = p.body.overhang + p.body.rib;
  return defineChannelLoop(p, rib, inset - offset, inset - centerOffset, neckR, cuts);
}

type ChannelPaths = Map<string, ReturnType<typeof defineChannelPath>>;

function defineCachedChannelPath(
  paths: ChannelPaths, p: ViolinFamilyParams, rib: RibArcs, offset: number, centerOffset: number, neckR: number | null,
  cuts: TakeoffCuts,
): ReturnType<typeof defineChannelPath> {
  let key = `${offset} ${centerOffset}`;
  if (!paths.has(key)) paths.set(key, defineChannelPath(p, rib, offset, centerOffset, neckR, cuts));
  return paths.get(key)!;
}

// the focused takeoff, where the channel leaves the fluting edge, either side of both plates
const renderTakeoff = (p: ViolinFamilyParams, highlighted: { key: FlutingHighlightKey; color: string } | null) => (g: any, ui: any): void => {
  let rib = highlighted ? solvedRibArcs(p) : null;
  if (!highlighted || !rib) return;
  let P = calcTakeoffPoint(p, rib, highlighted.key);
  if (!P) return;
  let dx = -p.body.width * PLATE_LAYOUT_GAP;
  for (let Q of [P, flipPointAboutY(P), { x: P.x + dx, y: P.y }, { x: -P.x + dx, y: P.y }]) {
    renderPointHalo(Q, highlighted.color)(g, ui);
    renderCrosshair(Q, highlighted.color)(g, ui);
  }
};

const renderPlateChannel = (channel: ChannelSolve | null, flutingEdge: string | null, color: string, dx: number) => (g: any, ui: any): void => {
  if (!channel) return;
  if (flutingEdge) renderFilledPath(translatePath(`${flutingEdge} Z ${channel.outer} Z`, dx, 0), color, 0.08)(g, ui);
  renderFilledPath(translatePath(`${channel.outer} Z ${channel.inner} Z`, dx, 0), color, 0.3)(g, ui);
};

// the channel as a filled band on each plate, the top at the body's place and the back beside it,
// over the grey plates. Outside its own panel it draws in the calling palette's second ink, so the
// arching panels show it in their own green. The corner join, the wood the channel leaves at each
// corner for the maker to take down by hand, draws lighter than the channel
export const renderFluting = (
  p: ViolinFamilyParams,
  f: FlutingSolve,
  pal: PanelPalette,
  currentModule: boolean,
  showBack = true,
) => (g: any, ui: any): void => {
  let topColor = currentModule ? pal.ink(TOP_CHANNEL_INK) : pal.ink(1);
  let backColor = currentModule ? pal.ink(BACK_CHANNEL_INK) : pal.ink(1);
  renderPlateChannel(f.top, f.flutingEdge, topColor, 0)(g, ui);
  if (showBack) renderPlateChannel(f.back, f.flutingEdge, backColor, -p.body.width * PLATE_LAYOUT_GAP)(g, ui);
};

// the top plate's inner channel edge alone, faint in the top channel's own ink: the line the f-holes
// are placed against, for the panels that place them
export const renderFlutingInnerEdge = (f: FlutingSolve) => (g: any, ui: any): void => {
  if (f.top) renderPath(f.top.inner, ThemeService.getPalette('classicCremona').ink(TOP_CHANNEL_INK).faint(3), STROKE_WEIGHT.guide)(g, ui);
};
