// What a design holds and whether it draws: each stage's solve, its failures, and the readouts a
// study reads first. Calls the panels' own solvers and readings; computes nothing of its own but grams.

import { createHash } from 'node:crypto';
import { Failure } from './change';
import { calcReadingRange } from './graduate';
import { ViolinFamilyParams, WoodPart } from '../src/app/recipes/violin-family/violin-family-types';
import { BassBarSolve } from '../src/app/recipes/violin-family/violin-family-solves';
import { solveMainBouts } from '../src/app/recipes/violin-family/panels/main-bouts-panel/main-bouts-panel';
import { solveCorners } from '../src/app/recipes/violin-family/panels/corners-panel/corners-panel';
import { solveMould } from '../src/app/recipes/violin-family/panels/mould-panel/mould-panel';
import { solvedPlateContour } from '../src/app/recipes/violin-family/panels/plate-contour-panel/plate-contour-panel';
import { solvedFluting } from '../src/app/recipes/violin-family/panels/fluting-panel/fluting-panel';
import { solveLongArching } from '../src/app/recipes/violin-family/panels/long-arching-panel/long-arching-panel';
import { solvedCrossArching } from '../src/app/recipes/violin-family/panels/cross-arching-panel/cross-arching-panel';
import { onLeft } from './messages';
import { fholeOffBody, liningMissesBlock } from '../src/app/docs/messages';
import { leftSide } from '../src/app/recipes/violin-family/violin-family-sides';
import { defineFholePaths, solveFholeContours } from '../src/app/recipes/violin-family/panels/fhole-contours-panel/fhole-contours-panel';
import { solveFholePlacement } from '../src/app/recipes/violin-family/panels/fhole-placement-panel/fhole-placement-panel';
import { solveNeck } from '../src/app/recipes/violin-family/panels/neck-panel/neck-panel';
import { solveScroll } from '../src/app/recipes/violin-family/panels/pegbox-panel/pegbox-panel';
import { solveScrollWidths } from '../src/app/recipes/violin-family/panels/scroll-widths-panel/scroll-widths-panel';
import { calcSoundPostAnchor, solveStringSetup } from '../src/app/recipes/violin-family/panels/string-setup-panel/string-setup-panel';
import { solvedGraduation } from '../src/app/recipes/violin-family/panels/graduation-panel/graduation-panel';
import { bassBarAt, calcFholeClearances, solveBassBar } from '../src/app/recipes/violin-family/panels/bassbar-panel/bassbar-panel';
import { calcWood } from '../src/app/recipes/violin-family/panels/material-properties-panel/material-properties-panel';
import { solvedWoodVolumes } from '../src/app/recipes/violin-family/panels/export-3d-panel/export-3d-panel';

type StageSolve = { failures: { message: string; unsolved: string[] }[]; kinks?: string[]; lowNut?: { message: string } | null; squareBlock?: boolean } | null;

type ParamGroup = Exclude<keyof ViolinFamilyParams, 'solved'>;

const CORNERS: ParamGroup[] = ['body', 'bouts', 'corners'];
const PLATE: ParamGroup[] = [...CORNERS, 'plateContour'];
const FLUTING: ParamGroup[] = [...PLATE, 'fluting'];
const ARCHING: ParamGroup[] = [...FLUTING, 'arching'];
const NECK: ParamGroup[] = [...ARCHING, 'neck'];
const HOLES: ParamGroup[] = ['fHoles', 'fHoleContours', 'left'];

// stage, the params it needs, its solver, and every group of params that solver reads, its own and
// the earlier stages'; in bench order. inspect.spec.ts watches the solvers read, and fails where one
// reads a group its line leaves out
export const STAGES: [stage: string, key: ParamGroup, solve: (p: ViolinFamilyParams) => StageSolve, reads: ParamGroup[]][] = [
  ['mainBouts', 'bouts', solveMainBouts, ['body', 'bouts']],
  ['corners', 'corners', solveCorners, CORNERS],
  ['mould', 'mould', solveMould, [...CORNERS, 'mould']],
  ['plateContour', 'plateContour', solvedPlateContour, PLATE],
  ['fluting', 'fluting', solvedFluting, FLUTING],
  ['longArching', 'arching', solveLongArching, ARCHING],
  ['crossArching', 'arching', solvedCrossArching, ARCHING],
  ['fHolePlacement', 'fHoles', solveBothPlacements, [...PLATE, 'fHoles', 'left']],
  ['fHoleContours', 'fHoleContours', solveBothFholes, HOLES],
  ['neck', 'neck', solveNeck, NECK],
  ['scroll', 'scroll', solveScroll, [...NECK, 'scroll']],
  ['scrollWidths', 'scroll', solveScrollWidths, [...NECK, 'scroll']],
  ['stringSetup', 'stringSetup', solveStringSetup, [...NECK, 'stringSetup']],
  ['graduation', 'graduation', solvedGraduation, [...PLATE, ...HOLES, 'mould', 'graduation']],
  ['bassBar', 'bassBar', solveBassBar, [...ARCHING, ...HOLES, 'mould', 'graduation', 'bassBar']],
];

// the two holes as one stage, a failure of the left's own marked as the left's, here and below
function solveBothPlacements(p: ViolinFamilyParams): StageSolve {
  let s = solveFholePlacement(p);
  if (!s) return null;
  let failures = [];
  if (s.right.length) failures.push({ message: fholeOffBody(s.right.map(part => part.name)), unsolved: s.right.map(part => part.key) });
  if (s.left !== s.right && s.left.length) failures.push({ message: onLeft(fholeOffBody(s.left.map(part => part.name))), unsolved: s.left.map(part => part.key) });
  return { failures };
}

function solveBothFholes(p: ViolinFamilyParams): StageSolve {
  let right = solveFholeContours(p);
  let left = leftSide(p);
  if (!right || left === p) return right;
  let own = solveFholeContours(left)!.failures.map(f => ({ ...f, message: onLeft(f.message) }));
  return { failures: [...right.failures, ...own] };
}

// the failures each stage was found to have, by the stage and a hash of all it reads, so a stage no
// change has reached is not solved again. `readouts` stands beside them, held once they have read
export type HeldChecks = Record<string, Failure[]>;

const WEIGHED: WoodPart[] = ['top', 'back', 'bassBar', 'ribs', 'linings', 'blocks', 'neck', 'fingerboard', 'soundPost'];

// everything but the grams, which cost more than every stage here. The readouts stay in: a param
// they can't read is one `set` refuses
export function inspectUnweighed(p: ViolinFamilyParams) {
  let stages: Record<string, { seeded: boolean; solves: boolean; failures: number }> = {};
  let failures: Failure[] = [];
  for (let [stage, key, solve] of STAGES) {
    let seeded = p[key] !== undefined;
    let s = seeded ? solve(p) : null;
    let own = listFailures(stage, s);
    failures.push(...own);
    stages[stage] = { seeded, solves: !!s && own.length === 0, failures: own.length };
  }
  return { stages, failures, readouts: calcReadouts(p) };
}

// an arch with a kink, a nut below the board's crown and a corner block left square still draw, so
// they leave nothing unsolved
function listFailures(stage: string, s: StageSolve): Failure[] {
  let failures = (s?.failures ?? []).map(f => ({ stage, message: f.message, unsolved: [...f.unsolved] }));
  let kinks = (s?.kinks ?? []).map(message => ({ stage, message, unsolved: [] }));
  let lowNut = s?.lowNut ? [{ stage, message: s.lowNut.message, unsolved: [] }] : [];
  let squareBlock = s?.squareBlock ? [{ stage, message: liningMissesBlock(), unsolved: [] }] : [];
  return [...failures, ...kinks, ...lowNut, ...squareBlock];
}

// the failures of `inspectUnweighed` alone, solving only what `held` has no answer for and adding
// what it finds. Throws where the solvers or the readouts choke, as `inspectUnweighed` does
export function checkDesign(p: ViolinFamilyParams, held: HeldChecks): Failure[] {
  let failures: Failure[] = [];
  let barHeld = false;
  for (let [stage, key, solve, reads] of STAGES) {
    if (p[key] === undefined) continue;
    let at = keyOf(stage, reads.map(group => p[group]));
    if (stage === 'bassBar') barHeld = !!held[at];
    failures.push(...(held[at] ??= listFailures(stage, solve(p))));
  }
  // the bar is slow to solve, and one already held has been read
  held[keyOf('readouts', p)] ??= (calcReadouts(p, barHeld ? null : undefined), []);
  return failures;
}

function keyOf(stage: string, read: unknown): string {
  return `${stage} ${createHash('sha1').update(JSON.stringify(read)).digest('hex')}`;
}

export function inspectDesign(p: ViolinFamilyParams) {
  let unweighed = inspectUnweighed(p);
  return { ...unweighed, readouts: { ...unweighed.readouts, grams: calcGrams(p) } };
}

function calcReadouts(p: ViolinFamilyParams, bar = p.bassBar ? solveBassBar(p) : null) {
  let a = p.arching;
  let plate = (side: 'top' | 'back') => a && {
    long: { type: a[side].long.type, height: a[side].long.height, peak: a[side].long.peak },
    cross: { type: a[side].cross.type, stations: a[side].cross.stations.length },
    thickness: a[side].thickness,
  };
  return {
    body: { height: p.body.height, width: p.body.width },
    arching: a ? { ribHeightLower: a.ribHeightLower, ribHeightUpper: a.ribHeightUpper, top: plate('top'), back: plate('back') } : null,
    graduation: p.graduation ? { top: calcReadingRange(p, 'top'), back: calcReadingRange(p, 'back') } : null,
    positions: calcPositions(p, bar),
  };
}

// where the parts that meet at the bridge stand on the top: x across from the joint, negative to the
// bass side, and y up the body from its lower end, as the results of `modes` have them. The bridge
// stands plumb on a top the rib taper tilts, so its y is a hair off the body's height less the stop
function calcPositions(p: ViolinFamilyParams, bar: BassBarSolve | null) {
  let setup = solveStringSetup(p);
  let trebleFoot = setup && calcSoundPostAnchor(p, setup);
  let post = setup?.soundPost;
  let atBridge = bar && trebleFoot ? bassBarAt(p, trebleFoot.y) : null;
  // off the eyes alone the clearance would flatter a hole that doesn't draw
  let holes = defineFholePaths(p);
  let [bass, treble] = bar && holes.left && holes.right ? calcFholeClearances(p) : [];
  return {
    bridge: trebleFoot ? { y: round(trebleFoot.y), bassEdge: round(-trebleFoot.x), trebleEdge: round(trebleFoot.x) } : null,
    soundPost: post ? { x: round(post.x), y: round(post.y), diameter: round(2 * post.r) } : null,
    bassBar: bar?.lowerLeft && bar.lowerRight && bar.upperLeft && bar.upperRight ? {
      lowerEnd: { x: round((bar.lowerLeft.x + bar.lowerRight.x) / 2), y: round((bar.lowerLeft.y + bar.lowerRight.y) / 2) },
      upperEnd: { x: round((bar.upperLeft.x + bar.upperRight.x) / 2), y: round((bar.upperLeft.y + bar.upperRight.y) / 2) },
      atBridge: atBridge && { bassEdge: round(atBridge.bassEdge), trebleEdge: round(atBridge.trebleEdge) },
      fHoleClearance: bass && treble ? { bass: round(bass.clearance), treble: round(treble.clearance) } : null,
    } : null,
  };
}

export function round(mm: number): number {
  // toFixed clears the last bits first, or two ends of a straight bar can round apart
  return Math.round(Number((mm * 100).toFixed(6))) / 100;
}

function calcGrams(p: ViolinFamilyParams): Partial<Record<WoodPart, number | null>> | null {
  if (!p.arching) return null;
  let volumes = solvedWoodVolumes(p);
  return Object.fromEntries(WEIGHED.map(part => {
    let v = volumes[part];
    return [part, v === null ? null : Math.round(v * calcWood(p, part).density * 1e-5) / 10];
  }));
}
