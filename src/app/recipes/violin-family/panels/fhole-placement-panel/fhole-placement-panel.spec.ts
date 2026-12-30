// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { dist, rotatePointAbout, TURN } from '../../../../helpers/math/simpleGeometry';
import { FHolePlacementPanel, FholeMove, calcFholeBounds, calcFholeNotches, calcFholePlacementRatios, calcStemEdgePoints, calcStemLean, moveFhole, solveFholePlacement } from './fhole-placement-panel';
import { PlateContourPanel } from '../plate-contour-panel/plate-contour-panel';
import { CornersPanel, solveCorners } from '../corners-panel/corners-panel';
import { MainBoutsPanel } from '../main-bouts-panel/main-bouts-panel';
import { FHoleContoursPanel, solveFholeContours } from '../fhole-contours-panel/fhole-contours-panel';
import { leftSide, setMirrored } from '../../violin-family-sides';
import { Pt } from '../../../../models/types';
import { ViolinFamilyParams } from '../../violin-family-types';
import { DEFAULT_VIOLIN_FAMILY_PARAMS, FHOLE_SEED_RATIOS } from '../../violin-family-seed';

const blank = (): ViolinFamilyParams => JSON.parse(JSON.stringify(DEFAULT_VIOLIN_FAMILY_PARAMS));

const withPlates = (p = blank()): ViolinFamilyParams => {
  MainBoutsPanel.seed(p);
  CornersPanel.seed(p);
  PlateContourPanel.seed(p);
  return p;
};

const placed = (p = blank()): ViolinFamilyParams => {
  withPlates(p);
  FHolePlacementPanel.seed(p);
  return p;
};

describe('the f-hole placement', () => {
  it('seeds nothing until the plate has solved, and once only', () => {
    const q = blank();
    MainBoutsPanel.seed(q);
    CornersPanel.seed(q);
    FHolePlacementPanel.seed(q);
    expect(q.fHoles).toBeUndefined();

    const p = placed();
    p.fHoles!.URise += 1;
    const edited = JSON.stringify(p);
    FHolePlacementPanel.seed(p);
    expect(JSON.stringify(p)).toBe(edited);
  });

  it('seeds the eyes on the treble side, the lower just under the lower corner and the smaller upper one in toward the waist, with the stem between them', () => {
    const p = placed();
    const f = p.fHoles!;
    const k = p.corners!;
    const C0 = solveCorners(p)!.C0!;
    expect(f.LEye.x).toBeGreaterThan(0);
    expect(f.LEye.x).toBeLessThan(k.LCr.x);
    expect(f.LEye.y).toBeLessThan(k.LCr.y);
    expect(f.LEye.y).toBeGreaterThan(k.LCr.y * 0.9);
    expect(f.UEye.r).toBeLessThan(f.LEye.r);
    expect(f.UEye.x).toBeLessThan(f.LEye.x);
    expect(f.UEye.y).toBeGreaterThan(f.LEye.y);
    // the upper eye sits inside the waist, where the hole has to fit
    expect(f.UEye.x + f.UEye.r).toBeLessThan(C0.x - C0.r);
    expect(f.stem.center.x).toBeGreaterThan(f.UEye.x);
    expect(f.stem.center.x).toBeLessThan(f.LEye.x + f.LEye.r);
    expect(f.stem.center.y).toBeGreaterThan(f.LEye.y);
    expect(f.stem.center.y).toBeLessThan(f.UEye.y);
    expect(f.stem.width).toBeGreaterThan(0);
    expect(f.URise).toBeGreaterThan(f.UEye.r);
    expect(f.LRise).toBeGreaterThan(f.LEye.r);
    for (const v of [f.UEye.x, f.UEye.y, f.URise, f.stem.center.x, f.stem.width]) expect(Math.round(v * 100) / 100).toBe(v);
  });

  it('carves the box out of the eyes and their rises, taller than it is wide', () => {
    const f = placed().fHoles!;
    f.stem.angle = 90;
    const box = calcFholeBounds(f);
    expect(box.Pt1.x).toBeCloseTo(f.UEye.x - f.UEye.r, 9);
    expect(box.Pt1.y).toBeCloseTo(f.UEye.y + f.UEye.r + f.URise, 9);
    expect(box.Pt2.x).toBeCloseTo(f.LEye.x + f.LEye.r, 9);
    expect(box.Pt2.y).toBeCloseTo(f.LEye.y - f.LEye.r - f.LRise, 9);
    expect(box.height!).toBeGreaterThan(box.width!);
  });

  it('leans the box with the stem, so turning the whole hole leaves its size and the stem\'s seat alone', () => {
    const f = placed().fHoles!;
    const before = calcFholeBounds(f);
    for (const degrees of [-6, 5]) {
      const turned = {
        ...f,
        UEye: { ...rotatePointAbout(f.UEye, f.stem.center, degrees * TURN.degree), r: f.UEye.r },
        LEye: { ...rotatePointAbout(f.LEye, f.stem.center, degrees * TURN.degree), r: f.LEye.r },
        stem: { ...f.stem, angle: f.stem.angle + degrees },
      };
      const after = calcFholeBounds(turned);
      for (const corner of ['Pt1', 'Pt2'] as const) expect(dist(after[corner], before[corner])).toBeCloseTo(0, 9);
    }
  });

  it('leans the stem by its angle: upright runs straight, past upright its top leans toward the upper eye', () => {
    expect(calcStemLean({ center: new Pt(0, 0), width: 6, angle: 90 })).toBeCloseTo(0, 12);
    expect(calcStemLean({ center: new Pt(0, 0), width: 6, angle: 92 })).toBeGreaterThan(0);
  });

  it('measures the stem square across itself, half the width either side of the centre', () => {
    const stem = { center: new Pt(40, 160), width: 6, angle: 94 };
    const { inner, outer } = calcStemEdgePoints(stem);
    expect(dist(inner, outer)).toBeCloseTo(stem.width, 9);
    expect((inner.x + outer.x) / 2).toBeCloseTo(stem.center.x, 9);
    expect((inner.y + outer.y) / 2).toBeCloseTo(stem.center.y, 9);
    // square to the stem's own direction
    const angle = stem.angle * TURN.degree;
    expect((outer.x - inner.x) * Math.cos(angle) + (outer.y - inner.y) * Math.sin(angle)).toBeCloseTo(0, 9);
  });

  it('cuts the inner notch square across from the stem centre and strikes the outer from the lower wing tip through it, sized by the stem width', () => {
    const p = placed();
    const f = p.fHoles!;
    f.stem.angle = 94;
    const c = f.stem.center;
    const angle = f.stem.angle * TURN.degree;
    const along = (a: Pt, b: Pt) => (b.x - a.x) * Math.cos(angle) + (b.y - a.y) * Math.sin(angle);
    const across = (a: Pt, b: Pt) => (b.x - a.x) * Math.sin(angle) - (b.y - a.y) * Math.cos(angle);
    const mid = (n: { top: Pt; bottom: Pt }) => new Pt((n.top.x + n.bottom.x) / 2, (n.top.y + n.bottom.y) / 2);
    const depthOf = (n: { top: Pt; apex: Pt; bottom: Pt }) => across(mid(n), n.apex);
    const edges = calcStemEdgePoints(f.stem);
    // the lower wing's tip sits below the stem, just outside its outer edge
    const tip = new Pt(edges.outer.x + 4, c.y - 20);
    const { inner, outer } = calcFholeNotches(f, tip);
    expect(outer).not.toBeNull();
    // the inner notch is centred on the inner edge, no further along the stem than its centre
    expect(across(edges.inner, mid(inner))).toBeCloseTo(0, 9);
    expect(along(c, mid(inner))).toBeCloseTo(0, 9);
    // the outer is centred on the outer edge, as far from the tip as the inner mark is, and higher
    expect(across(edges.outer, mid(outer!))).toBeCloseTo(0, 9);
    expect(dist(tip, mid(outer!))).toBeCloseTo(dist(tip, mid(inner)), 9);
    expect(mid(outer!).y).toBeGreaterThan(mid(inner).y);
    for (const [n, side] of [[inner, -1], [outer!, 1]] as const) {
      // the mouth runs along the edge, the apex midway along it and square out into the wood
      expect(across(n.top, n.bottom)).toBeCloseTo(0, 9);
      expect(along(n.bottom, n.top)).toBeGreaterThan(0);
      expect(along(mid(n), n.apex)).toBeCloseTo(0, 9);
      expect(side * depthOf(n)).toBeGreaterThan(0);
      // shallow: well under half as deep as the mouth is long
      expect(Math.abs(depthOf(n))).toBeLessThan(dist(n.top, n.bottom) / 2);
    }
    expect(dist(outer!.top, outer!.bottom)).toBeCloseTo(dist(inner.top, inner.bottom), 9);
    // no tip, no outer notch
    expect(calcFholeNotches(f, null).outer).toBeNull();

    const depth = depthOf(inner);
    f.UEye.r *= 2;
    expect(depthOf(calcFholeNotches(f, tip).inner)).toBeCloseTo(depth, 9);
    f.stem.width *= 2;
    expect(depthOf(calcFholeNotches(f, tip).inner)).toBeCloseTo(2 * depth, 9);
  });

  it('turns both notches with the stem and the tip', () => {
    const f = placed().fHoles!;
    const c = f.stem.center;
    const tip = new Pt(calcStemEdgePoints(f.stem).outer.x + 3, c.y - 20);
    const turned = (pt: Pt, by: number) => new Pt(
      c.x + (pt.x - c.x) * Math.cos(by) - (pt.y - c.y) * Math.sin(by),
      c.y + (pt.x - c.x) * Math.sin(by) + (pt.y - c.y) * Math.cos(by));
    const before = calcFholeNotches(f, tip);
    for (const degrees of [-6, 5]) {
      const by = degrees * TURN.degree;
      const after = calcFholeNotches({ ...f, stem: { ...f.stem, angle: f.stem.angle + degrees } }, turned(tip, by));
      for (const key of ['top', 'apex', 'bottom'] as const) {
        expect(dist(after.inner[key], turned(before.inner[key], by))).toBeCloseTo(0, 9);
        expect(dist(after.outer![key], turned(before.outer![key], by))).toBeCloseTo(0, 9);
      }
    }
  });

  it('reads the eyes against the body and each other', () => {
    const p = placed();
    const r = calcFholePlacementRatios(p);
    expect(r.LEyetoW).toBeCloseTo(p.fHoles!.LEye.r / p.body.width, 12);
    expect(r.UEyetoLEye).toBeCloseTo(p.fHoles!.UEye.r / p.fHoles!.LEye.r, 12);
    expect(calcFholePlacementRatios(blank())).toEqual({});
  });

  // the seed rounds each value to a hundredth, so a fresh draft reads back its seed fractions to
  // within that rounding and no further
  it('reads a fresh draft back at its seed fractions', () => {
    const r = calcFholePlacementRatios(placed());
    for (const key of ['UEyetoLEye', 'URisetoUEye', 'LRisetoLEye', 'StemXtoFrame', 'StemYtoFrame', 'StemWtoUEye', 'LEyeXtoLCX', 'LEyeYtoLCY', 'EyeSpantoWaist'] as const)
      expect(r[key], key).toBeCloseTo(FHOLE_SEED_RATIOS[key], 1);
    expect(r.UEyeGuidetoWaist!).toBeCloseTo(FHOLE_SEED_RATIOS.UEyeGuidetoWaist, 1);
  });
});

const drafted = (): ViolinFamilyParams => {
  const p = placed();
  FHoleContoursPanel.seed(p);
  return p;
};
const copy = (p: ViolinFamilyParams): ViolinFamilyParams => JSON.parse(JSON.stringify(p));
const ARCS = ['U1', 'U2', 'U3', 'L1', 'L2', 'L3', 'S1', 'S2', 'S3', 'S4'] as const;

// every arc of `after` where `before`'s lands under the move, to what a hundredth on the eyes and stem allows
const expectMoved = (before: ViolinFamilyParams, after: ViolinFamilyParams, by: FholeMove) => {
  const s = solveFholeContours(before)!, t = solveFholeContours(after)!;
  const c = before.fHoles!.stem.center;
  const scale = by.scale ?? 1;
  expect(t.failures).toEqual([]);
  for (const key of ARCS) {
    const at = rotatePointAbout(s[key]!, c, by.turn * TURN.degree);
    expect(dist(t[key]!, new Pt(c.x + (at.x - c.x) * scale + by.x, c.y + (at.y - c.y) * scale + by.y)), key).toBeLessThan(0.05);
    expect(t[key]!.r).toBeCloseTo(s[key]!.r * scale, scale === 1 ? 9 : 1);
  }
};

describe('moving an f-hole', () => {
  const by = { x: 1.5, y: -2, turn: -4 };

  it('carries a mirrored pair as reflections of each other, and splits nothing', () => {
    const p = drafted(), before = copy(p);
    moveFhole(p, 'mirror', by);
    expectMoved(before, p, by);
    expect(leftSide(p)).toBe(p);
  });

  it('carries both holes by reflected moves where they are split', () => {
    const p = drafted();
    setMirrored(p, false);
    p.left!.fHoles!.UEye.y += 1;
    const before = copy(p);
    moveFhole(p, 'mirror', by);
    expectMoved(before, p, by);
    expectMoved(leftSide(before), leftSide(p), by);
  });

  it('scales a hole in proportion about its stem, moved and turned with it or not', () => {
    for (const scaled of [{ x: 0, y: 0, turn: 0, scale: 1.08 }, { ...by, scale: 0.94 }]) {
      const p = drafted(), before = copy(p);
      moveFhole(p, 'mirror', scaled);
      expectMoved(before, p, scaled);
      expect(p.fHoles!.stem.width).toBeCloseTo(before.fHoles!.stem.width * scaled.scale, 1);

      const left = copy(before);
      moveFhole(left, 'left', scaled);
      expect(left.fHoles).toEqual(before.fHoles);
      expectMoved(before, leftSide(left), { ...scaled, x: -scaled.x, turn: -scaled.turn });
    }
  });

  it('moves one side alone, leaving the other as it was drawn', () => {
    const right = drafted(), before = copy(right);
    moveFhole(right, 'right', by);
    expectMoved(before, right, by);
    expectMoved(before, leftSide(right), { x: 0, y: 0, turn: 0 });

    // the left turned over reads the page's move the other way about
    const left = copy(before);
    moveFhole(left, 'left', by);
    expect(left.fHoles).toEqual(before.fHoles);
    expect(left.fHoleContours).toEqual(before.fHoleContours);
    expectMoved(before, leftSide(left), { x: -by.x, y: by.y, turn: -by.turn });
  });

  it('starts a split from what is drawn', () => {
    const p = drafted(), before = copy(p);
    setMirrored(p, false);
    p.left!.fHoles!.UEye.y += 5;
    setMirrored(p, true);
    moveFhole(p, 'right', { x: 1, y: 1, turn: 0 });
    expectMoved(before, leftSide(p), { x: 0, y: 0, turn: 0 });
  });

  it('keeps a cleared field cleared', () => {
    const p = drafted();
    (p.fHoles!.UEye as any).x = null;
    (p.fHoleContours as any).U1End = null;
    (p.fHoleContours as any).U1R = null;
    moveFhole(p, 'mirror', { ...by, scale: 1.1 });
    expect(p.fHoles!.UEye.x).toBeNull();
    expect(p.fHoleContours!.U1End).toBeNull();
    expect(p.fHoleContours!.U1R).toBeNull();
  });
});

describe('contours broken by the placement', () => {
  it('are found on the side they broke on, and nothing is before they are drafted', () => {
    const p = drafted();
    const panel = new FHolePlacementPanel();
    panel.params = p;
    panel.flags = {} as FHolePlacementPanel['flags'];
    panel.pickSide('right');
    p.fHoles!.URise = 100;
    panel.drawCanvas();
    expect(panel.s!.right.failures.length).toBeGreaterThan(0);
    expect(panel.s!.left.failures).toEqual([]);
    // the box is flagged only while its own side is on show
    expect(panel.isFailed('fHoles.URise')).toBe(true);
    panel.pickSide('left');
    expect(panel.isFailed('fHoles.URise')).toBe(false);
    delete p.fHoleContours;
    panel.drawCanvas();
    expect(panel.s).toBe(null);
  });
});

describe('a hole against the edge of the top', () => {
  const off = (p: ViolinFamilyParams) => {
    const { right, left } = solveFholePlacement(p)!;
    return { right: right.map(part => part.key), left: left.map(part => part.key) };
  };

  it('has nothing to say of one that is on it, before the contours are drafted or after', () => {
    expect(off(placed())).toEqual({ right: [], left: [] });
    expect(off(drafted())).toEqual({ right: [], left: [] });
    expect(solveFholePlacement(withPlates())).toBe(null);
  });

  it('names each part that has gone over', () => {
    const p = placed();
    p.fHoles!.LEye.x = p.body.width;
    expect(off(p).right).toEqual(['LEye']);
    p.fHoles!.stem.center.y = -20;
    expect(off(p).right).toEqual(['stem', 'LEye']);
    p.fHoles!.UEye.y = p.body.height * 2;
    expect(off(p).right).toEqual(['UEye', 'stem', 'LEye']);
  });

  it('catches an eye that only overlaps the edge, though its centre is on the top', () => {
    const p = placed();
    p.fHoles!.LEye.r = p.body.width / 3;
    expect(off(p).right).toEqual(['LEye']);
  });

  it('finds the side that strayed once the sides are split', () => {
    const p = drafted();
    moveFhole(p, 'left', { x: -p.body.width, y: 0, turn: 0 });
    expect(off(p)).toEqual({ right: [], left: ['UEye', 'stem', 'LEye'] });
  });

  it('leaves a cleared field alone', () => {
    const p = placed();
    (p.fHoles!.UEye as any).x = null;
    expect(off(p).right).toEqual([]);
  });
});

describe('following the stem', () => {
  const following = (p: ViolinFamilyParams): FHolePlacementPanel => {
    const panel = new FHolePlacementPanel();
    panel.params = p;
    panel.drawCanvas = () => {};
    panel.followStem = true;
    panel.holdHole();
    return panel;
  };
  const type = (panel: FHolePlacementPanel, stem: { x?: number | null; y?: number | null; angle?: number | null; width?: number | null }) => {
    const s = panel.sideFields.stem;
    if ('x' in stem) s.center.x = stem.x!;
    if ('y' in stem) s.center.y = stem.y!;
    if ('angle' in stem) s.angle = stem.angle!;
    if ('width' in stem) s.width = stem.width!;
    panel.editStem();
  };

  it('moves the hole with the stem, by way of anything half typed, and back exactly', () => {
    const p = drafted(), before = copy(p);
    const { center, angle } = before.fHoles!.stem;
    const panel = following(p);
    for (const half of [9, null, 9, angle + 3]) type(panel, { angle: half });
    type(panel, { x: center.x + 2 });
    expectMoved(before, p, { x: 2, y: 0, turn: 3 });
    expect(p.fHoles!.stem.angle).toBe(angle + 3);
    type(panel, { angle });
    type(panel, { x: center.x });
    expect(copy(p)).toEqual(before);
  });

  it('scales the hole with the stem\'s width, by way of anything half typed, and back exactly', () => {
    const p = drafted(), before = copy(p);
    const { center, width } = before.fHoles!.stem;
    const panel = following(p);
    for (const half of [1, null, 0, width * 1.1]) type(panel, { width: half });
    type(panel, { y: center.y + 2 });
    expectMoved(before, p, { x: 0, y: 2, turn: 0, scale: 1.1 });
    expect(p.fHoles!.stem.width).toBe(width * 1.1);
    type(panel, { width });
    type(panel, { y: center.y });
    expect(copy(p)).toEqual(before);
  });

  it('keeps notches changed along the way', () => {
    const p = drafted();
    const panel = following(p);
    p.fHoles!.notches = false;
    type(panel, { y: p.fHoles!.stem.center.y + 2 });
    expect(p.fHoles!.notches).toBe(false);
  });

  it('lets the stem move by itself while it is off', () => {
    const p = drafted(), before = copy(p);
    const panel = following(p);
    panel.followStem = false;
    panel.holdHole();
    type(panel, { x: p.fHoles!.stem.center.x + 1 });
    type(panel, { width: p.fHoles!.stem.width + 1 });
    expect(p.fHoles!.UEye).toEqual(before.fHoles!.UEye);
    expect(p.fHoleContours).toEqual(before.fHoleContours);
  });
});
