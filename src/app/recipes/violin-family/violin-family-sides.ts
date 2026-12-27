import { FholeContourParams, FholeCutParams, FholePlacementParams, LeftParams, ViolinFamilyParams } from './violin-family-types';

// The two halves of an instrument that isn't symmetric. The params hold the right side; `p.left`
// holds a second set of values for the stages below once the sides are first split, typed where the
// left stands on the drawing: x below zero, bearings counterclockwise from level toward the right.
// The solvers know only a right side, so `leftSide(p)` hands them the left turned over, and what they
// return is turned back as it is drawn or cut.

export type SidedStage = Exclude<keyof LeftParams, 'mirror'>;
type StageParams<S extends SidedStage> = NonNullable<ViolinFamilyParams[S]>;

export function isMirrored(p: ViolinFamilyParams): boolean {
  return p.left?.mirror ?? true;
}

// the params as a solver takes the left side: the left's own values turned over to the right, the
// right's for every other stage, and `p` itself while the sides are mirrored. For reading only: an
// edit goes to `p.left`. A copy comes without `p.solved`, so a held stage read through it is solved
// afresh each time
export function leftSide(p: ViolinFamilyParams): ViolinFamilyParams {
  if (isMirrored(p)) return p;
  let own = SIDED_STAGES.filter(stage => p.left![stage]);
  return { ...p, ...Object.fromEntries(own.map(stage => [stage, flipStage(stage, p.left![stage]!)])) };
}

// splits the sides, a stage with no left values yet starting as the right turned over, or mirrors
// them again. The left's values stay when mirrored, for the next split
export function setMirrored(p: ViolinFamilyParams, mirror: boolean): void {
  p.left = { ...p.left, mirror };
  if (mirror) return;
  for (let stage of SIDED_STAGES) {
    if (p[stage] && !p.left[stage]) Object.assign(p.left, { [stage]: flipStage(stage, p[stage]!) });
  }
}

// each stage's values as they read on the other side. Radii, lengths, sweeps and the angle between
// two arcs are the same on both; only positions across the body and bearings turn over
const FLIPS: { [S in SidedStage]: (own: StageParams<S>) => StageParams<S> } = { fHoles: flipPlacement, fHoleContours: flipContours };
const SIDED_STAGES = Object.keys(FLIPS) as SidedStage[];

function flipStage<S extends SidedStage>(stage: S, own: StageParams<S>): StageParams<S> {
  return FLIPS[stage](own);
}

function flipPlacement(f: FholePlacementParams): FholePlacementParams {
  return {
    ...f,
    UEye: { ...f.UEye, x: flipX(f.UEye.x) },
    LEye: { ...f.LEye, x: flipX(f.LEye.x) },
    stem: { ...f.stem, center: { ...f.stem.center, x: flipX(f.stem.center.x) }, angle: flipBearing(f.stem.angle, 0) },
  };
}

function flipContours(k: FholeContourParams): FholeContourParams {
  return { ...k, U1End: flipBearing(k.U1End, 0), L1End: flipBearing(k.L1End, 0), UCut: flipCut(k.UCut), LCut: flipCut(k.LCut) };
}

function flipCut(cut: FholeCutParams): FholeCutParams {
  return { ...cut, angleOnEye: flipBearing(cut.angleOnEye, 0), slope: flipBearing(cut.slope, -180) };
}

// a cleared field stays cleared, here and below, so the solver still reports it
function flipX(x: number): number {
  return Number.isFinite(x) ? 0 - x : x;
}

function flipBearing(bearing: number, from: 0 | -180): number {
  return Number.isFinite(bearing) ? wrapBearing(180 - bearing, from) : bearing;
}

// a bearing in degrees, kept to the turn that starts at `from`, as its field reads. Rounding clears
// the last bits, or 94.3 could come back as 94.30000000000001
export function wrapBearing(bearing: number, from: 0 | -180): number {
  let past = (bearing - from) % 360;
  return Number(((past < 0 ? past + 360 : past) + from).toFixed(9));
}
