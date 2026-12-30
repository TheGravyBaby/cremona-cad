// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { angleFromCenter, angleWithinSweep, dist, pointOnCircle } from '../../../../helpers/math/simpleGeometry';
import { Arc, Pt } from '../../../../models/types';
import { calcSideScrollBounds, defineSideScrollPath, calcScrollLines, solveScroll } from './pegbox-panel';
import { pathsBounds } from '../../../../helpers/math/pathMath';
import { calcScrollExtent, VolutePanel } from '../volute-panel/volute-panel';
import { NeckPanel, calcNeckTaper } from '../neck-panel/neck-panel';
import { LongArchingPanel } from '../long-arching-panel/long-arching-panel';
import { FlutingPanel } from '../fluting-panel/fluting-panel';
import { PlateContourPanel } from '../plate-contour-panel/plate-contour-panel';
import { CornersPanel } from '../corners-panel/corners-panel';
import { MainBoutsPanel } from '../main-bouts-panel/main-bouts-panel';
import { ViolinFamilyParams } from '../../violin-family-types';
import { ScrollSolve } from '../../violin-family-solves';
import { DEFAULT_VIOLIN_FAMILY_PARAMS } from '../../violin-family-seed';

const blank = (): ViolinFamilyParams => JSON.parse(JSON.stringify(DEFAULT_VIOLIN_FAMILY_PARAMS));

const seeded = (p = blank()): ViolinFamilyParams => {
  for (const panel of [MainBoutsPanel, CornersPanel, PlateContourPanel, FlutingPanel, LongArchingPanel, NeckPanel, VolutePanel]) panel.seed(p);
  return p;
};

const solved = (p: ViolinFamilyParams): ScrollSolve => {
  const s = solveScroll(p)!;
  expect(s.failures).toEqual([]);
  return s;
};

const end = (a: Arc) => pointOnCircle(a, a.end);
const start = (a: Arc) => pointOnCircle(a, a.start);
const meets = (a: Pt, b: Pt) => expect(dist(a, b)).toBeLessThan(1e-9);
// the heading of an arc at an angle, counterclockwise
const heading = (angle: number) => new Pt(-Math.sin(angle), Math.cos(angle));
// the nape leaves the neck's back along it: on the back, which leans off the fingerboard plane with
// the neck's taper, and heading up it
const tangentToBack = (p: ViolinFamilyParams, nape: Arc) => {
  const taper = calcNeckTaper(p);
  const at = start(nape);
  const h = heading(nape.start);
  expect(at.x).toBeCloseTo(-p.neck!.upperThickness + taper * at.y, 9);
  expect(h.x - taper * h.y).toBeCloseTo(0, 9);
};
// a neck thickening well toward the heel, so a square back would miss
const tapered = () => {
  const q = seeded();
  q.neck!.lowerThickness = q.neck!.upperThickness + 6;
  expect(calcNeckTaper(q)).toBeGreaterThan(0.02);
  return q;
};

describe('the scroll solve', () => {
  it('never writes to the params', () => {
    const p = seeded();
    const snapshot = JSON.stringify(p);
    solveScroll(p);
    expect(JSON.stringify(p)).toBe(snapshot);
  });

  it('solves the seeded scroll whole, F1 sharing B4\'s centre as on the Betts', () => {
    const p = seeded();
    const s = solved(p);
    expect(Math.abs(s.F1!.x - s.B4!.x)).toBeLessThan(0.5);
    expect(calcScrollExtent(s).height).toBeGreaterThan(calcScrollExtent(s).width);
    expect(defineSideScrollPath(p, s)).toContain(' A ');
  });

  it('boxes the side off its arcs, round everything the drawn path reaches and no further', () => {
    const p = seeded();
    const s = solved(p);
    const exact = calcSideScrollBounds(p, s);
    const sampled = pathsBounds([defineSideScrollPath(p, s)]);
    for (const k of ['minX', 'minY'] as const) expect(exact[k]).toBeLessThanOrEqual(sampled[k] + 1e-9);
    for (const k of ['maxX', 'maxY'] as const) expect(exact[k]).toBeGreaterThanOrEqual(sampled[k] - 1e-9);
    for (const k of ['minX', 'minY', 'maxX', 'maxY'] as const) expect(Math.abs(exact[k] - sampled[k])).toBeLessThan(0.01);
  });
});

describe('the back', () => {
  const p = seeded();
  const v = p.scroll!;
  const s = solved(p);

  it('runs the straight on from B2\'s end along its heading', () => {
    const [a, b] = calcScrollLines(p, s).B3!;
    meets(a, end(s.B2!));
    expect(dist(a, b)).toBeCloseTo(v.B3Length, 9);
    const h = heading(s.B2!.end);
    expect(((b.x - a.x) * h.x + (b.y - a.y) * h.y) / v.B3Length).toBeCloseTo(1, 9);
  });

  it('turns B4 back the other way from the straight\'s foot, down to the hang below the nut', () => {
    meets(end(s.B4!), calcScrollLines(p, s).B3![1]);
    expect(start(s.B4!).y).toBeCloseTo(-v.hang, 9);
  });

  it('lets a negative hang lift the duck tail above the nut', () => {
    const q = seeded();
    q.scroll!.hang = -3;
    expect(start(solved(q).B4!).y).toBeCloseTo(3, 9);
  });

  it('runs square from the duck tail to the neck\'s back, the nape filleting it in', () => {
    const [a, b] = calcScrollLines(p, s).B5!;
    meets(a, start(s.B4!));
    expect(b.y).toBeCloseTo(a.y, 9);
    meets(b, end(s.B6!));
    const q = tapered();
    const t = solved(q);
    expect(end(t.B6!).y).toBeCloseTo(start(t.B4!).y, 9);
    tangentToBack(q, t.B6!);
  });

  it('tips the line up toward the neck\'s back by the nape angle, the nape tangent to it and the back', () => {
    const q = tapered();
    q.scroll!.B5Angle = 15;
    const t = solved(q);
    const [a, b] = calcScrollLines(q, t).B5!;
    meets(a, start(t.B4!));
    meets(b, end(t.B6!));
    const tilt = 15 * Math.PI / 180;
    expect(Math.atan2(b.y - a.y, b.x - a.x)).toBeCloseTo(tilt, 9);
    const h = heading(t.B6!.end);
    expect(h.x * (b.y - a.y) - h.y * (b.x - a.x)).toBeCloseTo(0, 9);
    tangentToBack(q, t.B6!);
  });

  it('reports a B4 that never comes down to the hang, and stops the back there', () => {
    const q = seeded();
    q.scroll!.hang = 200;
    const t = solveScroll(q)!;
    expect(t.B4).toBeNull();
    expect(t.B6).toBeNull();
    expect(t.failures.map(f => f.field)).toEqual(['scroll.B4R']);
    // the straight before it still draws
    expect(calcScrollLines(q, t).B3).not.toBeNull();
  });
});

describe('the front', () => {
  const p = seeded();
  const v = p.scroll!;
  const s = solved(p);

  it('runs up the flat from the nut\'s top, F1 turning back, the straight on, and F3 up into the spiral', () => {
    const [a, b] = calcScrollLines(p, s).F0!;
    expect(a.y).toBe(p.neck!.nutHeight);
    expect(b.y - a.y).toBe(v.F0Length);
    meets(start(s.F1!), b);
    const [c, d] = calcScrollLines(p, s).F2!;
    meets(c, end(s.F1!));
    meets(end(s.F3!), d);
    // F3 stops on a drawn arc of the spiral
    const top = start(s.F3!);
    const on = s.spiral!.some(arc => Math.abs(dist(arc, top) - arc.r) < 1e-6 && angleWithinSweep(angleFromCenter(arc, top), arc.start, arc.end));
    expect(on).toBe(true);
  });

  it('reports an F3 that never meets the spiral, the back untouched', () => {
    const q = seeded();
    q.scroll!.F3R = 0.5;
    q.scroll!.F1Sweep = 10;
    const t = solveScroll(q)!;
    expect(t.F3).toBeNull();
    expect(t.B6).not.toBeNull();
    expect(t.failures.map(f => f.field)).toEqual(['scroll.F3R']);
  });

  it('stops the front at a cleared flat', () => {
    const q = seeded();
    (q.scroll as any).F0Length = null;
    const t = solveScroll(q)!;
    expect(t.F1).toBeNull();
    expect(t.failures.map(f => f.field)).toEqual(['scroll.F0Length']);
    expect(calcScrollLines(q, t).F2).toBeNull();
  });
});
