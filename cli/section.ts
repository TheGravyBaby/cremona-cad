// A cut through a plate as numbers: `long`, along the centre joint, or across the body at a height up
// it. It reads the finished surface, channel and edge included, and not the curve that was typed.
// Heights are from the outside of the plate's edge, so the inside of most of a plate is below zero.

import { CliError } from './design';
import { round } from './inspect';
import { ViolinFamilyParams } from '../src/app/recipes/violin-family/violin-family-types';
import { ArchTakeoff, PlateSurface } from '../src/app/recipes/violin-family/violin-family-solves';
import { pointInPolygon, TURN } from '../src/app/helpers/math/simpleGeometry';
import { Pt } from '../src/app/models/types';
import { calcSectionRuns, rowAt, solvedCrossArching, surfaceZAt } from '../src/app/recipes/violin-family/panels/cross-arching-panel/cross-arching-panel';
import { GraduationPlate, innerSurfaceZAt, solvedGraduation, solvedThicknessField } from '../src/app/recipes/violin-family/panels/graduation-panel/graduation-panel';

export const LONG = 'long';
const DEFAULT_STEP = 5;
// the peak and the mean are read this finely, whatever step the points are listed at
const FINE_STEP = 0.5;

export type Cut = typeof LONG | number;

// where the arch comes down on the channel. `kink` is the angle it turns through there, 0 where it
// lands smoothly
export interface Landing { at: number; height: number; kink: number }
type Landings = Partial<Record<'lower' | 'upper' | 'bass' | 'treble', Landing>>;

export function readCut(word: string | undefined): Cut {
  if (!word) throw new CliError('needsCut');
  if (word === LONG) return LONG;
  let y = Number(word);
  if (!Number.isFinite(y)) throw new CliError('noSuchCut', { cut: word });
  return y;
}

export function readStep(given: string | boolean | undefined): number {
  if (given === undefined) return DEFAULT_STEP;
  let step = Number(given);
  if (!Number.isFinite(step) || step <= 0) throw new CliError('badOption', { flag: '--step', value: given });
  return step;
}

// `at` is y on the long cut and x on a cross one, both as `inspect` has them
export function readSection(p: ViolinFamilyParams, plate: GraduationPlate, cut: Cut, step: number) {
  let surface = solvedCrossArching(p)?.[plate];
  if (!surface?.longArch) throw new CliError('sectionNotDrawn', { plate });
  let long = cut === LONG;
  if (!long && !(cut as number > 0 && cut as number < p.body.height)) throw new CliError('cutOffBody', { cut, height: p.body.height });
  let field = solvedThicknessField(p, plate);
  let holes = plate === 'top' ? solvedGraduation(p)?.holes ?? [] : [];

  let row = long ? null : rowAt(surface, cut as number);
  let half = row?.outerHalf ?? 0;
  if (!long && !half) throw new CliError('cutOffBody', { cut, height: p.body.height });
  let [from, to] = long ? [0, p.body.height] : [-half, half];
  let spotAt = (at: number) => (long ? new Pt(0, at) : new Pt(at, cut as number));
  let heightAt = (at: number): number => {
    let q = spotAt(at);
    return surfaceZAt(surface, q.x, q.y, row ?? undefined) ?? 0;
  };

  // even, so that a cross cut reads the joint itself
  let count = 2 * Math.ceil((to - from) / FINE_STEP / 2);
  let peak = { at: from, height: -Infinity }, sum = 0;
  for (let i = 0; i <= count; i++) {
    let at = from + (to - from) * i / count, height = heightAt(at);
    if (height > peak.height + 1e-9) peak = { at, height };
    sum += i === 0 || i === count ? height / 2 : height;
  }

  let ats = [from];
  for (let k = Math.floor(from / step) + 1; k * step < to - 1e-6; k++) if (k * step > from + 1e-6) ats.push(k * step);
  ats.push(to);
  let points = ats.map(at => {
    let q = spotAt(at);
    // the arch is drawn on over an f-hole, but there is no wood under it
    let cutAway = holes.some(hole => pointInPolygon(q, hole));
    let outside = heightAt(at);
    let thickness = field && !cutAway ? field.at(q.x, q.y) : null;
    // on the edge itself the surface has no slope to read, and the land there is flat
    let inside = field && thickness !== null ? innerSurfaceZAt(surface, field, q.x, q.y) ?? outside - thickness : null;
    return { at: round(at), outside: round(outside), inside: inside === null ? null : round(inside), thickness: thickness === null ? null : round(thickness) };
  });

  return {
    plate,
    cut,
    peak: { at: round(peak.at), height: round(peak.height) },
    // the mean height as a share of the peak's; in the caps, where the channel outweighs the arch, it
    // says nothing
    fullness: sum > 0 ? Number((sum / count / peak.height).toFixed(3)) : null,
    landings: long ? calcLongLandings(surface) : calcCrossLandings(surface, cut as number),
    points,
  };
}

function calcLongLandings(surface: PlateSurface): Landings {
  let la = surface.longArch!;
  return { lower: buildLanding(la.yStart, la.takeoff), upper: buildLanding(la.yEnd, la.farTakeoff) };
}

// null in the caps, where the cut runs along the channel and no arch crosses it
function calcCrossLandings(surface: PlateSurface, y: number): Landings | null {
  let { section } = rowAt(surface, y);
  let arch = calcSectionRuns(surface, y).filter(run => run.part === 'arch');
  if (!section?.left || !section.right || !arch.length) return null;
  return { bass: buildLanding(arch[0].pts[0].x, section.left), treble: buildLanding(arch.at(-1)!.pts.at(-1)!.x, section.right) };
}

function buildLanding(at: number, takeoff: ArchTakeoff): Landing {
  return { at: round(at), height: round(-takeoff.takeoffDepth), kink: Number((takeoff.kink / TURN.degree).toFixed(1)) };
}
