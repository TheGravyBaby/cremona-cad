// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { dist, pointOnCircle } from '../../../../helpers/math/simpleGeometry';
import { samplePathToPolyline } from '../../../../helpers/math/pathMath';
import { cubicPointAt, CubicSpan, spansPointAtY } from '../../../../helpers/math/vibeMath';
import { Pt } from '../../../../models/types';
import {
  calcPegboxCavity, calcPegboxHipHeight, pegboxWidthAt, buildScrollBackStrip, buildScrollBackViewStrokes, buildScrollCompassWalk, buildScrollFrontViewStrokes, calcScrollPathStretches, calcScrollWidthStations,
  solveScrollWidths,
} from './scroll-widths-panel';
import { VolutePanel } from '../volute-panel/volute-panel';
import { NeckPanel } from '../neck-panel/neck-panel';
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

const whole = (p: ViolinFamilyParams): ScrollSolve => {
  const w = solveScrollWidths(p)!;
  expect(w.scroll.failures).toEqual([]);
  expect(w.failures).toEqual([]);
  return w.scroll;
};

describe('the scroll widths', () => {
  it('never write to the params', () => {
    const p = seeded();
    const snapshot = JSON.stringify(p);
    solveScrollWidths(p);
    expect(JSON.stringify(p)).toBe(snapshot);
  });

  it('seed the hips on the duck tail\'s round, the path starting on its top', () => {
    const p = seeded();
    const s = whole(p);
    const round = pointOnCircle(s.B4!, s.B4!.start).y + p.scroll!.widths.duckTail / 2;
    expect(calcPegboxHipHeight(p)).toBeCloseTo(round, 9);
    expect(calcScrollPathStretches(p, s).back[0][0].y).toBeCloseTo(round, 3);
  });

  it('run the duck tail\'s round on straight up to the foot, the path starting there', () => {
    const p = seeded();
    p.scroll!.duckTailStraight = 6;
    const s = whole(p);
    const r = p.scroll!.widths.duckTail / 2;
    const round = pointOnCircle(s.B4!, s.B4!.start).y + r;
    expect(calcScrollPathStretches(p, s).back[0][0].y).toBeCloseTo(round + 6, 3);
    expect(calcScrollWidthStations(p, s).find(st => st.key === 'duckTail')!.at.y).toBeCloseTo(round, 3);
    const straight = samplePathToPolyline(buildScrollBackStrip(p, s).d, 0.1).filter(pt => Math.abs(pt.x - r) < 1e-6).map(pt => pt.y);
    expect(Math.max(...straight) - Math.min(...straight)).toBeGreaterThan(0);
  });

  it('end the compass walk and the back strip in the throat, where the pegbox\'s front lands on the volute', () => {
    const p = seeded();
    const s = whole(p);
    const walk = buildScrollCompassWalk(p, s);
    const strip = buildScrollBackStrip(p, s);
    expect(dist(walk.stations.at(-1)!.at, pointOnCircle(s.F3!, s.F3!.start))).toBeLessThan(1e-6);
    const across = samplePathToPolyline(strip.d, 0.1).filter(pt => Math.abs(pt.y - strip.length) < 1e-6).map(pt => pt.x);
    // read off samples 0.1 apart, so the corner is only found that closely
    expect(Math.abs(Math.max(...across) - walk.stations.at(-1)!.half)).toBeLessThan(0.1);
    // the compass cuts the bends short, so it never measures more than the strip
    expect(walk.length).toBeLessThan(strip.length);
  });

  it('set the front at the nut, the hips and the throat, tapering by height between', () => {
    const p = seeded();
    const s = whole(p);
    const w = p.scroll!.widths;
    expect(pegboxWidthAt(p, s, p.neck!.nutHeight)).toBe(p.neck!.nutWidth);
    expect(pegboxWidthAt(p, s, calcPegboxHipHeight(p))).toBeCloseTo(w.hip, 9);
    expect(pegboxWidthAt(p, s, pointOnCircle(s.F3!, s.F3!.end).y)).toBeCloseTo(w.throat, 9);
  });

  it('mark each width at its station, the back\'s up the path in order', () => {
    const p = seeded();
    const s = whole(p);
    const stations = calcScrollWidthStations(p, s);
    const w = p.scroll!.widths;
    for (const st of stations) if (st.key !== 'neck' && st.key !== 'nut' && st.key !== 'hip') expect(st.width).toBe(w[st.key]);
    const crown = stations.find(st => st.key === 'crown')!;
    const poll = stations.find(st => st.key === 'poll')!;
    expect(crown.at.y).toBeGreaterThan(poll.at.y);
  });

  it('cut the path at the crown and the turns into stretches that only rise or only fall, each starting where the last ended', () => {
    const p = seeded();
    const on = calcScrollPathStretches(p, whole(p));
    const order = [on.back, on.turn1Front, on.turn2Back, on.turn2Front, on.turn3Back, on.turn3Front];
    order.forEach((stretch, i) => {
      const rising = i % 2 === 0;
      const pts = stretch.flatMap(span => Array.from({ length: 21 }, (_, k) => cubicPointAt(span, k / 20)));
      for (let k = 1; k < pts.length; k++) {
        const dy = pts[k].y - pts[k - 1].y;
        expect(rising ? dy : -dy, `stretch ${i} at ${k}`).toBeGreaterThan(-1e-6);
      }
      for (let k = 1; k < stretch.length; k++) expect(stretch[k][0]).toEqual(stretch[k - 1][3]);
      if (i) expect(stretch[0][0]).toEqual(order[i - 1].at(-1)![3]);
    });
  });

  it('hollow the pegbox from the nut\'s top to the end of the front\'s straight, inside the wood', () => {
    const p = seeded();
    const s = whole(p);
    const cavity = calcPegboxCavity(p, s)!;
    expect(cavity[0]).toEqual(new Pt(0, p.neck!.nutHeight));
    for (const pt of cavity.slice(1, -1)) expect(pt.x).toBeLessThan(0);
  });

  it('draw both views, the back and front each with their turns and the nut in front', () => {
    const p = seeded();
    const s = whole(p);
    const place = (x: number, y: number) => new Pt(x, y);
    const back = buildScrollBackViewStrokes(p, s, place, -20);
    const front = buildScrollFrontViewStrokes(p, s, place, -20);
    expect(back.back.length).toBeGreaterThan(0);
    expect(back.turns.length).toBeGreaterThan(0);
    expect(front.turns.length).toBeGreaterThan(0);
    expect(front.nut.length).toBe(1);
  });

  it('report what Ceruti pushed into place: an eye narrower than the turn outside it, a crown past the poll, hips below the duck tail', () => {
    for (const [edit, blamed] of [
      [(p: ViolinFamilyParams) => { p.scroll!.widths.eye = p.scroll!.widths.turn2Bottom - 1; }, 'scroll.widths.eye'],
      [(p: ViolinFamilyParams) => { p.scroll!.widths.crown = p.scroll!.widths.poll + 1; }, 'scroll.widths.poll'],
      [(p: ViolinFamilyParams) => { p.scroll!.widths.foot = p.scroll!.widths.duckTail - 1; }, 'scroll.widths.foot'],
      [(p: ViolinFamilyParams) => { p.scroll!.hipHeight = -20; }, 'scroll.hipHeight'],
    ] as const) {
      const p = seeded();
      edit(p);
      const w = solveScrollWidths(p)!;
      expect(w.failures.map(f => f.field)).toEqual([blamed]);
    }
  });

  it("take turns that narrow: from behind, the first turn's front shows below the top of a second turn narrower than it", () => {
    const p = seeded();
    const w = p.scroll!.widths;
    w.turn1Bottom = w.turn2Bottom - 2;
    w.turn2Top = w.crown + 2;
    const s = whole(p);
    const on = calcScrollPathStretches(p, s);
    const top = on.turn2Back.at(-1)![3];
    const half = (stretch: CubicSpan[], y: number) => spansPointAtY(stretch, y)?.x ?? 0;
    const back = buildScrollBackViewStrokes(p, s, (x, y) => new Pt(x, y), -20);
    const shown = back.turns.flatMap(st => 'd' in st ? samplePathToPolyline(st.d, 0.25).map(pt => new Pt(Math.abs(pt.x), pt.y)) : []);
    const past = shown.filter(pt => pt.y < top.y - 1
      && Math.abs(pt.x - half(on.turn1Front, pt.y)) < 0.05
      && pt.x > Math.max(half(on.back, pt.y), half(on.turn2Back, pt.y)) + 0.5);
    expect(past.length).toBeGreaterThan(0);
  });

  it('report a cleared width, and nothing past a side that didn\'t solve', () => {
    const p = seeded();
    (p.scroll!.widths as any).eye = null;
    expect(solveScrollWidths(p)!.failures.map(f => f.field)).toEqual(['scroll.widths.eye']);
    const q = seeded();
    q.scroll!.hang = 200;
    const w = solveScrollWidths(q)!;
    expect(w.scroll.failures.length).toBeGreaterThan(0);
    expect(w.failures).toEqual([]);
  });
});
