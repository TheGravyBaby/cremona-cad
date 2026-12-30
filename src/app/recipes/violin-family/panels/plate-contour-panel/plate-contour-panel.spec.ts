// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { dist, pointInPolygon, pointOnCircle, signedRadianDelta, TURN } from '../../../../helpers/math/simpleGeometry';
import { samplePathToPolyline } from '../../../../helpers/math/pathMath';
import { buildPolylineIndex, distPointToPolylineIndexed, outlineCrossingsAtY, polylineCrossingsAtY } from '../../../../helpers/math/vibeMath';
import { Arc, Pt } from '../../../../models/types';
import { calcNeckPurflingRange, PlateContourPanel, solveNeckPurflingArc, solvePlateContour } from './plate-contour-panel';
import { CornersPanel, solveCorners, calcCornerTurn, solvedRibArcs } from '../corners-panel/corners-panel';
import { calcViolNeckCap, MainBoutsPanel } from '../main-bouts-panel/main-bouts-panel';
import { ViolinFamilyParams } from '../../violin-family-types';
import { DEFAULT_VIOLIN_FAMILY_PARAMS } from '../../violin-family-seed';
import { drawFirst } from '../../../../docs/messages';

const blank = (): ViolinFamilyParams => JSON.parse(JSON.stringify(DEFAULT_VIOLIN_FAMILY_PARAMS));

const withCenterBout = (): ViolinFamilyParams => {
  const p = blank();
  MainBoutsPanel.seed(p);
  CornersPanel.seed(p);
  return p;
};

const seeded = (): ViolinFamilyParams => {
  const p = withCenterBout();
  PlateContourPanel.seed(p);
  return p;
};

const rounding = (r: number): ViolinFamilyParams => {
  const p = seeded();
  p.plateContour!.upperRounding = r;
  p.plateContour!.lowerRounding = r;
  return p;
};

const points = (d: string): Pt[] => samplePathToPolyline(d, 0.25, true);
const subpaths = (d: string): number => (d.match(/M/g) ?? []).length;
const closed = (d: string): boolean => {
  const q = points(d);
  return dist(q[0], q[q.length - 1]) < 1e-6;
};
const top = (q: Pt[]) => Math.max(...q.map(pt => pt.y));
const span = (arc: Arc) => Math.abs(signedRadianDelta(arc.end - arc.start));
const offTheLine = (q: Pt[], line: Pt[]) => {
  const idx = buildPolylineIndex(line);
  return Math.max(...q.map(pt => distPointToPolylineIndexed(pt, idx)));
};

describe('the plate contour solve', () => {
  it('never writes to the params', () => {
    const p = seeded();
    const snapshot = JSON.stringify(p);
    solvePlateContour(p);
    expect(JSON.stringify(p)).toBe(snapshot);
  });

  it('has no plates until the stage is seeded', () => {
    expect(solvePlateContour(blank())).toBeNull();
    expect(solvePlateContour(withCenterBout())).toBeNull();
  });

  it('seeds nothing until the C bout has solved, and once only', () => {
    const q = withCenterBout();
    q.bouts!.C0R = 5;
    q.bouts!.useKellyC0 = true;
    PlateContourPanel.seed(q);
    expect(q.plateContour).toBeUndefined();

    const p = seeded();
    p.plateContour!.U3Cutoff += 3;
    const edited = JSON.stringify(p);
    PlateContourPanel.seed(p);
    expect(JSON.stringify(p)).toBe(edited);
  });

  it('seeds every cutoff running the corner on, never back, and the compound ones to the same run along the edge', () => {
    const p = seeded();
    const pc = p.plateContour!;
    const inset = p.body.overhang + p.body.rib;
    const k = p.corners!;
    for (const key of ['U3Cutoff', 'C2Cutoff', 'C1Cutoff', 'L3Cutoff'] as const) expect(pc[key]).toBeGreaterThan(0);
    expect(pc.U31Cutoff * (k.U31R - inset)).toBeCloseTo(pc.U3Cutoff * (k.U3R - inset), 9);
    expect(pc.L31Cutoff * (k.L31R - inset)).toBeCloseTo(pc.L3Cutoff * (k.L3R - inset), 9);
  });
});

describe('the plates', () => {
  const p = seeded();
  const pc = p.plateContour!;
  const s = solvePlateContour(p)!;
  const inset = p.body.overhang + p.body.rib;
  const edge = points(s.top!);

  it('close each into one loop', () => {
    expect(s.failures).toEqual([]);
    for (const d of [s.top!, s.back!]) {
      expect(subpaths(d)).toBe(1);
      expect(closed(d)).toBe(true);
    }
  });

  it('stand the inset off the rib outline: the top plate fills the body box', () => {
    expect(Math.max(...edge.map(q => q.x))).toBeCloseTo(p.body.width / 2, 3);
    expect(Math.min(...edge.map(q => q.x))).toBeCloseTo(-p.body.width / 2, 3);
    expect(top(edge)).toBeCloseTo(p.body.height, 3);
    expect(Math.min(...edge.map(q => q.y))).toBeCloseTo(0, 3);
  });

  // the path's own vertices rather than samples along it: the cutoff leaves a sharp kink where the
  // flat meets the corner arc, and equal-step samples cut that kink differently from each side
  it('are symmetric about the centreline', () => {
    const vertices = (d: string): Pt[] => (d.match(/[MLAC][^MLAC]*/g) ?? []).map(cmd => {
      const n = cmd.slice(1).trim().split(/[\s,]+/).map(Number);
      return { x: n[n.length - 2], y: n[n.length - 1] };
    });
    // to a micron: the two sides' handovers between tangent arcs are found to the square root of
    // the rounding
    const v = vertices(s.top!);
    for (const q of v) {
      const mirrored = { x: -q.x, y: q.y };
      expect(Math.min(...v.map(w => dist(w, mirrored)))).toBeLessThan(1e-5);
    }
  });

  it('run each corner arc on past the rib corner by its cutoff, along the arc\'s own travel', () => {
    const c = solveCorners(p)!;
    for (const [outer, inner, cutoff] of [[s.corners.U3, c.U3, pc.U3Cutoff], [s.corners.C2, c.C2, pc.C2Cutoff], [s.corners.C1, c.C1, pc.C1Cutoff], [s.corners.L3, c.L3, pc.L3Cutoff]] as const) {
      const dir = Math.sign(signedRadianDelta(inner!.end - inner!.start));
      expect(dir * signedRadianDelta(outer!.end - inner!.end) / TURN.degree).toBeCloseTo(cutoff, 9);
      expect(span(outer!)).toBeGreaterThan(span(inner!));
      expect(Math.abs(outer!.r - inner!.r)).toBeCloseTo(inset, 9);
    }
  });

  it('cut each corner across a flat between its two arcs, with a curve instead once rounded', () => {
    expect(s.top).toMatch(/ L /);
    expect(s.top).not.toMatch(/ C /);
    const rounded = solvePlateContour(rounding(0.3))!;
    expect(rounded.top).toMatch(/ C /);
    expect(subpaths(rounded.top!)).toBe(1);
  });

  // the surface reads the pieces, the templates the path: through the corners, where the flats or
  // their rounding are, the two have to be the one edge
  it('hand the surface the same edge they draw, flats or rounding', () => {
    const rounded = solvePlateContour(rounding(0.3))!;
    for (const [d, pieces] of [[s.top!, s.topPieces!], [s.back!, s.backPieces!], [rounded.top!, rounded.topPieces!], [rounded.back!, rounded.backPieces!]] as const) {
      const drawn = samplePathToPolyline(d, 0.01);
      const ys = drawn.map(q => q.y);
      for (let y = Math.min(...ys) + 0.13; y < Math.max(...ys); y += 1.7) {
        const read = outlineCrossingsAtY(pieces, y);
        // the sampler inverts a cubic's arc length numerically, so its points can step back a
        // hair and cross a station three times at one place: a tight odd run is one crossing
        const sampled: number[] = [];
        let run: number[] = [];
        for (const x of [...polylineCrossingsAtY(drawn, y), Infinity]) {
          if (run.length && x - run[run.length - 1] > 1e-4) {
            if (run.length % 2) sampled.push(run[0]);
            run = [];
          }
          run.push(x);
        }
        expect(read.length, `y ${y}`).toBe(sampled.length);
        read.forEach((x, i) => expect(Math.abs(x - sampled[i]), `y ${y}`).toBeLessThan(0.01));
      }
    }
  });

  it('move the corner tip out when a cutoff grows', () => {
    const q = seeded();
    q.plateContour!.U3Cutoff += 20;
    const longer = solvePlateContour(q)!;
    const tip = (arc: Arc) => pointOnCircle(arc, arc.end);
    expect(dist(tip(longer.corners.U3!), q.corners!.UCr)).toBeGreaterThan(dist(tip(s.corners.U3!), p.corners!.UCr));
    expect(subpaths(longer.top!)).toBe(1);
  });

  it('close with a viol corner at either end, which has no cutoff to type', () => {
    const q = seeded();
    q.corners!.useViolCornerUC = true;
    q.corners!.useViolCornerLC = true;
    (q.plateContour as any).U3Cutoff = null;
    const viol = solvePlateContour(q)!;
    expect(viol.failures).toEqual([]);
    expect(viol.corners).toEqual({});
    for (const d of [viol.top!, viol.back!, viol.purfling!]) {
      expect(subpaths(d)).toBe(1);
      expect(closed(d)).toBe(true);
    }
  });

  it('close with every corner compound', () => {
    const q = seeded();
    for (const key of ['U31DoubleArc', 'C21DoubleArc', 'C11DoubleArc', 'L31DoubleArc'] as const) q.corners![key] = true;
    const compound = solvePlateContour(q)!;
    expect(compound.failures).toEqual([]);
    for (const key of ['U31', 'C21', 'C11', 'L31'] as const) expect(compound.corners[key]).toBeDefined();
    for (const d of [compound.top!, compound.back!, compound.purfling!]) expect(subpaths(d)).toBe(1);
    // the corner's short second arcs are used up before the purfling is far in, and the line has to turn before them
    const plate = points(compound.top!);
    for (const d of [compound.purfling!, compound.outerPurfling!]) {
      for (const q of points(d)) expect(pointInPolygon(q, plate)).toBe(true);
    }
  });

  it('keep a viol corner on its own tip as C0 tightens and the C arcs wrap round it', () => {
    let drawn = 0;
    for (const fraction of [1, 0.7, 0.5, 0.45, 0.4]) {
      const q = seeded();
      q.corners!.useViolCornerUC = true;
      q.corners!.useViolCornerLC = true;
      q.bouts!.C0R *= fraction;
      const viol = solvePlateContour(q)!;
      if (!viol.top) continue;
      drawn++;
      const idx = buildPolylineIndex(points(viol.top));
      const reach = 2 * (q.body.overhang + q.body.rib);
      for (const tip of [q.corners!.UCr, q.corners!.LCr]) expect(distPointToPolylineIndexed(tip, idx), `C0 at ${fraction}`).toBeLessThan(reach);
    }
    expect(drawn).toBeGreaterThan(1);
  });
});

describe('the back and its button', () => {
  it('stands the button its height beyond the plate, whether it has walls or is only a segment', () => {
    const p = seeded();
    for (const height of [0.5, 2, 6, 10, 14, 20]) {
      p.plateContour!.button.height = height;
      const s = solvePlateContour(p)!;
      expect(subpaths(s.back!), `one loop at height ${height}`).toBe(1);
      expect(top(points(s.back!)), `tip at height ${height}`).toBeCloseTo(p.body.height + height, 1);
      expect(top(points(s.top!)), `the top plate has no button`).toBeCloseTo(p.body.height, 1);
      expect(s.button).not.toBeNull();
    }
  });

  it('drops straight walls from the cap only while the height clears the cap radius', () => {
    const p = seeded();
    const onWall = (q: Pt[]) => q.filter(pt => Math.abs(pt.x - 10) < 1e-6 && pt.y > p.body.height - 3);
    p.plateContour!.button = { width: 20, height: 14 };
    expect(onWall(points(solvePlateContour(p)!.back!)).length).toBeGreaterThan(8);
    p.plateContour!.button = { width: 20, height: 6 };
    expect(onWall(points(solvePlateContour(p)!.back!)).length).toBeLessThanOrEqual(1);
  });

  it('draws no button at zero height', () => {
    const p = seeded();
    p.plateContour!.button.height = 0;
    const s = solvePlateContour(p)!;
    expect(s.button).toBeNull();
    expect(subpaths(s.back!)).toBe(1);
    expect(top(points(s.back!))).toBeCloseTo(p.body.height, 1);
  });
});

describe('the purfling', () => {
  const p = seeded();
  const pc = p.plateContour!;
  const s = solvePlateContour(p)!;
  const edge = points(s.top!);

  it('runs as one closed loop inside the plate, and a second a channel\'s width outside it', () => {
    for (const d of [s.purfling!, s.outerPurfling!]) {
      expect(subpaths(d)).toBe(1);
      expect(closed(d)).toBe(true);
      for (const q of points(d)) expect(pointInPolygon(q, edge)).toBe(true);
    }
    // along the lower bout, where nothing is cut across, the lines sit their offsets in from the edge
    const low = (d: string) => points(d).filter(q => Math.abs(q.x) < p.body.width / 4 && q.y < p.body.height / 4);
    const idx = buildPolylineIndex(edge);
    for (const q of low(s.purfling!)) expect(distPointToPolylineIndexed(q, idx)).toBeCloseTo(pc.purflingOffset, 2);
    for (const q of low(s.outerPurfling!)) expect(distPointToPolylineIndexed(q, idx)).toBeCloseTo(pc.purflingOffset - pc.purflingChannelDepth, 2);
  });

  // a corner arc that sits outside C0 (the tip out past C0's circle) shrinks as the purfling moves
  // in, and is gone once the offset reaches its radius; one that sits inside C0 grows instead, and
  // the seed's corners both do, so no offset can lose them. C0 is tightened until the lower corner
  // sits outside it, by however much this seed needs
  it('fails, leaving the plates drawn, once the offset has eaten a corner arc', () => {
    const q = seeded();
    const outside = (p: ViolinFamilyParams) => {
      const c = solveCorners(p)!;
      return !!c.C2 && !!c.C0 && calcCornerTurn(c.C2, c.C0) === 1 && solvePlateContour(p)!.failures.length === 0;
    };
    const seedC0R = q.bouts!.C0R;
    for (const fraction of [0.5, 0.4, 0.3, 0.25, 0.2, 0.15]) {
      q.bouts!.C0R = Math.round(seedC0R * fraction);
      if (outside(q)) break;
    }
    expect(outside(q), 'no C0 this seed takes puts the lower corner outside it').toBe(true);
    q.plateContour!.purflingOffset = q.corners!.C2R + q.body.overhang + q.body.rib + 1;
    const far = solvePlateContour(q)!;
    expect(far.failures.map(f => f.field)).toEqual(['plateContour.purflingOffset']);
    expect(far.purfling).toBeNull();
    expect(far.top).not.toBeNull();
  });
});

describe('the purfling across a viol neck', () => {
  const violSeeded = (): ViolinFamilyParams => {
    const p = withCenterBout();
    p.bouts!.useViolNeck = true;
    MainBoutsPanel.seed(p);
    PlateContourPanel.seed(p);
    return p;
  };
  const p = violSeeded();
  const pc = p.plateContour!;
  const rib = solvedRibArcs(p)!;
  const inner = p.body.overhang + p.body.rib - pc.purflingOffset;
  const range = calcNeckPurflingRange(p, rib)!;

  it('seeds a radius inside its range, and draws both lines as one closed loop inside the plate', () => {
    expect(pc.neckPurflingRadius).toBeGreaterThanOrEqual(range.min);
    expect(pc.neckPurflingRadius).toBeLessThanOrEqual(range.max);
    const s = solvePlateContour(p)!;
    expect(s.failures).toEqual([]);
    const edge = points(s.top!);
    for (const d of [s.purfling!, s.outerPurfling!]) {
      expect(subpaths(d)).toBe(1);
      expect(closed(d)).toBe(true);
      for (const q of points(d)) expect(pointInPolygon(q, edge)).toBe(true);
    }
  });

  it('meets each line\'s offset of V0 at a shared point, along a shared tangent', () => {
    for (const r of [range.min, (range.min + range.max) / 2]) {
      for (const offset of [inner, inner + pc.purflingChannelDepth]) {
        const neck = solveNeckPurflingArc(p, rib, offset, r)!;
        const V0 = { x: rib.V0!.x, y: rib.V0!.y, r: rib.V0!.r - offset };
        const meet = pointOnCircle(V0, neck.v0Start);
        const arc = neck.arc!;
        expect(dist(meet, pointOnCircle(arc, arc.start))).toBeCloseTo(0, 9);
        expect(dist(V0, arc)).toBeCloseTo(V0.r + arc.r, 9);
        expect(arc.x).toBe(0);
      }
    }
  });

  it('reaches the neck\'s top face at its least radius, and sits lower above it', () => {
    const face = pointOnCircle(rib.V0!, rib.V0!.start).y + inner;
    const crown = (r: number) => { const a = solveNeckPurflingArc(p, rib, inner, r)!.arc!; return a.y + a.r; };
    expect(crown(range.min)).toBeCloseTo(face, 9);
    expect(crown(range.min + 1)).toBeLessThan(face);
  });

  it('fails the purfling alone outside its range, leaving the plates drawn', () => {
    for (const r of [range.min - 1, range.max + 1]) {
      const q = violSeeded();
      q.plateContour!.neckPurflingRadius = r;
      const s = solvePlateContour(q)!;
      expect(s.failures.map(f => f.field)).toEqual(['plateContour.neckPurflingRadius']);
      expect(s.purfling).toBeNull();
      expect(s.top).not.toBeNull();
    }
  });
});

describe('a viol neck\'s button', () => {
  const p = withCenterBout();
  p.bouts!.useViolNeck = true;
  MainBoutsPanel.seed(p);
  PlateContourPanel.seed(p);
  const rib = solvedRibArcs(p)!;
  const cap = calcViolNeckCap(rib.V0!, p.body.overhang + p.body.rib)!;
  const flush = 2 * cap.topX;
  const backAt = (width: number, height = p.plateContour!.button.height) => {
    const q: ViolinFamilyParams = JSON.parse(JSON.stringify(p));
    q.plateContour!.button = { width, height };
    return solvePlateContour(q)!;
  };

  it('stands on the neck\'s face out to the plate\'s edge, as one closed loop', () => {
    for (const width of [flush / 2, flush - 1, flush]) {
      const s = backAt(width);
      expect(s.failures).toEqual([]);
      expect(subpaths(s.back!)).toBe(1);
      expect(closed(s.back!)).toBe(true);
    }
  });

  it('runs its sides flush with the edge at the widest, and goes no wider', () => {
    // taller than its own half round, or it has no straight sides to run
    const height = flush;
    const s = backAt(flush, height);
    const side = points(s.back!).filter(q => q.y > cap.topY + 1 && Math.abs(Math.abs(q.x) - flush / 2) < 1e-3);
    expect(side.length).toBeGreaterThan(0);
    expect(backAt(flush + 10, height).back).toBe(s.back);
  });
});

describe('what cannot be drawn', () => {
  const fieldOf = (p: ViolinFamilyParams, path: string): [any, string] => {
    const keys = path.split('.');
    const last = keys.pop()!;
    return [keys.reduce((at: any, key) => at[key], p), last];
  };

  it('blames the field at fault, and draws the rest', () => {
    for (const [field, value, drawn] of [
      ['plateContour.button.width', 0, ['top', 'purfling']],
      ['plateContour.button.height', -1, ['top', 'purfling']],
      ['plateContour.U3Cutoff', -170, ['purfling']],
      ['plateContour.C1Cutoff', -170, ['purfling']],
      ['plateContour.U3Cutoff', 90, ['purfling']],
      ['plateContour.L3Cutoff', 90, ['purfling']],
      ['plateContour.button.width', 1000, ['top', 'purfling']],
      ['plateContour.purflingOffset', 0.5, ['top', 'back']],
      ['plateContour.purflingChannelDepth', 20, ['top', 'back']],
      ['plateContour.purflingOffset', 0, ['top', 'back']],
      ['plateContour.purflingChannelDepth', 0, ['top', 'back']],
    ] as const) {
      const p = seeded();
      const [at, key] = fieldOf(p, field);
      at[key] = value;
      const s = solvePlateContour(p)!;
      expect(s.failures.map(f => f.field)).toEqual([field]);
      for (const part of drawn) expect(s[part], `${part} with ${field} at ${value}`).not.toBeNull();
    }
  });

  it('fails the plates while a cutoff is cleared, keeps the purfling, and draws no NaN', () => {
    const p = seeded();
    (p.plateContour as any).C2Cutoff = null;
    const s = solvePlateContour(p)!;
    expect(s.failures.map(f => f.field)).toEqual(['plateContour.C2Cutoff']);
    expect(s.top).toBeNull();
    expect(s.purfling).not.toBeNull();
    expect(s.purfling).not.toMatch(/NaN/);
  });

  it('asks only for the cutoffs the corners use', () => {
    const p = seeded();
    (p.plateContour as any).U31Cutoff = null;
    expect(solvePlateContour(p)!.failures).toEqual([]);
    p.corners!.U31DoubleArc = true;
    expect(solvePlateContour(p)!.failures.map(f => f.field)).toEqual(['plateContour.U31Cutoff']);
  });

  it('fails everything, once, while an arc of the rib outline has not solved', () => {
    const p = seeded();
    p.corners!.U3R = 1;
    const s = solvePlateContour(p)!;
    expect(s.failures).toHaveLength(1);
    expect(s.failures[0].message).toBe(drawFirst('Plate contour', 'bouts and corners'));
    expect(s.top).toBeNull();
    expect(s.purfling).toBeNull();
  });
});

describe('a cornerless plate', () => {
  it('stands every line off the ribs by its own offset, all the way round', () => {
    for (const viol of [false, true]) {
      const p = withCenterBout();
      p.corners!.cornerless = true;
      p.bouts!.useViolNeck = viol;
      MainBoutsPanel.seed(p);
      PlateContourPanel.seed(p);
      const s = solvePlateContour(p)!;
      expect(s.failures).toEqual([]);
      for (const d of [s.top!, s.back!, s.purfling!, s.outerPurfling!]) {
        expect(closed(d)).toBe(true);
        expect(subpaths(d)).toBe(1);
      }
      if (viol) continue;
      const edge = buildPolylineIndex(points(s.top!));
      for (const [d, from] of [[s.purfling!, p.plateContour!.purflingOffset], [s.outerPurfling!, p.plateContour!.purflingOffset - p.plateContour!.purflingChannelDepth]] as const) {
        for (const q of points(d)) expect(Math.abs(distPointToPolylineIndexed(q, edge) - from)).toBeLessThan(0.01);
      }
    }
  });
});
