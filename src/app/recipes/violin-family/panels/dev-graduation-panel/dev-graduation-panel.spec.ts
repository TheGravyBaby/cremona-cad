// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { dist, pointInPolygon } from '../../../../helpers/math/simpleGeometry';
import { samplePathToPolyline, splitPathStrings } from '../../../../helpers/math/pathMath';
import { buildPolylineIndex, distPointToPolylineIndexed } from '../../../../helpers/math/vibeMath';
import { Pt } from '../../../../models/types';
import { calcClearSpot, calcHoleFill, calcZones, isPointClear, calcLevelBridges, DevGraduationPanel, edgeThicknessOf, gridPoints, innerSurfaceZAt, plateMap, solveGraduation, solvedGraduation, solvedThicknessBands, solvedThicknessField, zonePoints } from './dev-graduation-panel';
import { definePurflingPath, PlateContourPanel } from '../plate-contour-panel/plate-contour-panel';
import { CornersPanel, solvedRibArcs } from '../corners-panel/corners-panel';
import { MainBoutsPanel } from '../main-bouts-panel/main-bouts-panel';
import { FlutingPanel } from '../fluting-panel/fluting-panel';
import { FHolePlacementPanel } from '../fhole-placement-panel/fhole-placement-panel';
import { FHoleContoursPanel } from '../fhole-contours-panel/fhole-contours-panel';
import { MouldPanel } from '../mould-panel/mould-panel';
import { ThemeService } from '../../../../theme/theme.service';
import { LongArchingPanel } from '../long-arching-panel/long-arching-panel';
import { solveCrossArching, surfaceZAt } from '../cross-arching-panel/cross-arching-panel';
import { GraduationParams, GraduationPoint, ViolinFamilyParams } from '../../violin-family-types';
import { DEFAULT_VIOLIN_FAMILY_PARAMS } from '../../violin-family-seed';

const blank = (): ViolinFamilyParams => JSON.parse(JSON.stringify(DEFAULT_VIOLIN_FAMILY_PARAMS));

const seeded = (p = blank()): ViolinFamilyParams => {
  MainBoutsPanel.seed(p);
  CornersPanel.seed(p);
  PlateContourPanel.seed(p);
  return p;
};
const grad = (p: ViolinFamilyParams): GraduationParams => {
  DevGraduationPanel.seed(p);
  return p.graduation!;
};
// what a Lay Grid does on each plate
const gridded = (p: ViolinFamilyParams): GraduationParams => {
  const s = grad(p);
  for (const plate of ['top', 'back'] as const) s[plate].points = gridPoints(p, SPACING, plate);
  return s;
};
const solved = (p: ViolinFamilyParams, change: (s: GraduationParams) => void = () => {}) => {
  const s = grad(p);
  change(s);
  return { settings: s, solve: solveGraduation(p)! };
};
const SPACING = 40;

const points = (d: string): Pt[] => samplePathToPolyline(d, 0.25, true);
const closed = (d: string): boolean => {
  const q = points(d);
  return dist(q[0], q[q.length - 1]) < 1e-5;
};
// each subpath sampled apart, so no chord joins one piece to the next
const mirrored = (d: string, tolerance = 0.05): boolean => {
  const pieces = splitPathStrings(d).map(points);
  const indexes = pieces.map(q => buildPolylineIndex(q));
  return pieces.flat().every(pt => indexes.some(idx => distPointToPolylineIndexed(new Pt(-pt.x, pt.y), idx) < tolerance));
};
const ribLine = (p: ViolinFamilyParams): Pt[] =>
  points(definePurflingPath(p, solvedRibArcs(p)!, 0)!);

describe('the graduation solve', () => {
  it('never writes to the params', () => {
    const p = seeded();
    grad(p);
    const snapshot = JSON.stringify(p);
    solveGraduation(p);
    solvedThicknessField(p, 'top');
    expect(JSON.stringify(p)).toBe(snapshot);
  });

  it('is null until the stage is seeded, and the seed waits for the plate edge', () => {
    const p = blank();
    MainBoutsPanel.seed(p);
    CornersPanel.seed(p);
    DevGraduationPanel.seed(p);
    expect(p.graduation).toBeUndefined();
    expect(solveGraduation(p)).toBeNull();
  });

  it('seeds both plates laid out in zones', () => {
    const p = seeded();
    const s = grad(p);
    for (const plate of ['top', 'back'] as const) {
      expect(s[plate].points.length).toBeGreaterThan(0);
      expect(s[plate].points).toEqual(zonePoints(p, plate));
    }
  });

  it('makes a closed, mirrored boundary and closed, mirrored linings with nothing to report', () => {
    const s = solved(seeded()).solve;
    expect(s.failures).toEqual([]);
    for (const d of [s.boundary!, ...splitPathStrings(s.lining!)]) expect(closed(d)).toBe(true);
    expect(mirrored(s.boundary!)).toBe(true);
    // sampling cuts the sharp corners where a lining's end meets the ribs
    expect(mirrored(s.lining!, 0.1)).toBe(true);
  });

  it('keeps the boundary inside the rib line by at least its own inset', () => {
    const p = seeded();
    const { settings, solve: s } = solved(p);
    const rib = ribLine(p);
    const idx = buildPolylineIndex(rib);
    for (const pt of points(s.boundary!)) {
      expect(pointInPolygon(pt, rib)).toBe(true);
      // sampled chords cut inside the arcs, so a hair of slack
      expect(distPointToPolylineIndexed(pt, idx)).toBeGreaterThan(settings.lining + settings.edgeInset - 0.05);
    }
  });

  it('lays the linings against the rib line, no wider than the lining', () => {
    const p = seeded();
    const { settings, solve: s } = solved(p);
    const rib = ribLine(p);
    const idx = buildPolylineIndex(rib);
    for (const pt of points(s.lining!)) {
      expect(pointInPolygon(pt, rib) || distPointToPolylineIndexed(pt, idx) < 0.05).toBe(true);
      expect(distPointToPolylineIndexed(pt, idx)).toBeLessThan(settings.lining + 0.05);
    }
  });

  it('runs each lining from one block to the next, and never into one', () => {
    const s = solved(seeded()).solve;
    const blocks = [s.blocks!.neck, s.blocks!.end, ...s.blocks!.corners].map(points);
    const indexes = blocks.map(block => buildPolylineIndex(block));
    const strips = splitPathStrings(s.lining!);
    expect(strips.length).toBe(2 * (blocks.length - 3));
    for (const strip of strips) {
      const q = points(strip);
      const touched = indexes.filter(idx => q.some(pt => distPointToPolylineIndexed(pt, idx) < 0.05));
      expect(touched.length).toBe(2);
      for (const pt of q) blocks.forEach((block, i) => expect(pointInPolygon(pt, block) && distPointToPolylineIndexed(pt, indexes[i]) > 0.05).toBe(false));
    }
  });

  it('keeps the boundary clear of the linings', () => {
    const s = solved(seeded()).solve;
    const strips = splitPathStrings(s.lining!).map(points);
    const indexes = strips.map(strip => buildPolylineIndex(strip));
    for (const pt of points(s.boundary!)) strips.forEach((strip, i) => expect(pointInPolygon(pt, strip) && distPointToPolylineIndexed(pt, indexes[i]) > 0.05).toBe(false));
  });

  it('cuts the four corner blocks to the rib line, mirrored pair by pair', () => {
    const p = seeded();
    const s = solved(p).solve;
    const rib = ribLine(p);
    const idx = buildPolylineIndex(rib);
    expect(s.blocks!.corners.length).toBe(4);
    for (const d of s.blocks!.corners) {
      expect(closed(d)).toBe(true);
      // sampling cuts across the corner's tip
      for (const pt of points(d)) expect(pointInPolygon(pt, rib) || distPointToPolylineIndexed(pt, idx) < 0.1).toBe(true);
    }
    const [upper, upperBass, lower, lowerBass] = s.blocks!.corners;
    expect(mirrored(`${upper} ${upperBass}`, 0.1)).toBe(true);
    expect(mirrored(`${lower} ${lowerBass}`, 0.1)).toBe(true);
  });

  it('makes two closed blocks on the rib line, each with a flat inner face', () => {
    const p = seeded();
    const s = solved(p).solve;
    const rib = ribLine(p);
    const idx = buildPolylineIndex(rib);
    for (const [d, inward] of [[s.blocks!.neck, 1], [s.blocks!.end, -1]] as const) {
      expect(closed(d)).toBe(true);
      // the boolean's seam on the centreline leaves a sampled sliver
      expect(mirrored(d, 0.1)).toBe(true);
      const q = points(d);
      for (const pt of q) expect(pointInPolygon(pt, rib) || distPointToPolylineIndexed(pt, idx) < 0.05).toBe(true);
      // the face is the block's extreme toward the body, and a run of points share it
      const face = inward > 0 ? Math.min(...q.map(pt => pt.y)) : Math.max(...q.map(pt => pt.y));
      const onFace = q.filter(pt => Math.abs(pt.y - face) < 1e-6);
      expect(Math.max(...onFace.map(pt => pt.x)) - Math.min(...onFace.map(pt => pt.x))).toBeGreaterThan(1);
      // and nothing of the block reaches the rib line at the face's level: the corners are rounded
      for (const pt of onFace) expect(distPointToPolylineIndexed(pt, idx)).toBeGreaterThan(0.5);
    }
  });

  it('trims each corner block on a straight from one lining\'s inner edge to the other\'s', () => {
    const p = seeded();
    const { settings, solve: s } = solved(p);
    const idx = buildPolylineIndex(ribLine(p));
    const onInnerEdge = (q: Pt) => Math.abs(distPointToPolylineIndexed(q, idx) - settings.lining) < 0.05;
    for (const d of s.blocks!.corners) {
      // each command's end point, and whether it was reached by a straight
      const steps = (d.match(/[MLAZ][^MLAZ]*/g) ?? []).filter(c => c[0] !== 'Z').map(c => {
        const n = c.slice(1).trim().split(/[\s,]+/).map(Number);
        return { straight: c[0] === 'L', end: new Pt(n[n.length - 2], n[n.length - 1]) };
      });
      const trims = steps.filter((step, i) => i > 0 && step.straight && onInnerEdge(step.end) && onInnerEdge(steps[i - 1].end) && dist(step.end, steps[i - 1].end) > 1);
      expect(trims.length).toBe(1);
    }
  });

  it('cuts the boundary straight across the blocks, the flat inset off their faces, and runs the linings up beside them', () => {
    const { settings, solve: s } = solved(seeded());
    const inset = settings.edgeInset;
    const neck = points(s.blocks!.neck);
    const end = points(s.blocks!.end);
    const neckFace = Math.min(...neck.map(pt => pt.y)) - inset;
    const endFace = Math.max(...end.map(pt => pt.y)) + inset;
    const boundary = points(s.boundary!);
    expect(closed(s.boundary!)).toBe(true);
    for (const pt of boundary) {
      expect(pt.y).toBeLessThanOrEqual(neckFace + 1e-6);
      expect(pt.y).toBeGreaterThanOrEqual(endFace - 1e-6);
    }
    // a straight run along each face
    for (const face of [neckFace, endFace]) {
      const onFace = boundary.filter(pt => Math.abs(pt.y - face) < 1e-6);
      expect(Math.max(...onFace.map(pt => pt.x)) - Math.min(...onFace.map(pt => pt.x))).toBeGreaterThan(10);
    }
    // the linings pass beside the neck block, past its face
    const lining = points(s.lining!);
    expect(Math.max(...lining.map(pt => pt.y))).toBeGreaterThan(neckFace + 1);
  });

  it('holds the boundary off the blocks by a positive block margin, leaving the blocks alone', () => {
    const p = seeded();
    const tight = solved(p).solve;
    const held = solved(p, s => s.blockMargin = 5).solve;
    const top = (d: string) => Math.max(...points(d).map(pt => pt.y));
    const bottom = (d: string) => Math.min(...points(d).map(pt => pt.y));
    expect(top(tight.boundary!) - top(held.boundary!)).toBeCloseTo(5, 3);
    expect(bottom(held.boundary!) - bottom(tight.boundary!)).toBeCloseTo(5, 3);
    expect(held.blocks!.neck).toBe(tight.blocks!.neck);
    expect(held.blocks!.end).toBe(tight.blocks!.end);
  });

  it('trims the blocks back by a negative block margin and runs the boundary up to the trimmed faces', () => {
    const p = seeded();
    const whole = solved(p).solve;
    const trimmed = solved(p, s => s.blockMargin = -5).solve;
    const top = (d: string) => Math.max(...points(d).map(pt => pt.y));
    const bottom = (d: string) => Math.min(...points(d).map(pt => pt.y));
    // each block's face moves toward the ribs, its outer face staying put
    expect(bottom(trimmed.blocks!.neck) - bottom(whole.blocks!.neck)).toBeCloseTo(5, 3);
    expect(top(trimmed.blocks!.neck)).toBeCloseTo(top(whole.blocks!.neck), 3);
    expect(top(whole.blocks!.end) - top(trimmed.blocks!.end)).toBeCloseTo(5, 3);
    expect(bottom(trimmed.blocks!.end)).toBeCloseTo(bottom(whole.blocks!.end), 3);
    // and the boundary follows the new faces, the flat inset off them
    const inset = p.graduation!.edgeInset;
    expect(bottom(trimmed.blocks!.neck) - top(trimmed.boundary!)).toBeCloseTo(inset, 3);
    expect(bottom(trimmed.boundary!) - top(trimmed.blocks!.end)).toBeCloseTo(inset, 3);
    expect(trimmed.failures).toEqual([]);
  });

  it('refuses a margin that trims a block away', () => {
    const s = solved(seeded(), g => g.blockMargin = -1000).solve;
    expect(s.blocks).toBeNull();
    expect(s.failures.map(f => f.unsolved)).toEqual([['blockMargin']]);
    // the loops still solve, uncut
    expect(s.lining).not.toBeNull();
    expect(s.boundary).not.toBeNull();
  });

  it('refuses an edge inset with no value', () => {
    const s = solved(seeded(), g => g.edgeInset = NaN).solve;
    expect(s.lining).not.toBeNull();
    expect(s.boundary).toBeNull();
    expect(s.failures.map(f => f.unsolved)).toEqual([['edgeInset']]);
  });

  it('refuses a lining of no thickness', () => {
    const s = solved(seeded(), g => g.lining = 0).solve;
    expect(s.lining).toBeNull();
    expect(s.failures.some(f => f.unsolved.includes('lining'))).toBe(true);
  });
});

describe('the graduation grid', () => {
  it('lays every point inside the boundary, on a lattice with a column on the joint', () => {
    const p = seeded();
    const { solve } = solved(p);
    const loop = points(solve.boundary!);
    for (const plate of ['top', 'back'] as const) {
      const spacing = 35, grid = gridPoints(p, spacing, plate);
      expect(grid.length).toBeGreaterThan(4);
      for (const pt of grid) {
        expect(pointInPolygon(new Pt(pt.x, pt.y), loop)).toBe(true);
        expect(Math.abs(pt.x / spacing - Math.round(pt.x / spacing))).toBeLessThan(1e-6);
      }
      expect(grid.some(pt => pt.x === 0)).toBe(true);
      const ys = [...new Set(grid.map(pt => pt.y))].sort((a, b) => a - b);
      for (let i = 1; i < ys.length; i++) expect(ys[i] - ys[i - 1]).toBeCloseTo(spacing, 1);
    }
  });

  it('reads top to bottom, bass to treble', () => {
    const grid = gridPoints(seeded(), SPACING, 'top');
    for (let i = 1; i < grid.length; i++) {
      const a = grid[i - 1], b = grid[i];
      expect(b.y < a.y || (b.y === a.y && b.x > a.x)).toBe(true);
    }
  });

  it('starts every point at its own plate\'s edge thickness', () => {
    const p = seeded();
    FlutingPanel.seed(p);
    LongArchingPanel.seed(p);
    p.arching!.top.thickness = 4.2;
    p.arching!.back.thickness = 4.7;
    solved(p);
    const top = gridPoints(p, SPACING, 'top'), back = gridPoints(p, SPACING, 'back');
    expect(top.length).toBeGreaterThan(0);
    expect(top.every(pt => pt.thickness === 4.2)).toBe(true);
    expect(back.every(pt => pt.thickness === 4.7)).toBe(true);
  });

  it('fills in as the spacing closes', () => {
    const p = seeded();
    solved(p);
    const coarse = gridPoints(p, SPACING, 'top').length;
    expect(gridPoints(p, SPACING / 2, 'top').length).toBeGreaterThan(2 * coarse);
  });

  it('is empty while the boundary is unsolved', () => {
    const p = seeded();
    solved(p, s => s.edgeInset = NaN);
    expect(gridPoints(p, SPACING, 'top')).toEqual([]);
  });

  it('leaves the loops alone when a point is edited', () => {
    const p = seeded();
    const { settings } = solved(p, s => s.top.points = gridPoints(p, SPACING, 'top'));
    const loops = solvedGraduation(p);
    settings.top.points[0].thickness += 1;
    settings.top.points[0].x += 3;
    expect(solvedGraduation(p)).toBe(loops);
  });
});

describe('an added point', () => {
  it('lands inside the ground, clear of every point already placed, until the plate is full', () => {
    const p = seeded();
    const { solve } = solved(p);
    const ground = solve.ground!;
    const placed: GraduationPoint[] = [];
    for (let at = calcClearSpot(ground, placed); at && placed.length < 500; at = calcClearSpot(ground, placed)) {
      expect(pointInPolygon(at, ground.loop)).toBe(true);
      expect(isPointClear(placed, at)).toBe(true);
      placed.push({ x: at.x, y: at.y, thickness: 3 });
    }
    expect(placed.length).toBeGreaterThan(4);
    expect(calcClearSpot(ground, placed)).toBeNull();
  });

  it('finds no spot on a plate already laid closer than the clearance', () => {
    const p = seeded();
    const { solve } = solved(p);
    expect(calcClearSpot(solve.ground!, gridPoints(p, 5, 'top'))).toBeNull();
  });
});

describe('the plate map', () => {
  const holdsEveryPointOnce = (map: ReturnType<typeof plateMap>, count: number) => {
    const cells = map.rows.flatMap(row => row.cells).filter((i): i is number => i !== null);
    expect(cells.length).toBe(count);
    expect(new Set(cells).size).toBe(count);
  };

  it('sets a grid out as it lies: a row per station top to bottom, a column per line bass to treble', () => {
    const g = gridded(seeded()).top;
    const map = plateMap(g.points);
    holdsEveryPointOnce(map, g.points.length);
    expect(map.rows.every(row => row.cells.length === map.columns)).toBe(true);
    const rowY = map.rows.map(row => g.points[row.cells.find(i => i !== null)!].y);
    for (let r = 1; r < rowY.length; r++) expect(rowY[r]).toBeLessThan(rowY[r - 1]);
    for (const [r, row] of map.rows.entries()) for (const i of row.cells) if (i !== null) expect(g.points[i].y).toBe(rowY[r]);
    for (let c = 0; c < map.columns!; c++) {
      const xs = new Set(map.rows.map(row => row.cells[c]).filter((i): i is number => i !== null).map(i => g.points[i].x));
      expect(xs.size).toBe(1);
    }
    const columnX = (c: number) => g.points[map.rows.map(row => row.cells[c]).find(i => i !== null)!].x;
    for (let c = 1; c < map.columns!; c++) expect(columnX(c)).toBeGreaterThan(columnX(c - 1));
  });

  // how many cells a point sits from the one it was dealt
  const travel = (map: ReturnType<typeof plateMap>, pts: { x: number; y: number }[]) => map.rows.flatMap((row, r) => row.cells.flatMap((i, c) => {
    if (i === null) return [];
    const { left, top, dx, dy } = map.lattice!;
    return [Math.hypot((pts[i].x - (left + c * dx)) / dx, (pts[i].y - (top - r * dy)) / dy)];
  }));

  it('deals the zones onto a lattice centred on the joint, each a short way from where it lies', () => {
    const p = seeded();
    grad(p);
    const loop = points(solveGraduation(p)!.boundary!);
    const extent = { minX: Math.min(...loop.map(q => q.x)), maxX: Math.max(...loop.map(q => q.x)), minY: Math.min(...loop.map(q => q.y)), maxY: Math.max(...loop.map(q => q.y)) };
    const g = { points: zonePoints(p, 'back') };
    const map = plateMap(g.points, extent);
    holdsEveryPointOnce(map, g.points.length);
    expect(map.labelled).toBe(false);
    expect(map.columns % 2).toBe(1);
    expect(map.rows.every(row => row.cells.length === map.columns)).toBe(true);
    const { left, dx } = map.lattice!;
    expect(left + ((map.columns - 1) / 2) * dx).toBeCloseTo(0, 6);
    expect(Math.max(...travel(map, g.points))).toBeLessThan(2.5);
    expect(map.rows[0].cells.some(i => i !== null)).toBe(true);
    expect(map.rows[map.rows.length - 1].cells.some(i => i !== null)).toBe(true);
  });

  it('keeps a grid set out as it lies while its points stay near the lattice, and deals it once they stray', () => {
    const g = gridded(seeded()).top;
    expect(plateMap(g.points).labelled).toBe(true);
    const nudged = g.points.map((pt, i) => i === 3 ? { ...pt, x: pt.x + 7, y: pt.y - 4 } : pt);
    expect(plateMap(nudged).labelled).toBe(true);
    const strayed = g.points.map((pt, i) => ({ ...pt, x: pt.x + i, y: pt.y + (i % 3) }));
    const map = plateMap(strayed);
    expect(map.labelled).toBe(false);
    holdsEveryPointOnce(map, strayed.length);
  });

  it('deals loose points onto the lattice too, and has no rows without points', () => {
    const pts = [{ x: 0, y: 100 }, { x: 0, y: 101 }, { x: 40, y: 200 }, { x: -60, y: 50 }].map(q => ({ ...q, thickness: 3 }));
    const map = plateMap(pts, null);
    holdsEveryPointOnce(map, pts.length);
    expect(Math.max(...travel(map, pts))).toBeLessThan(2.5);
    expect(plateMap([]).rows).toEqual([]);
  });
});

describe('the thickness field', () => {
  const arched = (): ViolinFamilyParams => {
    const p = seeded();
    FlutingPanel.seed(p);
    LongArchingPanel.seed(p);
    return p;
  };
  const centre = (loop: Pt[]): Pt => {
    const ys = loop.map(q => q.y);
    return new Pt(0, (Math.min(...ys) + Math.max(...ys)) / 2);
  };

  it('is nothing on a plate with no readings', () => {
    const p = arched();
    const s = gridded(p);
    s.back.points = [];
    expect(solvedThicknessField(p, 'back')).toBeNull();
    expect(solvedThicknessBands(p, 'back')).toEqual([]);
    expect(solvedThicknessField(p, 'top')).not.toBeNull();
  });

  it('is nothing until the boundary solves', () => {
    const p = arched();
    const s = gridded(p);
    s.edgeInset = NaN;
    expect(solvedThicknessField(p, 'back')).toBeNull();
  });

  it('reads every point\'s own thickness at the point, the boundary\'s own reading on the boundary, and the edge thickness off the plate', () => {
    const p = arched();
    const s = gridded(p);
    s.back.points.forEach((pt, i) => pt.thickness = 2 + (i % 5) * 0.5);
    const f = solvedThicknessField(p, 'back')!;
    for (const pt of s.back.points) expect(f.at(pt.x, pt.y)).toBeCloseTo(pt.thickness, 9);
    // the boundary is read at samples along it, and the spline runs between them
    for (const q of f.loop.filter((_, i) => i % 7 === 0)) expect(Math.abs(f.interpolated(q.x, q.y) - f.edgeAt(q.x, q.y))).toBeLessThan(0.2);
    expect(f.at(p.body.width, -10)).toBe(f.edge);
  });

  it('reads the boundary off the arching over the flat, not the edge thickness', () => {
    const p = arched();
    const s = gridded(p);
    const surface = solveCrossArching(p)!.back!;
    const f = solvedThicknessField(p, 'back')!;
    const readings = f.loop.map(q => f.edgeAt(q.x, q.y));
    // the boundary takes off inside the fluting, so somewhere the wood is thinner than the edge
    expect(Math.min(...readings)).toBeLessThan(f.edge - 0.1);
    for (const [i, q] of f.loop.entries()) {
      expect(readings[i]).toBeCloseTo(f.edge + surfaceZAt(surface, q.x, q.y)!, 6);
      expect(readings[i]).toBeGreaterThanOrEqual(f.edge - p.fluting!.back.depth - 1e-6);
      expect(readings[i]).toBeLessThanOrEqual(f.edge + p.arching!.back.long.height + 1e-6);
    }
    for (const q of f.loop.filter((_, i) => i % 20 === 0)) expect(f.edgeAt(-q.x, q.y)).toBeCloseTo(f.edgeAt(q.x, q.y), 2);
    // the land outside the boundary reads the same way, back to the edge thickness on the flat
    const q = f.loop[0];
    expect(f.at(q.x * 1.02, q.y)).toBeCloseTo(f.edge + surfaceZAt(surface, q.x * 1.02, q.y)!, 6);
  });

  it('never leaves the range of what was read', () => {
    const p = arched();
    const s = gridded(p);
    s.back.points.forEach((pt, i) => pt.thickness = 2 + (i % 5) * 0.5);
    const f = solvedThicknessField(p, 'back')!;
    const xs = f.loop.map(q => q.x), ys = f.loop.map(q => q.y);
    for (let y = Math.min(...ys); y <= Math.max(...ys); y += 7) {
      for (let x = Math.min(...xs); x <= Math.max(...xs); x += 7) {
        const v = f.at(x, y);
        expect(v).toBeGreaterThanOrEqual(f.range.lo - 1e-9);
        expect(v).toBeLessThanOrEqual(f.range.hi + 1e-9);
      }
    }
  });

  it('runs from a lone point\'s thickness down to the boundary\'s reading without a bullseye', () => {
    const p = arched();
    const s = gridded(p);
    const c = centre(solveGraduation(p)!.ground!.loop);
    s.back.points = [{ x: c.x, y: c.y, thickness: 5 }];
    const f = solvedThicknessField(p, 'back')!;
    expect(f.at(c.x, c.y)).toBeCloseTo(5, 9);
    // along the ray to the boundary the thickness falls the whole way, in small steps
    const q0 = f.loop[0];
    const len = Math.hypot(c.x - q0.x, c.y - q0.y);
    let previous = 5;
    for (let d = 2; d < len - 2; d += 2) {
      const v = f.at(c.x + (q0.x - c.x) * d / len, c.y + (q0.y - c.y) * d / len);
      expect(v).toBeLessThanOrEqual(previous + 1e-9);
      expect(previous - v).toBeLessThan(0.25);
      previous = v;
    }
    // and just inside the boundary it is nearly the boundary's own reading
    const x = q0.x + 2 * (c.x - q0.x) / len, y = q0.y + 2 * (c.y - q0.y) / len;
    expect(Math.abs(f.at(x, y) - f.edgeAt(x, y))).toBeLessThan(0.3);
  });

  it('mirrors across the joint for a mirrored set of readings', () => {
    const p = arched();
    const s = gridded(p);
    s.back.points.forEach(pt => pt.thickness = 2 + Math.abs(pt.x) / 50 + pt.y / 400);
    const f = solvedThicknessField(p, 'back')!;
    const ys = f.loop.map(q => q.y);
    for (let y = Math.min(...ys) + 5; y <= Math.max(...ys) - 5; y += 15) {
      // the boundary is a sampled loop, its chords not quite mirrored
      for (let x = 5; x <= 40; x += 10) expect(f.at(-x, y)).toBeCloseTo(f.at(x, y), 3);
    }
  });

  describe('round the f-holes', () => {
    const holed = (): ViolinFamilyParams => {
      const p = arched();
      FHolePlacementPanel.seed(p);
      FHoleContoursPanel.seed(p);
      return p;
    };
    const settled = (p: ViolinFamilyParams) => {
      const s = gridded(p);
      // thicker than anything else on the plate, the boundary's arched readings included, so it
      // shows in the range
      s.fHoleThickness = edgeThicknessOf(p, 'top') + p.arching!.top.long.height + 1;
      s.top.points.forEach(pt => pt.thickness = edgeThicknessOf(p, 'top') - 1);
      return s;
    };
    const inside = (hole: Pt[]): Pt => {
      const xs = hole.map(q => q.x), ys = hole.map(q => q.y);
      return new Pt((Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2);
    };

    it('solves both holes, mirrored', () => {
      const p = holed();
      const s = settled(p);
      const g = solveGraduation(p)!;
      expect(g.holes.length).toBe(2);
      const idx = buildPolylineIndex(g.holes[0]);
      for (const q of g.holes[1]) expect(distPointToPolylineIndexed(new Pt(-q.x, q.y), idx)).toBeLessThan(0.05);
    });

    it('reads the f-hole thickness on each outline and in the hole, and the edge thickness clear of it', () => {
      const p = holed();
      const s = settled(p);
      const f = solvedThicknessField(p, 'top')!;
      const g = solveGraduation(p)!;
      // the outline is read at samples along it, and the spline runs between them: it strays by a
      // small share of how far the f-hole thickness stands off the points' thickness
      const contrast = s.fHoleThickness - s.top.points[0].thickness;
      for (const hole of g.holes) {
        for (const q of hole.filter((_, i) => i % 25 === 0)) expect(Math.abs(f.at(q.x, q.y) - s.fHoleThickness)).toBeLessThan(0.03 * contrast);
        const c = inside(hole);
        // the stem is narrow; a point in it may miss the wood, so check the bounding box's centre only if it is in the hole
        if (pointInPolygon(c, hole)) expect(f.at(c.x, c.y)).toBe(s.fHoleThickness);
      }
      expect(f.range.hi).toBeCloseTo(s.fHoleThickness, 9);
      // the field is continuous: just off the outline it is still nearly the f-hole thickness
      const q = g.holes[0][0];
      const idx = buildPolylineIndex(g.holes[0]);
      const near = [new Pt(q.x + 0.3, q.y), new Pt(q.x - 0.3, q.y), new Pt(q.x, q.y + 0.3), new Pt(q.x, q.y - 0.3)]
        .filter(pt => !pointInPolygon(pt, g.holes[0]) && distPointToPolylineIndexed(pt, idx) > 0.1);
      for (const pt of near) expect(Math.abs(f.at(pt.x, pt.y) - s.fHoleThickness)).toBeLessThan(0.5);
    });

    it('mirrors across the joint', () => {
      const p = holed();
      const s = settled(p);
      const f = solvedThicknessField(p, 'top')!;
      const g = solveGraduation(p)!;
      const xs = g.holes[0].map(q => q.x), ys = g.holes[0].map(q => q.y);
      // the boundary's sampled chords are mirrored only to a hair, and the holes' contrast magnifies that
      const contrast = s.fHoleThickness - s.top.points[0].thickness;
      for (let y = Math.min(...ys) - 10; y <= Math.max(...ys) + 10; y += 8) {
        for (let x = Math.min(...xs) - 10; x <= Math.max(...xs) + 10; x += 6) expect(Math.abs(f.at(-x, y) - f.at(x, y))).toBeLessThan(0.001 * contrast);
      }
    });

    it('lays no grid point in a hole or hard beside one, where there is no wood to read', () => {
      const p = holed();
      const s = settled(p);
      const g = solveGraduation(p)!;
      expect(s.top.points.length).toBeGreaterThan(4);
      for (const pt of s.top.points) {
        for (const hole of g.holes) {
          expect(pointInPolygon(new Pt(pt.x, pt.y), hole)).toBe(false);
          expect(distPointToPolylineIndexed(new Pt(pt.x, pt.y), buildPolylineIndex(hole))).toBeGreaterThan(5);
        }
      }
    });

    it('leaves the holes off the back altogether', () => {
      const p = holed();
      const s = settled(p);
      const back = solvedThicknessField(p, 'back')!;
      expect(back.range.hi).toBeLessThan(s.fHoleThickness);
    });

    it('leaves the holes blank on the map while the field still answers in them', () => {
      const p = holed();
      const s = settled(p);
      const g = solveGraduation(p)!;
      const f = solvedThicknessField(p, 'top')!;
      const bands = solvedThicknessBands(p, 'top');
      expect(bands.length).toBeGreaterThan(1);
      for (const hole of g.holes) {
        const c = inside(hole);
        if (!pointInPolygon(c, hole)) continue;
        expect(f.at(c.x, c.y)).toBe(s.fHoleThickness);
        // the lowest band is the whole ground; a point in a hole is in no ring of it
        for (const { polygons } of bands) {
          for (const poly of polygons) {
            const inOuter = pointInPolygon(c, poly[0]);
            const inAHole = poly.slice(1).some(h => pointInPolygon(c, h));
            expect(inOuter && !inAHole).toBe(false);
          }
        }
      }
    });

    it('lies level between the holes and the points beside them that share their thickness', () => {
      const p = holed();
      const s = grad(p);
      const g = solveGraduation(p)!;
      const reach = Math.min(...g.holes.flat().map(q => Math.abs(q.x)));
      const ys = g.holes[0].map(q => q.y);
      const lo = Math.min(...ys), hi = Math.max(...ys);
      s.fHoleThickness = edgeThicknessOf(p, 'top') + 1.5;
      // three on the joint the height of the holes at their thickness, the plate thin beyond them
      s.top.points = [
        ...[lo, (lo + hi) / 2, hi].map(y => ({ x: 0, y, thickness: s.fHoleThickness })),
        ...[lo - 60, hi + 60].map(y => ({ x: 0, y, thickness: edgeThicknessOf(p, 'top') - 1 })),
      ];
      const f = solvedThicknessField(p, 'top')!;
      for (let y = lo + 5; y <= hi - 5; y += 5) {
        for (let x = 0; x < reach - 2; x += 3) expect(Math.abs(f.interpolated(x, y) - s.fHoleThickness)).toBeLessThan(0.05);
      }
    });

    it('fills each hole with readings inside it, mirrored', () => {
      const p = holed();
      grad(p);
      const [a, b] = solveGraduation(p)!.holes.map(hole => ({ hole, fill: calcHoleFill(hole) }));
      expect(a.fill.length).toBeGreaterThan(10);
      expect(b.fill.length).toBe(a.fill.length);
      for (const q of a.fill) {
        expect(pointInPolygon(q, a.hole)).toBe(true);
        expect(b.fill.some(m => Math.hypot(m.x + q.x, m.y - q.y) < 1e-9)).toBe(true);
      }
    });

    it('has no holes before the contours are drafted', () => {
      const p = arched();
      const s = settled(p);
      const g = solveGraduation(p)!;
      expect(g.holes).toEqual([]);
      expect(solvedThicknessField(p, 'top')!.range.hi).toBeLessThan(s.fHoleThickness);
    });
  });

  describe('between neighbours that agree', () => {
    const square = [new Pt(-100, -100), new Pt(100, -100), new Pt(100, 100), new Pt(-100, 100)];
    const pt = (x: number, y: number, thickness: number) => ({ x, y, thickness });

    it('bridges two points alike with readings on the line between them, at their thickness', () => {
      const bridges = calcLevelBridges([pt(-30, 0, 5), pt(30, 10, 5)], [], 3, square);
      expect(bridges.length).toBeGreaterThan(1);
      for (const b of bridges) {
        expect(b.v).toBe(5);
        expect(Math.abs((b.x + 30) * 10 - b.y * 60)).toBeLessThan(1e-9);
        expect(Math.abs(b.x)).toBeLessThan(30);
      }
    });

    it('leaves alone points that differ, and two alike with a third standing between them', () => {
      expect(calcLevelBridges([pt(-30, 0, 5), pt(30, 0, 4.9)], [], 3, square)).toEqual([]);
      const bridges = calcLevelBridges([pt(-30, 0, 5), pt(30, 0, 5), pt(0, 5, 4)], [], 3, square);
      expect(bridges).toEqual([]);
    });

    it('bridges a point to a hole at the hole\'s thickness, but never through one or off the plate', () => {
      const hole = [new Pt(40, -20), new Pt(46, -20), new Pt(46, 20), new Pt(40, 20)];
      const near = calcLevelBridges([pt(0, 0, 5)], [hole], 5, square);
      expect(near.length).toBeGreaterThan(1);
      for (const b of near) {
        expect(b.y).toBeCloseTo(0, 9);
        expect(b.x).toBeGreaterThan(0);
        expect(b.x).toBeLessThan(40);
      }
      expect(calcLevelBridges([pt(0, 0, 5)], [hole], 4, square)).toEqual([]);
      expect(calcLevelBridges([pt(0, 0, 5), pt(80, 0, 5)], [hole], 3, square)).toEqual([]);
      const notch = [new Pt(-100, -100), new Pt(100, -100), new Pt(100, 100), new Pt(0, 10), new Pt(-100, 100)];
      expect(calcLevelBridges([pt(-60, 50, 5), pt(60, 50, 5)], [], 3, notch)).toEqual([]);
    });

    it('holds the field level along the line between them, where a lone pair lets it swell', () => {
      const p = arched();
      grad(p);
      const c = centre(solveGraduation(p)!.ground!.loop);
      const thick = edgeThicknessOf(p, 'back') + 1.5;
      p.graduation!.back.points = [-40, 0, 40].map(dy => ({ x: 0, y: c.y + dy, thickness: thick }));
      const f = solvedThicknessField(p, 'back')!;
      for (let dy = -40; dy <= 40; dy += 4) expect(Math.abs(f.interpolated(0, c.y + dy) - thick)).toBeLessThan(0.02);
    });
  });

  it('maps a plate read alike all over as whole bands, none broken up by a contour at the reading', () => {
    const p = arched();
    grad(p);
    const read = edgeThicknessOf(p, 'back');
    p.graduation!.back.points = zonePoints(p, 'back').map(pt => ({ ...pt, thickness: read }));
    const bands = solvedThicknessBands(p, 'back');
    expect(bands.length).toBeGreaterThan(1);
    for (const { level, polygons } of bands) {
      expect(Math.abs(level - read)).toBeGreaterThan(0.1);
      // the plate is thin at the edge and thicker within, so the ground above a level under the
      // reading is one piece with nothing cut out of it
      if (level < read) expect(polygons.map(poly => poly.length)).toEqual([1]);
    }
  });

  it('maps the field in bands cut to the boundary, thin to thick', () => {
    const p = arched();
    const s = gridded(p);
    s.back.points.forEach((pt, i) => pt.thickness = 2 + (i % 5) * 0.5);
    const f = solvedThicknessField(p, 'back')!;
    const bands = solvedThicknessBands(p, 'back');
    expect(bands.length).toBeGreaterThan(3);
    const idx = buildPolylineIndex(f.loop);
    for (let i = 1; i < bands.length; i++) expect(bands[i].level).toBeGreaterThan(bands[i - 1].level);
    for (const { polygons } of bands) {
      for (const poly of polygons) for (const ring of poly) for (const q of ring) {
        expect(pointInPolygon(q, f.loop) || distPointToPolylineIndexed(q, idx) < 0.5).toBe(true);
      }
    }
    // the lowest band is the whole ground; a band's level is met somewhere inside it
    const area = (ring: Pt[]) => Math.abs(ring.reduce((a, q, i) => a + q.x * ring[(i + 1) % ring.length].y - ring[(i + 1) % ring.length].x * q.y, 0)) / 2;
    const outer = (b: { polygons: Pt[][][] }) => b.polygons.reduce((a, poly) => a + area(poly[0]), 0);
    for (let i = 1; i < bands.length; i++) expect(outer(bands[i])).toBeLessThanOrEqual(outer(bands[i - 1]) + 1e-6);
  });
});

describe('the inner surface', () => {
  const graduated = (): ViolinFamilyParams => {
    const p = seeded();
    FlutingPanel.seed(p);
    FHolePlacementPanel.seed(p);
    FHoleContoursPanel.seed(p);
    LongArchingPanel.seed(p);
    const s = gridded(p);
    // thickness by station alone, so the field is mirrored across the joint
    s.top.points.forEach(pt => pt.thickness = 2.5 + Math.abs(Math.sin(pt.y / 40)));
    return p;
  };

  it('is nothing before the plate is graduated', () => {
    const p = seeded();
    FlutingPanel.seed(p);
    LongArchingPanel.seed(p);
    expect(solvedThicknessField(p, 'top')).toBeNull();
  });

  it('stands under the outside, mirrored across the joint, and is nothing off the plate', () => {
    const p = graduated();
    const surface = solveCrossArching(p)!.top!;
    const f = solvedThicknessField(p, 'top')!;
    const xs = f.loop.map(q => q.x), ys = f.loop.map(q => q.y);
    let read = 0;
    for (let y = Math.min(...ys) + 5; y < Math.max(...ys) - 5; y += 23) {
      for (let x = 3; x < Math.max(...xs) - 5; x += 17) {
        if (!pointInPolygon(new Pt(x, y), f.loop)) continue;
        const inner = innerSurfaceZAt(surface, f, x, y)!;
        expect(inner).toBeLessThan(surfaceZAt(surface, x, y)!);
        // the field is sampled, so its two halves agree to the sampling, not exactly
        expect(innerSurfaceZAt(surface, f, -x, y)!).toBeCloseTo(inner, 2);
        read++;
      }
    }
    expect(read).toBeGreaterThan(10);
    expect(innerSurfaceZAt(surface, f, p.body.width, p.body.height / 2)).toBeNull();
  });
});

describe('the zones layout', () => {
  const zoned = (p = seeded()) => {
    grad(p);
    const zones = calcZones(p, 'back');
    return { zones, points: zones.map(z => z.point), loop: points(solveGraduation(p)!.boundary!) };
  };

  it('lays seventeen named zones inside the boundary, the sides mirrored', () => {
    const { zones, points: pts, loop } = zoned();
    expect(pts.length).toBe(17);
    expect(new Set(zones.map(z => z.zone)).size).toBe(17);
    for (const pt of pts) {
      expect(pointInPolygon(new Pt(pt.x, pt.y), loop)).toBe(true);
      expect(pts.some(q => q.x === -pt.x && q.y === pt.y)).toBe(true);
    }
    expect(zones.filter(z => z.point.x === 0).map(z => z.zone)).toEqual(['Lower dome', 'Island lower', 'Island', 'Island upper', 'Upper dome']);
  });

  it('runs the channels along the edge, the flanks between the dome and the island, the island at the waist', () => {
    const { zones, points: pts, loop } = zoned();
    const by = (zone: string) => zones.find(z => z.zone === zone)!.point;
    const idx = buildPolylineIndex(loop);
    for (const bout of ['Lower', 'Upper']) {
      const channel = by(`${bout} channel treble`), dome = by(`${bout} dome`), flank = by(`${bout} flank treble`);
      expect(channel.y).toBe(dome.y);
      expect(distPointToPolylineIndexed(new Pt(channel.x, channel.y), idx)).toBeLessThan(dist(channel, dome));
      // the flank sits between the dome and the island along the body, and out from the joint
      const island = by('Island');
      expect((flank.y - dome.y) * (island.y - flank.y)).toBeGreaterThan(0);
      expect(flank.x).toBeGreaterThan(0);
      expect(flank.x).toBeLessThan(channel.x);
      // the edge pair sits past the dome toward the bout's end, off the joint
      const edge = by(`${bout} edge treble`);
      expect((edge.y - dome.y) * (dome.y - island.y)).toBeGreaterThan(0);
      expect(edge.x).toBeGreaterThan(0);
    }
    expect(by('Island').y).toBeLessThan(by('Upper flank bass').y);
    expect(by('Island').y).toBeGreaterThan(by('Lower flank bass').y);
    // the island's middle is midway between the corner rows, its ends on them
    const p = seeded();
    expect(by('Island').y).toBeCloseTo((Math.round(p.corners!.LCr.y) + Math.round(p.corners!.UCr.y)) / 2, 0);
    expect(by('Island upper').y).toBe(Math.round(p.corners!.UCr.y));
    expect(by('Island lower').y).toBe(Math.round(p.corners!.LCr.y));
  });

  it('reads from the lower bout up', () => {
    const { points: pts } = zoned();
    for (let i = 1; i < pts.length; i++) expect(pts[i].y >= pts[i - 1].y).toBe(true);
  });

  it('is empty until the boundary solves', () => {
    const p = seeded();
    const settings = grad(p);
    settings.edgeInset = NaN;
    expect(zonePoints(p, 'back')).toEqual([]);
  });

  it('thins from the middle out with no pocket shut inside a thicker band', () => {
    const p = seeded();
    FlutingPanel.seed(p);
    FHolePlacementPanel.seed(p);
    FHoleContoursPanel.seed(p);
    LongArchingPanel.seed(p);
    const s = grad(p);
    const holes = solveGraduation(p)!.holes;
    for (const plate of ['top', 'back'] as const) {
      s[plate].points = zonePoints(p, plate);
      for (const { polygons } of solvedThicknessBands(p, plate)) {
        // a ring cut out of a band is an f-hole or it is a pocket
        for (const ring of polygons.flatMap(poly => poly.slice(1))) {
          const c = new Pt(ring.reduce((a, q) => a + q.x, 0) / ring.length, ring.reduce((a, q) => a + q.y, 0) / ring.length);
          expect(plate === 'top' && holes.some(hole => pointInPolygon(c, hole))).toBe(true);
        }
      }
    }
  });

  it('leaves no hole in the lowest band past a thin point read close beside a thicker one', () => {
    const p = seeded();
    FlutingPanel.seed(p);
    FHolePlacementPanel.seed(p);
    FHoleContoursPanel.seed(p);
    LongArchingPanel.seed(p);
    const s = grad(p);
    s.back.points = zonePoints(p, 'back');
    const thin = s.back.points[calcZones(p, 'back').findIndex(z => z.zone === 'Lower edge bass')];
    thin.thickness = 1.4;
    // a steep step over a few mm, which the spline carries on down past the thin point
    s.back.points.push({ x: thin.x + 6, y: thin.y + 12, thickness: 1.7 });
    const [lowest] = solvedThicknessBands(p, 'back');
    expect(lowest.polygons.flatMap(poly => poly.slice(1))).toEqual([]);
  });
});
