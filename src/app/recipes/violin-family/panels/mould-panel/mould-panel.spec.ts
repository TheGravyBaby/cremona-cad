// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { dist, flipPointAboutY, flipRectAboutY, pointInPolygon, pointOnCircle, signedArcSweep } from '../../../../helpers/math/simpleGeometry';
import { pathsBounds, samplePathToPolyline } from '../../../../helpers/math/pathMath';
import { buildPolylineIndex, distPointToPolylineIndexed } from '../../../../helpers/math/vibeMath';
import { Circle, Pt, Rectangle } from '../../../../models/types';
import { buildBlockLayout, MOULD_EXPORT_STEP, MouldPanel, solveMould } from './mould-panel';
import { CornersPanel, solveCorners } from '../corners-panel/corners-panel';
import { MainBoutsPanel, solveMainBouts } from '../main-bouts-panel/main-bouts-panel';
import { ViolinFamilyParams } from '../../violin-family-types';
import { MouldSolve } from '../../violin-family-solves';
import { DEFAULT_VIOLIN_FAMILY_PARAMS } from '../../violin-family-seed';

// what a maker would check on the cut mould: one closed outline inside the ribs, the same both sides,
// the blocks where the pads put them, and every clamp window a full wall in from the ribs and clear
// of the blocks it reaches

const blank = (): ViolinFamilyParams => JSON.parse(JSON.stringify(DEFAULT_VIOLIN_FAMILY_PARAMS));

const seeded = (p = blank()): ViolinFamilyParams => {
  MainBoutsPanel.seed(p);
  CornersPanel.seed(p);
  MouldPanel.seed(p);
  return p;
};

const solved = (p: ViolinFamilyParams, step?: number): MouldSolve => {
  const s = solveMould(p, step)!;
  expect(s.failures).toEqual([]);
  return s;
};

const points = (d: string): Pt[] => samplePathToPolyline(d, 0.25, true);
const subpaths = (d: string): number => (d.match(/M/g) ?? []).length;
const closed = (d: string): boolean => {
  const q = points(d);
  return dist(q[0], q[q.length - 1]) < 1e-6;
};
const offTheLine = (q: Pt[], line: Pt[]) => {
  const idx = buildPolylineIndex(line);
  return Math.max(...q.map(pt => distPointToPolylineIndexed(pt, idx)));
};
const nearest = (q: Pt[], line: Pt[]) => {
  const idx = buildPolylineIndex(line);
  return Math.min(...q.map(pt => distPointToPolylineIndexed(pt, idx)));
};
const expectSmooth = (d: string) => {
  const q = points(d).slice(0, -1);
  for (let i = 0; i < q.length; i++) {
    const a = q[i], m = q[(i + 1) % q.length], c = q[(i + 2) % q.length];
    if (dist(a, m) < 1e-6 || dist(m, c) < 1e-6) continue;
    const turn = Math.abs(Math.atan2((m.x - a.x) * (c.y - m.y) - (m.y - a.y) * (c.x - m.x), (m.x - a.x) * (c.x - m.x) + (m.y - a.y) * (c.y - m.y)));
    expect(turn, `at ${m.x.toFixed(2)}, ${m.y.toFixed(2)}`).toBeLessThan(0.2);
  }
};
const inside = (pt: Pt, r: Rectangle) =>
  pt.x > Math.min(r.Pt1.x, r.Pt2.x) && pt.x < Math.max(r.Pt1.x, r.Pt2.x) && pt.y > Math.min(r.Pt1.y, r.Pt2.y) && pt.y < Math.max(r.Pt1.y, r.Pt2.y);
const allBlocks = (s: MouldSolve): Rectangle[] => {
  const b = s.blocks!;
  return [b.neck, b.upperCorner, flipRectAboutY(b.upperCorner), b.lowerCorner, flipRectAboutY(b.lowerCorner), b.end];
};

describe('the mould solve', () => {
  it('never writes to the params', () => {
    const p = seeded();
    const snapshot = JSON.stringify(p);
    solveMould(p);
    expect(JSON.stringify(p)).toBe(snapshot);
  });

  it('seeds once the corners are there, once only, with bigger blocks for a cello', () => {
    const q = blank();
    MainBoutsPanel.seed(q);
    MouldPanel.seed(q);
    expect(q.mould).toBeUndefined();

    const p = seeded();
    p.mould!.endBlock.height += 3;
    MouldPanel.seed(p);
    expect(p.mould!.endBlock.height).toBe(seeded().mould!.endBlock.height + 3);

    const cello = blank();
    cello.body.height = 2.1 * cello.body.height;
    cello.body.width = 2.1 * cello.body.width;
    seeded(cello);
    expect(cello.mould!.upperCornerBlock.height).toBeGreaterThan(p.mould!.upperCornerBlock.height);
    expect(cello.mould!.endBlock.width).toBeGreaterThan(p.mould!.endBlock.width);
  });

  it('stands each corner block\'s outer corner its pad off the tip, out past it and toward the waist', () => {
    const p = seeded();
    const { upperCorner, lowerCorner } = solved(p).blocks!;
    const k = p.corners!;
    expect(upperCorner.Pt1.x).toBeGreaterThan(k.UCr.x);
    expect(upperCorner.Pt1.y).toBeLessThan(k.UCr.y);
    expect(lowerCorner.Pt1.x).toBeGreaterThan(k.LCr.x);
    expect(lowerCorner.Pt1.y).toBeGreaterThan(k.LCr.y);

    p.mould!.upperCornerBlock.pad.x += 2;
    p.mould!.lowerCornerBlock.pad.y += 2;
    const after = solved(p).blocks!;
    expect(after.upperCorner.Pt1.x - upperCorner.Pt1.x).toBeCloseTo(2, 9);
    expect(after.upperCorner.Pt1.y).toBeCloseTo(upperCorner.Pt1.y, 9);
    expect(after.lowerCorner.Pt1.x).toBeCloseTo(lowerCorner.Pt1.x, 9);
    expect(after.lowerCorner.Pt1.y - lowerCorner.Pt1.y).toBeCloseTo(2, 9);
  });

  // where a block crosses the outline the cut lands within a tenth of true, either side alike
  it('cuts one closed outline inside the ribs, the same both sides', () => {
    const s = solved(seeded(), MOULD_EXPORT_STEP);
    expect(subpaths(s.outline!)).toBe(1);
    expect(closed(s.outline!)).toBe(true);
    const outline = points(s.outline!);
    const ribs = points(s.ribOutline!);
    expect(outline.every(pt => pointInPolygon(pt, ribs) || offTheLine([pt], ribs) < 1e-3)).toBe(true);
    expect(offTheLine(outline.map(flipPointAboutY), outline)).toBeLessThan(0.1);
  });

  it('eases each inside corner of a block with the bit, and leaves it square with no bit', () => {
    const p = seeded();
    const corner = solved(p).blocks!.neck.Pt1;
    expect(nearest([corner], points(solved(p, MOULD_EXPORT_STEP).outline!))).toBeGreaterThan(0.5);
    p.mould!.bitDiameter = 0;
    expect(nearest([corner], points(solved(p, MOULD_EXPORT_STEP).outline!))).toBeLessThan(0.1);
  });

  it('cuts each clamp window as a closed loop inside the mould, clear of every block, the window inset in from the ribs', () => {
    const p = seeded();
    const s = solved(p);
    const outline = points(s.outline!);
    const ribs = points(s.ribOutline!);
    expect(s.clampBox.length).toBe(3);
    const walls = s.clampBox.map(window => {
      expect(closed(window)).toBe(true);
      const q = points(window);
      expect(q.every(pt => pointInPolygon(pt, outline))).toBe(true);
      expect(q.some(pt => allBlocks(s).some(r => inside(pt, r)))).toBe(false);
      return nearest(q, ribs);
    });
    for (const wall of walls) expect(wall).toBeCloseTo(walls[0], 3);
    expect(walls[0]).toBeCloseTo(p.mould!.windowInset, 1);
  });

  it('bumps the frame into its window behind the neck and end blocks, the window inset of wood across each block', () => {
    const p = seeded();
    const s = solved(p, MOULD_EXPORT_STEP);
    const inset = p.mould!.windowInset;
    const neck = s.blocks!.neck, end = s.blocks!.end;
    const neckY = Math.min(neck.Pt1.y, neck.Pt2.y), endY = Math.max(end.Pt1.y, end.Pt2.y);
    const behind = (r: Rectangle) => (pt: Pt) => Math.abs(pt.x) <= Math.abs(r.Pt1.x);
    const upper = points(s.clampBox[0]).filter(behind(neck)), lower = points(s.clampBox[2]).filter(behind(end));
    expect(subpaths(s.clampBox[0])).toBe(1);
    expect(subpaths(s.clampBox[2])).toBe(1);
    expect(Math.max(...upper.map(pt => pt.y))).toBeCloseTo(neckY - inset, 1);
    expect(Math.min(...lower.map(pt => pt.y))).toBeCloseTo(endY + inset, 1);
    // no sharp point where a bump comes down: the cut line never turns more than its sampling allows
    for (const window of [s.clampBox[0], s.clampBox[2]]) expectSmooth(window);
  });

  it('runs a viol\'s upper window up the neck\'s V0 a wall in, one smooth loop with the inset of wood behind the neck block', () => {
    const p = blank();
    MainBoutsPanel.seed(p);
    p.bouts!.useViolNeck = true;
    seeded(p);
    const s = solved(p, MOULD_EXPORT_STEP);
    const inset = p.mould!.windowInset;
    const upper = s.clampBox[0];
    const q = points(upper);
    expect(s.clampBox.length).toBe(3);
    expect(subpaths(upper)).toBe(1);
    expect(closed(upper)).toBe(true);
    expect(q.every(pt => pointInPolygon(pt, points(s.outline!)))).toBe(true);
    expect(q.some(pt => allBlocks(s).some(r => inside(pt, r)))).toBe(false);
    expect(nearest(q, points(s.ribOutline!))).toBeCloseTo(inset, 1);
    expectSmooth(upper);
    const V0 = solveMainBouts(p)!.V0!;
    expect(nearest([pointOnCircle(V0, V0.end)], q)).toBeCloseTo(inset, 1);
    const neck = s.blocks!.neck;
    expect(Math.max(...q.map(pt => pt.y))).toBeCloseTo(Math.min(neck.Pt1.y, neck.Pt2.y) - inset, 1);
  });

  it('leaves the clamp box off for a maker who cuts their own, the outline untouched', () => {
    const p = seeded();
    const withBox = solved(p);
    p.mould!.clampBox = 'none';
    const without = solved(p);
    expect(without.clampBox).toEqual([]);
    expect(without.outline).toBe(withBox.outline);
  });

  it('thickens the walls with the window inset', () => {
    const p = seeded();
    const thin = nearest(points(solved(p).clampBox[0]), points(solved(p).ribOutline!));
    p.mould!.windowInset += 5;
    const thick = nearest(points(solved(p).clampBox[0]), points(solved(p).ribOutline!));
    expect(thick).toBeCloseTo(thin + 5, 1);
  });

  it('fails the clamp box on a cleared inset, the mould still drawn', () => {
    const p = seeded();
    p.mould!.windowInset = null as unknown as number;
    const s = solveMould(p)!;
    expect(new Set(s.failures.map(f => f.field))).toEqual(new Set(['mould.windowInset']));
    expect(s.clampBox).toEqual([]);
    expect(s.outline).toBeTruthy();
  });

  it('leaves a window uncut and says so when the inset leaves it no room, the mould still drawn', () => {
    const p = seeded();
    p.mould!.windowInset = 90;
    const s = solveMould(p)!;
    expect(s.failures.length).toBeGreaterThan(0);
    expect(s.failures.every(f => f.field === 'mould.windowInset')).toBe(true);
    expect(s.clampBox.length).toBeLessThan(3);
    expect(s.outline).toBeTruthy();
  });

  it('leaves out only the window a block is in the way of, and blames the block', () => {
    const p = seeded();
    p.mould!.upperCornerBlock.width = p.corners!.UCr.x;
    let s = solveMould(p)!;
    expect(s.failures.map(f => f.field)).toEqual(['mould.upperCornerBlock.width']);
    expect(s.clampBox.length).toBe(2);

    const q = seeded();
    const reach = solved(q).blocks!;
    q.mould!.endBlock.height += reach.lowerCorner.Pt2.y - reach.end.Pt2.y - 1;
    s = solveMould(q)!;
    expect(s.failures.map(f => f.field)).toContain('mould.endBlock.height');
    expect(s.clampBox.length).toBe(2);
  });

  // each window either runs smooth, clear of the blocks and inside the ribs, or is left out and said so
  it('never cuts a window that doubles back or runs through a block, however tall the blocks', () => {
    for (const key of ['neckBlock', 'upperCornerBlock', 'lowerCornerBlock', 'endBlock'] as const) {
      for (let times = 1; times <= 5; times += 0.5) {
        const p = seeded();
        p.mould![key].height *= times;
        const s = solveMould(p)!;
        const ribs = points(s.ribOutline!);
        const at = `${key} x${times}`;
        expect(s.clampBox.length === 3 || s.failures.length > 0, at).toBe(true);
        for (const window of s.clampBox) {
          const q = points(window);
          expect(q.every(pt => pointInPolygon(pt, ribs)), at).toBe(true);
          expect(q.some(pt => allBlocks(s).some(rect => inside(pt, rect))), at).toBe(false);
          expectSmooth(window);
        }
      }
    }
  });

  it('keeps the window inset of wood down a viol corner, tip out or in', () => {
    for (const out of [0, 4, -4]) {
      const p = blank();
      MainBoutsPanel.seed(p);
      CornersPanel.seed(p);
      p.corners!.useViolCornerUC = p.corners!.useViolCornerLC = true;
      p.corners!.UCr.x += out;
      p.corners!.LCr.x += out;
      MouldPanel.seed(p);
      const s = solved(p, MOULD_EXPORT_STEP);
      const ribs = points(s.ribOutline!);
      const corners = solveCorners(p)!;
      for (const [arc, window] of [[corners.U4!, s.clampBox[0]], [corners.L4!, s.clampBox[2]]] as const) {
        expect(nearest(points(window), ribs)).toBeCloseTo(p.mould!.windowInset, 1);
        const alongside = pointOnCircle(arc, arc.start + signedArcSweep(arc) / 4);
        expect(nearest([alongside], points(window))).toBeCloseTo(p.mould!.windowInset, 1);
        expectSmooth(window);
      }
    }
  });

  it('says when a corner block stops short of the tip and leaves it as a loose piece', () => {
    const p = seeded();
    expect(solved(p).inPieces).toBe(false);
    p.mould!.upperCornerBlock.pad.x = -1;
    const s = solved(p);
    expect(s.inPieces).toBe(true);
    expect(subpaths(s.outline!)).toBeGreaterThan(1);
  });

  it('cuts the hole pattern as a slot behind each end block and a hole beside each corner block, mirrored, in solid wood', () => {
    const p = seeded();
    p.mould!.clampBox = 'holes';
    const s = solved(p);
    const outline = points(s.outline!);
    expect(s.clampBox.length).toBe(6);
    const bounds = s.clampBox.map(cut => pathsBounds([cut]));
    s.clampBox.forEach((cut, i) => {
      expect(closed(cut)).toBe(true);
      const q = points(cut);
      expect(q.every(pt => pointInPolygon(pt, outline))).toBe(true);
      expect(q.some(pt => allBlocks(s).some(rect => inside(pt, rect)))).toBe(false);
      const r = (bounds[i].maxY - bounds[i].minY) / 2;
      expect(nearest(q, outline)).toBeGreaterThan(r / 2 - 0.3);
      const twin = bounds.some(b => Math.abs(b.minX + bounds[i].maxX) < 0.05 && Math.abs(b.maxX + bounds[i].minX) < 0.05 && Math.abs(b.minY - bounds[i].minY) < 0.05);
      expect(twin, `cutout ${i}`).toBe(true);
    });
    // a corner hole never reaches past its block along the body
    for (const [block, holes] of [[s.blocks!.upperCorner, bounds.slice(1, 3)], [s.blocks!.lowerCorner, bounds.slice(3, 5)]] as const) {
      for (const hole of holes) {
        expect(hole.minY).toBeGreaterThan(Math.min(block.Pt1.y, block.Pt2.y) - 0.05);
        expect(hole.maxY).toBeLessThan(Math.max(block.Pt1.y, block.Pt2.y) + 0.05);
        expect(hole.maxX - hole.minX).toBeCloseTo(hole.maxY - hole.minY, 1);
      }
    }
    for (let i = 0; i < bounds.length; i++) {
      for (let j = i + 1; j < bounds.length; j++) {
        const a = bounds[i], b = bounds[j];
        expect(a.maxX < b.minX || b.maxX < a.minX || a.maxY < b.minY || b.maxY < a.minY, `cutouts ${i} and ${j}`).toBe(true);
      }
    }
  });

  it('leaves out the holes the mould has no room for and says so, the mould still drawn', () => {
    const p = seeded();
    p.mould!.clampBox = 'holes';
    p.mould!.neckBlock.height *= 4;
    const s = solveMould(p)!;
    expect(s.failures.map(f => f.field)).toEqual(['mould.neckBlock.height']);
    expect(s.clampBox.length).toBeLessThan(6);
    expect(s.outline).toBeTruthy();
  });

  it('drills the alignment holes on the centre line, the bit across, in solid wood with a wall round each', () => {
    const placed: Circle[][] = [];
    for (const clampBox of ['windows', 'holes', 'none'] as const) {
      const p = seeded();
      p.mould!.alignmentHoles = true;
      p.mould!.clampBox = clampBox;
      const s = solved(p);
      const r = p.mould!.bitDiameter / 2;
      const cuts = [s.outline!, ...s.clampBox].map(points);
      expect(s.alignmentHoles.length).toBe(2);
      for (const hole of s.alignmentHoles) {
        expect(hole.x).toBe(0);
        expect(hole.r).toBeCloseTo(r, 9);
        expect(pointInPolygon(hole, cuts[0])).toBe(true);
        expect(s.clampBox.some(window => pointInPolygon(hole, points(window)))).toBe(false);
        for (const cut of cuts) expect(nearest([hole], cut)).toBeGreaterThan(2 * r - 1e-6);
      }
      placed.push(s.alignmentHoles);
    }
    expect(placed[1]).toEqual(placed[0]);
    expect(placed[2]).toEqual(placed[0]);
  });

  it('leaves the alignment holes out until asked, and fails them alone with no bit to plunge them', () => {
    const p = seeded();
    expect(solved(p).alignmentHoles).toEqual([]);
    p.mould!.alignmentHoles = true;
    p.mould!.bitDiameter = 0;
    const s = solveMould(p)!;
    expect(s.failures.map(f => f.field)).toEqual(['mould.bitDiameter']);
    expect(s.alignmentHoles).toEqual([]);
    expect(s.outline).toBeTruthy();
  });

  it('fails a block with no size or a cleared field, and cuts no mould', () => {
    const p = seeded();
    p.mould!.neckBlock.width = 0;
    let s = solveMould(p)!;
    expect(s.failures.map(f => f.field)).toEqual(['mould.neckBlock.width']);
    expect(s.outline).toBeNull();
    expect(s.clampBox).toEqual([]);

    const q = seeded();
    q.mould!.lowerCornerBlock.pad.y = null as unknown as number;
    s = solveMould(q)!;
    expect(s.failures.map(f => f.field)).toEqual(['mould.lowerCornerBlock.pad.y']);

    const r = seeded();
    r.mould!.bitDiameter = NaN;
    s = solveMould(r)!;
    expect(s.failures.map(f => f.field)).toEqual(['mould.bitDiameter']);
    expect(s.outline).toBeNull();
    expect(s.blocks).toBeTruthy();
  });

  it('leaves the alignment holes out rather than drill one where there is no wood for it', () => {
    const p = seeded();
    p.mould!.alignmentHoles = true;
    p.mould!.clampBox = 'none';
    p.mould!.neckBlock.height = p.mould!.bitDiameter;
    const s = solveMould(p)!;
    expect(s.failures.map(f => f.field)).toEqual(['mould.bitDiameter']);
    expect(s.alignmentHoles).toEqual([]);
  });
});

describe('the blocks laid out for cutting', () => {
  it('lays the six blocks out apart, each closed, the upper three marked U and the lower L', () => {
    const pieces = buildBlockLayout(solved(seeded()));
    expect(pieces.map(b => b.label).sort()).toEqual(['L', 'L', 'L', 'U', 'U', 'U']);
    for (const piece of pieces) expect(closed(piece.path)).toBe(true);
    const bounds = pieces.map(b => pathsBounds([b.path]));
    for (let i = 0; i < bounds.length; i++) {
      for (let j = i + 1; j < bounds.length; j++) {
        const a = bounds[i], b = bounds[j];
        const apart = a.maxX <= b.minX || b.maxX <= a.minX || a.maxY <= b.minY || b.maxY <= a.minY;
        expect(apart, `pieces ${i} and ${j}`).toBe(true);
      }
    }
  });
});

describe('a cornerless mould', () => {
  const cornerless = (): ViolinFamilyParams => {
    const p = seeded();
    p.corners!.cornerless = true;
    return p;
  };

  it('is notched for the neck and end blocks alone, whatever the corner blocks hold', () => {
    const p = cornerless();
    p.mould!.upperCornerBlock.width = 0;
    const s = solved(p);
    expect(s.blocks!.upperCorner).toBeNull();
    expect(s.blocks!.lowerCorner).toBeNull();
    expect(s.reliefs.length).toBe(4);
    expect(s.inPieces).toBe(false);
    expect(buildBlockLayout(s).length).toBe(2);
  });

  it('keeps two beams across, with every window a wall in from the ribs', () => {
    const p = cornerless();
    const s = solved(p);
    const web = p.mould!.windowInset / 2;
    const [upper, center, lower] = s.clampBox.map(d => pathsBounds([d]));
    expect(upper.minY - center.maxY).toBeCloseTo(web, 3);
    expect(center.minY - lower.maxY).toBeCloseTo(web, 3);
    for (const d of s.clampBox) {
      expect(closed(d)).toBe(true);
      expectSmooth(d);
      expect(nearest(points(d), points(s.ribOutline!))).toBeGreaterThan(p.mould!.windowInset - 0.01);
    }
  });

  it('cuts the hole pattern as the two slots alone', () => {
    const p = cornerless();
    p.mould!.clampBox = 'holes';
    expect(solved(p).clampBox.length).toBe(2);
  });
});
