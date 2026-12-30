// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { dist, offsetArcRadius, pointInPolygon, pointOnCircle, signedRadianDelta } from '../../../../helpers/math/simpleGeometry';
import { samplePathToPolyline } from '../../../../helpers/math/pathMath';
import { buildPolylineIndex, distPointToPolylineIndexed } from '../../../../helpers/math/vibeMath';
import { Pt } from '../../../../models/types';
import { calcChannelHalfWidth } from '../../../../helpers/math/archMath';
import { calcTakeoffPoint, defineChannelLoop, FlutingPanel, solveFluting } from './fluting-panel';
import { calcNeckPurflingRadius, PlateContourPanel, solveNeckPurflingArc, solvePlateContour } from '../plate-contour-panel/plate-contour-panel';
import { CornersPanel, solveCorners, solvedRibArcs } from '../corners-panel/corners-panel';
import { MainBoutsPanel } from '../main-bouts-panel/main-bouts-panel';
import { ViolinFamilyParams } from '../../violin-family-types';
import { ChannelSolve } from '../../violin-family-solves';
import { DEFAULT_VIOLIN_FAMILY_PARAMS } from '../../violin-family-seed';
import { drawFirst, tooLarge } from '../../../../docs/messages';

const blank = (): ViolinFamilyParams => JSON.parse(JSON.stringify(DEFAULT_VIOLIN_FAMILY_PARAMS));

const withPlates = (p = blank()): ViolinFamilyParams => {
  MainBoutsPanel.seed(p);
  CornersPanel.seed(p);
  PlateContourPanel.seed(p);
  return p;
};

const seeded = (p = blank()): ViolinFamilyParams => {
  withPlates(p);
  FlutingPanel.seed(p);
  return p;
};

const points = (d: string, step = 0.25): Pt[] => samplePathToPolyline(d, step, true);
const subpaths = (d: string): number => (d.match(/M/g) ?? []).length;
const closed = (d: string): boolean => {
  const q = points(d);
  // to within the join's rounding: the S is found to the square root of the precision
  return dist(q[0], q[q.length - 1]) < 1e-5;
};
const offTheLine = (q: Pt[], line: Pt[]): number[] => {
  const idx = buildPolylineIndex(line);
  return q.map(pt => distPointToPolylineIndexed(pt, idx));
};
const edges = (c: ChannelSolve) => [c.outer, c.center, c.inner];

// the seed's viol neck is a tenth of the upper bout wide, and what that does to the channel moves
// with the seed: too narrow and the plate edge itself fails, wide enough and the channel closes.
// A scenario names the neck it wants by predicate and takes the narrowest that satisfies it
const violNecked = (wanted: (p: ViolinFamilyParams) => boolean): ViolinFamilyParams => {
  for (const fraction of [0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6]) {
    const p = seeded();
    p.bouts!.useViolNeck = true;
    MainBoutsPanel.seed(p);
    p.bouts!.viol!.width = Math.round(p.bouts!.UBW * fraction);
    if (wanted(p)) return p;
  }
  throw new Error('no viol neck width gives this seed the scenario');
};

describe('the fluting solve', () => {
  it('never writes to the params', () => {
    const p = seeded();
    const snapshot = JSON.stringify(p);
    solveFluting(p);
    expect(JSON.stringify(p)).toBe(snapshot);
  });

  it('has no channel until the stage is seeded', () => {
    expect(solveFluting(blank())).toBeNull();
    expect(solveFluting(withPlates())).toBeNull();
  });

  it('seeds once: a channel a gouge cuts, a narrower one for the waist, and a larger pair for a cello', () => {
    const p = seeded();
    const g = { ...p.fluting!.top };
    expect(calcChannelHalfWidth(g.width, g.depth)).toBeGreaterThan(0);
    expect(g.cBoutWidth).toBeLessThan(g.width);
    expect(p.fluting!.flutingEdge).toBeGreaterThan(0);
    expect(p.fluting!.back).toEqual(g);

    p.fluting!.top.depth += 1;
    const edited = JSON.stringify(p);
    FlutingPanel.seed(p);
    expect(JSON.stringify(p)).toBe(edited);

    const cello = blank();
    cello.body.height = 750;
    cello.body.width = 440;
    seeded(cello);
    expect(cello.fluting!.top.width).toBeGreaterThan(g.width);
    expect(cello.fluting!.top.depth).toBeGreaterThan(g.depth);
  });
});

describe('the channel', () => {
  const p = seeded();
  const f = p.fluting!;
  const s = solveFluting(p)!;
  const edge = points(solvePlateContour(p)!.top!, 0.1);

  it('closes each of its three edges into one loop, on both plates', () => {
    expect(s.failures).toEqual([]);
    for (const channel of [s.top!, s.back!]) {
      for (const d of edges(channel)) {
        expect(subpaths(d)).toBe(1);
        expect(closed(d)).toBe(true);
        expect(d).not.toMatch(/NaN/);
      }
    }
  });

  it('runs its outer edge the fluting edge\'s width inside the plate edge, and never outside it', () => {
    const flat = points(s.flutingEdge!, 0.1);
    expect(closed(s.flutingEdge!)).toBe(true);
    expect(Math.min(...offTheLine(flat, edge))).toBeCloseTo(f.flutingEdge, 3);
    for (const channel of [s.top!, s.back!]) {
      const outer = points(channel.outer, 0.5);
      expect(Math.min(...offTheLine(outer, edge))).toBeCloseTo(f.flutingEdge, 3);
      // the fluting edge follows the corners and the channel bypasses them, so the two part there,
      // the channel on the inside
      const strays = offTheLine(outer.filter(q => !pointInPolygon(q, flat)), flat);
      expect(Math.max(0, ...strays)).toBeLessThan(0.1);
    }
  });

  it('keeps the fluting edge on the corners\' flats when the plate\'s corners are rounded', () => {
    const q = seeded();
    q.plateContour!.upperRounding = 0.3;
    q.plateContour!.lowerRounding = 0.3;
    expect(solvePlateContour(q)!.top).toMatch(/ C /);
    expect(solveFluting(q)!.flutingEdge).not.toMatch(/ C /);
  });

  it('runs its inner edge the channel\'s width inside its outer, along the bouts', () => {
    for (const plate of ['top', 'back'] as const) {
      const channel = s[plate]!;
      const width = p.fluting![plate].width;
      const outer = points(channel.outer);
      const alongTheBouts = points(channel.inner, 0.5).filter(q => q.y < 60 || q.y > p.body.height - 60);
      expect(alongTheBouts.length).toBeGreaterThan(100);
      for (const d of offTheLine(alongTheBouts, outer)) expect(d).toBeCloseTo(width, 3);
      expect(channel.innerEdgeOffset).toBeCloseTo(f.flutingEdge + width, 9);
    }
  });

  // the path's own vertices rather than samples along it, as the plates' spec does
  it('is symmetric about the centreline', () => {
    const vertices = (d: string): Pt[] => (d.match(/[MLAC][^MLAC]*/g) ?? []).map(cmd => {
      const n = cmd.slice(1).trim().split(/[\s,]+/).map(Number);
      return { x: n[n.length - 2], y: n[n.length - 1] };
    });
    for (const d of edges(s.top!)) {
      const v = vertices(d);
      for (const q of v) {
        const mirrored = { x: -q.x, y: q.y };
        expect(Math.min(...v.map(w => dist(w, mirrored)))).toBeLessThan(1e-5);
      }
    }
  });

  it('reads the gouge\'s sweep: tighter for a deeper cut, flatter for a wider one, tighter through the waist', () => {
    const deeper = seeded();
    deeper.fluting!.top.depth *= 1.5;
    const wider = seeded();
    wider.fluting!.top.width *= 1.5;
    expect(solveFluting(deeper)!.top!.sweep).toBeLessThan(s.top!.sweep);
    expect(solveFluting(wider)!.top!.sweep).toBeGreaterThan(s.top!.sweep);
    expect(s.top!.cBoutSweep).toBeLessThan(s.top!.sweep);
    // the sweep's circle passes through the chord's ends and the trough
    const g = p.fluting!.top;
    expect(Math.hypot(g.width / 2, s.top!.sweep - g.depth)).toBeCloseTo(s.top!.sweep, 9);

    const one = seeded();
    one.fluting!.top.cBoutWidth = one.fluting!.top.width;
    const single = solveFluting(one)!.top!;
    expect(single.cBoutSweep).toBe(single.sweep);
    expect(single.innerEdgeOffset_cBout).toBe(single.innerEdgeOffset);
  });

  it('narrows through the waist with the second gouge, and nowhere else', () => {
    const one = seeded();
    one.fluting!.top.cBoutWidth = one.fluting!.top.width;
    const single = solveFluting(one)!.top!;
    const C0 = solveCorners(p)!.C0!;
    const waist = (d: string) => Math.min(...points(d).filter(q => Math.abs(q.y - C0.y) < 5).map(q => Math.abs(q.x)));
    const lowerBout = (d: string) => points(d).filter(q => q.y < 60);

    expect(s.top!.innerEdgeOffset_cBout).toBeLessThan(s.top!.innerEdgeOffset);
    // the narrower channel leaves the inner edge nearer the plate edge through the waist
    expect(waist(s.top!.inner)).toBeCloseTo(waist(single.inner) + (p.fluting!.top.width - p.fluting!.top.cBoutWidth), 2);
    expect(waist(s.top!.outer)).toBeCloseTo(waist(single.outer), 3);
    // and the lower bout's inner edge is the same line with either gouge
    expect(Math.max(...offTheLine(lowerBout(s.top!.inner), points(single.inner, 0.1)))).toBeLessThan(1e-3);
  });

  it('closes past viol corners at both ends, every corner compound, and across a viol neck', () => {
    const viol = seeded();
    viol.corners!.useViolCornerUC = true;
    viol.corners!.useViolCornerLC = true;
    const compound = seeded();
    for (const key of ['U31DoubleArc', 'L31DoubleArc', 'C21DoubleArc', 'C11DoubleArc'] as const) compound.corners![key] = true;
    // a neck wide enough to carry the channel; the seed's narrow one is the failure below
    const neck = violNecked(width => solveFluting(width)!.failures.length === 0);
    for (const [label, q] of [['viol corners', viol], ['compound corners', compound], ['viol neck', neck]] as const) {
      const t = solveFluting(q)!;
      expect(t.failures, label).toEqual([]);
      for (const d of [...edges(t.top!), ...edges(t.back!)]) {
        expect(subpaths(d), label).toBe(1);
        expect(closed(d), label).toBe(true);
      }
    }
  });
});

describe('the channel at a viol corner', () => {
  it('runs on from the flank without a kink, on every edge', () => {
    for (const corner of ['useViolCornerUC', 'useViolCornerLC'] as const) {
      const p = blank();
      MainBoutsPanel.seed(p);
      CornersPanel.seed(p);
      p.corners![corner] = true;
      PlateContourPanel.seed(p);
      FlutingPanel.seed(p);
      const s = solveFluting(p)!;
      expect(s.failures).toEqual([]);
      for (const d of edges(s.top!)) {
        const q = points(d);
        const turns = q.slice(2).map((c, i) =>
          Math.abs(signedRadianDelta(Math.atan2(c.y - q[i + 1].y, c.x - q[i + 1].x) - Math.atan2(q[i + 1].y - q[i].y, q[i + 1].x - q[i].x))));
        expect(Math.max(...turns)).toBeLessThan(3 * Math.PI / 180);
      }
    }
  });
});

describe('the channel past a short corner', () => {
  // the tip run up along U2 shortens U3, and a long C2 turns the corner's underside slowly: the S
  // from U2's end dips into the flat, which the maker judges by eye, and the channel still closes
  it('draws and closes, at every takeoff', () => {
    for (const upperBout of [0, 10, 20]) {
      const p = seeded();
      p.corners!.UCr.y += 24;
      p.corners!.C2R *= 5;
      // run on past the tip, an arc this long would draw the plate's corner out until it crossed itself
      p.plateContour!.C2Cutoff = 0;
      p.fluting!.takeoff.upperBout = upperBout;
      const s = solveFluting(p)!;
      expect(s.failures).toEqual([]);
      for (const d of edges(s.top!)) expect(closed(d)).toBe(true);
    }
  });
});

describe('the takeoffs', () => {
  const ends = (p: ViolinFamilyParams) => {
    const rib = solvedRibArcs(p)!;
    const at = p.body.overhang + p.body.rib - p.fluting!.flutingEdge;
    const U2 = offsetArcRadius(rib.U2!, at);
    const C0 = offsetArcRadius(rib.C0, -at);
    return { U2: pointOnCircle(U2, U2.end), C0upper: pointOnCircle(C0, C0.start), C0lower: pointOnCircle(C0, C0.end) };
  };
  const kink = (q: Pt[]) => Math.max(...q.slice(2).map((c, i) =>
    Math.abs(signedRadianDelta(Math.atan2(c.y - q[i + 1].y, c.x - q[i + 1].x) - Math.atan2(q[i + 1].y - q[i].y, q[i + 1].x - q[i].x)))));

  it('at 0 leave from where each corner begins', () => {
    const p = seeded();
    const outer = points(solveFluting(p)!.top!.outer, 0.5);
    const e = ends(p);
    expect(Math.max(...offTheLine([e.U2, e.C0upper, e.C0lower], outer))).toBeLessThan(0.01);
  });

  it('leave the fluting edge where they say, that far back along it, without a kink', () => {
    const p = seeded();
    p.fluting!.takeoff = { upperBout: 8, upperCBout: 6, lowerBout: 12, lowerCBout: 10 };
    const s = solveFluting(p)!;
    expect(s.failures).toEqual([]);
    const rib = solvedRibArcs(p)!;
    const outer = points(s.top!.outer, 0.25);
    const flat = points(s.flutingEdge!, 0.1);
    const at = (['upperBout', 'upperCBout', 'lowerBout', 'lowerCBout'] as const).map(k => calcTakeoffPoint(p, rib, k)!);
    expect(Math.max(...offTheLine(at, outer))).toBeLessThan(0.01);
    expect(Math.max(...offTheLine(at, flat))).toBeLessThan(0.01);
    const e = ends(p);
    expect(dist(at[0], e.U2)).toBeGreaterThan(7.9);
    expect(dist(at[1], e.C0upper)).toBeGreaterThan(5.9);
    expect(dist(at[3], e.C0lower)).toBeGreaterThan(9.9);
    expect(kink(outer)).toBeLessThan(3 * Math.PI / 180);
  });

  it('keep the channel\'s inner edge inside its outer at every corner, a viol\'s included', () => {
    for (const corner of [null, 'useViolCornerUC', 'useViolCornerLC'] as const) {
      const p = blank();
      MainBoutsPanel.seed(p);
      CornersPanel.seed(p);
      if (corner) p.corners![corner] = true;
      PlateContourPanel.seed(p);
      FlutingPanel.seed(p);
      const s = solveFluting(p)!;
      expect(s.failures).toEqual([]);
      const outer = points(s.top!.outer, 0.25);
      expect(points(s.top!.inner, 0.5).every(q => pointInPolygon(q, outer))).toBe(true);
    }
  });

  it('run on into the corner along the fluting edge itself, the channel nested and without a kink', () => {
    const keys = ['upperBout', 'upperCBout', 'lowerBout', 'lowerCBout'] as const;
    const forward = { upperBout: -8, upperCBout: -6, lowerBout: -10, lowerCBout: -10 };
    for (const corners of [{}, { useViolCornerUC: true }, { useViolCornerLC: true }, { L31DoubleArc: true, U31DoubleArc: true, C11DoubleArc: true, C21DoubleArc: true }]) {
      const p = blank();
      MainBoutsPanel.seed(p);
      CornersPanel.seed(p);
      Object.assign(p.corners!, corners);
      PlateContourPanel.seed(p);
      FlutingPanel.seed(p);
      const rib = solvedRibArcs(p)!;
      const from = keys.map(k => calcTakeoffPoint(p, rib, k)!);
      p.fluting!.takeoff = { ...forward };
      const s = solveFluting(p)!;
      expect(s.failures).toEqual([]);
      for (const d of edges(s.top!)) expect(closed(d)).toBe(true);
      const at = keys.map(k => calcTakeoffPoint(p, rib, k)!);
      const outer = points(s.top!.outer, 0.25);
      expect(Math.max(...offTheLine(at, points(s.flutingEdge!, 0.1)))).toBeLessThan(0.01);
      expect(Math.max(...offTheLine(at, outer))).toBeLessThan(0.01);
      keys.forEach((k, i) => {
        const tip = k.startsWith('upper') ? p.corners!.UCr : p.corners!.LCr;
        expect(dist(at[i], tip)).toBeLessThan(dist(from[i], tip));
        expect(dist(at[i], from[i])).toBeLessThanOrEqual(-forward[k] + 1e-6);
        expect(dist(at[i], from[i])).toBeGreaterThan(-0.8 * forward[k]);
      });
      const center = points(s.top!.center, 0.25);
      expect(points(s.top!.center, 1).every(q => pointInPolygon(q, outer))).toBe(true);
      expect(points(s.top!.inner, 1).every(q => pointInPolygon(q, center))).toBe(true);
      expect(kink(outer)).toBeLessThan(3 * Math.PI / 180);
    }
  });

  it('run off their runs, or so far into a corner that the gouge can\'t follow, fail rather than drawing', () => {
    const takeoffs = [
      [{ lowerBout: 1e4 }, 'lowerBout'], [{ lowerCBout: 1e3, upperCBout: 1e3 }, 'upperCBout'], [{ lowerBout: -1e4 }, 'lowerBout'],
      [{ upperCBout: -100 }, 'upperCBout'], [{ upperBout: -16, lowerBout: -20 }, 'lowerBout'],
    ] as const;
    for (const [takeoff, blamed] of takeoffs) {
      const p = seeded();
      Object.assign(p.fluting!.takeoff, takeoff);
      const s = solveFluting(p)!;
      expect(s.top).toBeNull();
      expect(new Set(s.failures.map(f => f.field))).toEqual(new Set([`fluting.takeoff.${blamed}`]));
    }
  });
});

describe('the channel across a viol neck', () => {
  const p = violNecked(q => solveFluting(q)!.failures.length === 0);
  const pc = p.plateContour!;
  const rib = solvedRibArcs(p)!;
  const r = calcNeckPurflingRadius(p, rib)!;
  const t = solveFluting(p)!;
  const top = (d: string) => Math.max(...points(d).map(q => q.y));
  const crown = top(solvePlateContour(p)!.purfling!);

  it('crosses on the purfling\'s arc, each edge its own distance in from it', () => {
    const w = calcChannelHalfWidth(p.fluting!.top.width, p.fluting!.top.depth);
    const edge = p.fluting!.flutingEdge;
    for (const [d, delta] of [[t.flutingEdge!, edge], [t.top!.outer, edge], [t.top!.center, edge + w], [t.top!.inner, edge + 2 * w]] as const) {
      if (r + pc.purflingOffset - delta <= 0) continue;
      expect(top(d)).toBeCloseTo(crown + pc.purflingOffset - delta, 2);
    }
  });

  it('meets on the centreline in a point once an edge runs in past the arc\'s centre, and still closes', () => {
    const inset = p.body.overhang + p.body.rib;
    const deep = inset - pc.purflingOffset - r - 2;
    const neck = solveNeckPurflingArc(p, rib, deep, r)!;
    expect(neck.arc).toBeNull();
    const V0 = { x: rib.V0!.x, y: rib.V0!.y, r: rib.V0!.r - deep };
    expect(pointOnCircle(V0, neck.v0Start).x).toBeCloseTo(0, 9);
    const loop = defineChannelLoop(p, rib, deep, deep, r);
    expect(loop.path).not.toBeNull();
    expect(subpaths(loop.path!)).toBe(1);
    expect(closed(loop.path!)).toBe(true);
  });

  it('fails the channel until the purfling solves, as it follows the purfling\'s arc', () => {
    const q: ViolinFamilyParams = JSON.parse(JSON.stringify(p));
    q.plateContour!.neckPurflingRadius = 0;
    const s = solveFluting(q)!;
    expect(s.top).toBeNull();
    expect(s.back).toBeNull();
    expect(s.failures.length).toBeGreaterThan(0);
  });
});

describe('what cannot be cut', () => {
  it('fails the plate whose channel no gouge cuts, deeper than half its width, and leaves the other', () => {
    const p = seeded();
    p.fluting!.top.depth = p.fluting!.top.width;
    const s = solveFluting(p)!;
    expect(s.failures.map(f => f.field)).toEqual(['fluting.top.depth']);
    expect(s.failures[0].message).toBe(tooLarge('Top plate', 'channel depth', p.fluting!.top.width / 2));
    expect(s.top).toBeNull();
    expect(s.back).not.toBeNull();
  });

  it('fails the plate whose C bout channel no gouge cuts this deep, until it is widened', () => {
    const p = seeded();
    p.fluting!.back.cBoutWidth = p.fluting!.back.depth;
    expect(solveFluting(p)!.failures.map(f => f.field)).toEqual(['fluting.back.cBoutWidth']);
    p.fluting!.back.cBoutWidth = p.fluting!.back.width;
    expect(solveFluting(p)!.failures).toEqual([]);
  });

  it('fails a plate while one of its gouge fields is cleared, and both while the fluting edge is', () => {
    const p = seeded();
    (p.fluting!.top as any).width = null;
    let s = solveFluting(p)!;
    expect(s.failures.map(f => f.field)).toEqual(['fluting.top.width']);
    expect(s.back).not.toBeNull();

    const q = seeded();
    (q.fluting as any).flutingEdge = null;
    s = solveFluting(q)!;
    expect(s.failures.map(f => f.field)).toEqual(['fluting.flutingEdge']);
    expect(s.flutingEdge).toBeNull();
    q.fluting!.flutingEdge = -1;
    expect(solveFluting(q)!.failures.map(f => f.field)).toEqual(['fluting.flutingEdge']);
  });

  it('fails everything, once, while the plate edge has not solved', () => {
    const p = seeded();
    p.corners!.U3R = 1;
    const s = solveFluting(p)!;
    expect(s.failures).toHaveLength(1);
    expect(s.failures[0].message).toBe(drawFirst('Fluting', 'plate contour'));
    expect(s.flutingEdge).toBeNull();
    expect(s.top).toBeNull();
  });
});

describe('the channel round a cornerless body', () => {
  const cornerless = (): ViolinFamilyParams => {
    const p = blank();
    MainBoutsPanel.seed(p);
    CornersPanel.seed(p);
    p.corners!.cornerless = true;
    PlateContourPanel.seed(p);
    FlutingPanel.seed(p);
    return p;
  };
  const solvedTop = (p: ViolinFamilyParams): { edge: string; top: ChannelSolve } => {
    const s = solveFluting(p)!;
    expect(s.failures).toEqual([]);
    return { edge: s.flutingEdge!, top: s.top! };
  };

  it('is a plain offset where one width goes all the way round, wherever the takeoffs are', () => {
    const p = cornerless();
    p.fluting!.top.cBoutWidth = p.fluting!.top.width;
    p.fluting!.takeoff.upperBout = 4;
    const { edge, top } = solvedTop(p);
    for (const apart of offTheLine(points(top.inner), points(edge))) expect(Math.abs(apart - p.fluting!.top.width)).toBeLessThan(0.01);
  });

  it('follows the fluting edge and tapers from one width to the other without a jog', () => {
    const p = cornerless();
    const { edge, top } = solvedTop(p);
    const { width, cBoutWidth } = p.fluting!.top;
    for (const d of edges(top)) expect(closed(d) && subpaths(d) === 1).toBe(true);
    expect(Math.max(...offTheLine(points(top.outer), points(edge)))).toBeLessThan(0.01);

    // up the right side from the widest point of the lower bout to the waist, the width only shrinks
    const waist = solveCorners(p)!.C0!.y;
    const widest = solveCorners(p)!.L1!.y;
    const side = points(top.inner).filter(q => q.x > 0 && q.y > widest && q.y < waist).sort((a, b) => a.y - b.y);
    const widths = offTheLine(side, points(edge));
    for (let i = 1; i < widths.length; i++) expect(widths[i]).toBeLessThan(widths[i - 1] + 0.01);
    expect(widths[0]).toBeCloseTo(width, 1);
    expect(widths.at(-1)).toBeCloseTo(cBoutWidth, 1);
  });

  it('starts the taper sooner for a takeoff', () => {
    const p = cornerless();
    const rib = solvedRibArcs(p)!;
    const before = calcTakeoffPoint(p, rib, 'upperBout')!;
    p.fluting!.takeoff.upperBout = 6;
    expect(calcTakeoffPoint(p, rib, 'upperBout')!.y).toBeGreaterThan(before.y);
    solvedTop(p);
  });
});
