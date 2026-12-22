// What a design holds and whether it draws: each stage's solve, its failures, and the readouts a
// study reads first. Calls the panels' own solvers and readings; computes nothing of its own but grams.

import { Failure } from './change';
import { calcReadingRange } from './graduate';
import { ViolinFamilyParams, WoodPart } from '../src/app/recipes/violin-family/violin-family-types';
import { solveMainBouts } from '../src/app/recipes/violin-family/panels/main-bouts-panel/main-bouts-panel';
import { solveCorners } from '../src/app/recipes/violin-family/panels/corners-panel/corners-panel';
import { solveMould } from '../src/app/recipes/violin-family/panels/mould-panel/mould-panel';
import { solvedPlateContour } from '../src/app/recipes/violin-family/panels/plate-contour-panel/plate-contour-panel';
import { solvedFluting } from '../src/app/recipes/violin-family/panels/fluting-panel/fluting-panel';
import { solveLongArching } from '../src/app/recipes/violin-family/panels/long-arching-panel/long-arching-panel';
import { solvedCrossArching } from '../src/app/recipes/violin-family/panels/cross-arching-panel/cross-arching-panel';
import { solveFholeContours } from '../src/app/recipes/violin-family/panels/fhole-contours-panel/fhole-contours-panel';
import { solveNeck } from '../src/app/recipes/violin-family/panels/neck-panel/neck-panel';
import { solveScroll } from '../src/app/recipes/violin-family/panels/pegbox-panel/pegbox-panel';
import { solveScrollWidths } from '../src/app/recipes/violin-family/panels/scroll-widths-panel/scroll-widths-panel';
import { calcSoundPostAnchor, solveStringSetup } from '../src/app/recipes/violin-family/panels/string-setup-panel/string-setup-panel';
import { solvedGraduation } from '../src/app/recipes/violin-family/panels/graduation-panel/graduation-panel';
import { bassBarAt, calcFholeClearances, solveBassBar } from '../src/app/recipes/violin-family/panels/bassbar-panel/bassbar-panel';
import { calcWood } from '../src/app/recipes/violin-family/panels/material-properties-panel/material-properties-panel';
import { solvedWoodVolumes } from '../src/app/recipes/violin-family/panels/export-3d-panel/export-3d-panel';

type StageSolve = { failures: { message: string; unsolved: string[] }[] } | null;

// stage, the params it needs, its solver; in bench order
const STAGES: [string, keyof ViolinFamilyParams, (p: ViolinFamilyParams) => StageSolve][] = [
  ['mainBouts', 'bouts', solveMainBouts],
  ['corners', 'corners', solveCorners],
  ['mould', 'mould', solveMould],
  ['plateContour', 'plateContour', solvedPlateContour],
  ['fluting', 'fluting', solvedFluting],
  ['longArching', 'arching', solveLongArching],
  ['crossArching', 'arching', solvedCrossArching],
  ['fHoleContours', 'fHoleContours', solveFholeContours],
  ['neck', 'neck', solveNeck],
  ['scroll', 'scroll', solveScroll],
  ['scrollWidths', 'scroll', solveScrollWidths],
  ['stringSetup', 'stringSetup', solveStringSetup],
  ['graduation', 'graduation', solvedGraduation],
  ['bassBar', 'bassBar', solveBassBar],
];

const WEIGHED: WoodPart[] = ['top', 'back', 'bassBar', 'ribs', 'linings', 'blocks', 'neck', 'fingerboard', 'soundPost'];

// everything but the grams, which cost more than every stage here. The readouts stay in: a param
// they can't read is one `set` refuses
export function inspectUnweighed(p: ViolinFamilyParams) {
  let stages: Record<string, { seeded: boolean; solves: boolean; failures: number }> = {};
  let failures: Failure[] = [];
  for (let [stage, key, solve] of STAGES) {
    let seeded = p[key] !== undefined;
    let s = seeded ? solve(p) : null;
    let own = (s?.failures ?? []).map(f => ({ stage, message: f.message, unsolved: [...f.unsolved] }));
    failures.push(...own);
    stages[stage] = { seeded, solves: !!s && own.length === 0, failures: own.length };
  }
  return { stages, failures, readouts: calcReadouts(p) };
}

export function inspectDesign(p: ViolinFamilyParams) {
  let unweighed = inspectUnweighed(p);
  return { ...unweighed, readouts: { ...unweighed.readouts, grams: calcGrams(p) } };
}

function calcReadouts(p: ViolinFamilyParams) {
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
    positions: calcPositions(p),
  };
}

// where the parts that meet at the bridge stand on the top: x across from the joint, negative to the
// bass side, and y up the body from its lower end, as the results of `modes` have them. The bridge
// stands plumb on a top the rib taper tilts, so its y is a hair off the body's height less the stop
function calcPositions(p: ViolinFamilyParams) {
  let setup = solveStringSetup(p);
  let trebleFoot = setup && calcSoundPostAnchor(p, setup);
  let post = setup?.soundPost;
  let bar = p.bassBar ? solveBassBar(p) : null;
  let atBridge = bar && trebleFoot ? bassBarAt(p, trebleFoot.y) : null;
  // off the eyes alone the clearance would flatter a hole that doesn't draw
  let [bass, treble] = bar && solveFholeContours(p)?.path ? calcFholeClearances(p) : [];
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

function round(mm: number): number {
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
