// A plate's readings varied as a whole: the panel's layouts, laid as its buttons lay them and saved
// as the points that result, and the transforms that keep a real plate's readings in shape. The
// steps are read whole before any applies, and apply in order to the design given.

import { CliError } from './design';
import { pointInPolygon } from '../src/app/helpers/math/simpleGeometry';
import { Pt } from '../src/app/models/types';
import { ViolinFamilyParams } from '../src/app/recipes/violin-family/violin-family-types';
import {
  calcZones, GRADUATION_PLATES, GraduationPanel, GraduationPlate, gridPoints, isPointClear, POINT_CLEARANCE, solveGraduation, zonePoints,
} from '../src/app/recipes/violin-family/panels/graduation-panel/graduation-panel';

export type Step =
  | { step: 'layout'; style: 'zones' }
  | { step: 'layout'; style: 'grid'; spacing: number }
  | { step: 'scale'; by: number }
  | { step: 'offset'; by: number }
  | { step: 'zone'; zone: string; thickness: number }
  | { step: 'point'; x: number; y: number; thickness: number };

// a reading lands to the micron, so 3.5 × 0.9 is 3.15 and not 3.1500000000000004
const round = (v: number) => Math.round(v * 1000) / 1000;

// the panel's zones sit to the tenth of a millimetre; a point is a zone's when it sits on it
const ON_ZONE = 0.05 + 1e-9;

export function checkPlate(word: string | undefined): GraduationPlate {
  if (!word) throw new CliError('needsPlate');
  if (!(GRADUATION_PLATES as readonly string[]).includes(word)) throw new CliError('noSuchPlate', { plate: word });
  return word as GraduationPlate;
}

export function parseSteps(words: string[]): Step[] {
  if (!words.length) throw new CliError('needsStep');
  let steps: Step[] = [];
  let number = (step: string, word: string | undefined, positive: boolean): number => {
    let n = Number(word);
    if (word === undefined || word === '' || !Number.isFinite(n) || (positive && n <= 0)) throw new CliError('badStepValue', { step, value: word ?? null });
    return n;
  };
  for (let i = 0; i < words.length; i++) {
    let word = words[i];
    if (word === 'layout') {
      let style = words[++i];
      if (style === 'zones') steps.push({ step: 'layout', style });
      else if (style === 'grid') steps.push({ step: 'layout', style, spacing: number('layout grid', words[++i], true) });
      else throw new CliError('badStepValue', { step: 'layout', value: style ?? null });
    } else if (word === 'scale') steps.push({ step: 'scale', by: number('scale', words[++i], true) });
    else if (word === 'offset') steps.push({ step: 'offset', by: number('offset', words[++i], false) });
    else if (word === 'zone') {
      let assignment = words[++i] ?? '';
      let at = assignment.lastIndexOf('=');
      if (at < 1) throw new CliError('badStepValue', { step: 'zone', value: assignment || null });
      steps.push({ step: 'zone', zone: assignment.slice(0, at), thickness: number('zone', assignment.slice(at + 1), true) });
    } else if (word === 'point') {
      let assignment = words[++i] ?? '';
      let [, x, y, thickness] = assignment.match(/^([^,=]+),([^,=]+)=([^,=]+)$/) ?? [];
      if (thickness === undefined) throw new CliError('badStepValue', { step: 'point', value: assignment || null });
      steps.push({ step: 'point', x: number('point', x, false), y: number('point', y, false), thickness: number('point', thickness, true) });
    } else throw new CliError('unknownStep', { step: word });
  }
  return steps;
}

// seeds the stage where the design has none, as opening the Graduation panel does; says whether it did
export function seedGraduation(p: ViolinFamilyParams): boolean {
  if (p.graduation) return false;
  GraduationPanel.seed(p);
  if (!p.graduation) throw new CliError('cannotGraduate');
  return true;
}

export function applySteps(p: ViolinFamilyParams, plate: GraduationPlate, steps: Step[]): void {
  let gr = p.graduation![plate];
  for (let s of steps) {
    if (s.step === 'layout') {
      let laid = s.style === 'zones' ? zonePoints(p, plate) : gridPoints(p, s.spacing, plate);
      // both come back empty where the boundary doesn't draw, which would wipe the readings
      if (!laid.length) throw new CliError('plateNotDrawn', { plate });
      gr.points = laid;
    } else if (s.step === 'scale' || s.step === 'offset') {
      let by = s.by;
      gr.points = gr.points.map(pt => ({ ...pt, thickness: round(s.step === 'scale' ? pt.thickness * by : pt.thickness + by) }));
    } else if (s.step === 'point') {
      let loop = solveGraduation(p)?.ground?.loop;
      if (!loop) throw new CliError('plateNotDrawn', { plate });
      let at = new Pt(s.x, s.y);
      if (!pointInPolygon(at, loop)) throw new CliError('pointOffPlate', { plate, x: s.x, y: s.y });
      if (!isPointClear(gr.points, at)) throw new CliError('pointTooClose', { plate, x: s.x, y: s.y, clearance: POINT_CLEARANCE });
      gr.points = [...gr.points, { x: s.x, y: s.y, thickness: s.thickness }];
    } else {
      let all = calcZones(p, plate);
      if (!all.length) throw new CliError('plateNotDrawn', { plate });
      let zones = matchZones(all, s.zone);
      if (!zones.length) throw new CliError('noSuchZone', { plate, zone: s.zone, zones: all.map(z => z.zone) });
      let hits = gr.points.filter(pt => zones.some(z => Math.abs(z.point.x - pt.x) < ON_ZONE && Math.abs(z.point.y - pt.y) < ON_ZONE));
      if (!hits.length) throw new CliError('zoneNotLaid', { plate, zone: s.zone });
      for (let pt of hits) pt.thickness = s.thickness;
    }
    if (gr.points.some(pt => !(pt.thickness > 0))) throw new CliError('thicknessNotPositive', { plate, step: s.step });
  }
}

// `Island` is that zone alone; `Lower edge` both its sides, bass and treble
function matchZones<T extends { zone: string }>(zones: T[], name: string): T[] {
  let wanted = name.toLowerCase();
  let exact = zones.filter(z => z.zone.toLowerCase() === wanted);
  return exact.length ? exact : zones.filter(z => z.zone.toLowerCase().startsWith(wanted + ' '));
}

export function calcReadingRange(p: ViolinFamilyParams, plate: GraduationPlate): { points: number; min: number | null; max: number | null } {
  let t = (p.graduation?.[plate].points ?? []).map(pt => pt.thickness);
  return { points: t.length, min: t.length ? Math.min(...t) : null, max: t.length ? Math.max(...t) : null };
}
