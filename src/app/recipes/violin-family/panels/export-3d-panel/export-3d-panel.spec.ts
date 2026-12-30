// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { Export3dPanel, fingerboardStl, plateStl } from './export-3d-panel';
import { neckHalfWidthAt } from '../neck-panel/neck-panel';
import { solveCrossArching } from '../cross-arching-panel/cross-arching-panel';
import { PlateContourPanel } from '../plate-contour-panel/plate-contour-panel';
import { CornersPanel } from '../corners-panel/corners-panel';
import { MainBoutsPanel } from '../main-bouts-panel/main-bouts-panel';
import { FHolePlacementPanel } from '../fhole-placement-panel/fhole-placement-panel';
import { FHoleContoursPanel } from '../fhole-contours-panel/fhole-contours-panel';
import { FlutingPanel } from '../fluting-panel/fluting-panel';
import { LongArchingPanel } from '../long-arching-panel/long-arching-panel';
import { NeckPanel } from '../neck-panel/neck-panel';
import { VolutePanel } from '../volute-panel/volute-panel';
import { solveStringSetup, StringSetupPanel } from '../string-setup-panel/string-setup-panel';
import { DEFAULT_VIOLIN_FAMILY_VIEW_FLAGS, ViolinFamilyParams } from '../../violin-family-types';
import { blank, seeded } from './export-3d-spec-seeds';

// the stages each solid is cut from, and no further
const arched = (): ViolinFamilyParams => {
  const p = blank();
  MainBoutsPanel.seed(p);
  CornersPanel.seed(p);
  PlateContourPanel.seed(p);
  FlutingPanel.seed(p);
  FHolePlacementPanel.seed(p);
  FHoleContoursPanel.seed(p);
  LongArchingPanel.seed(p);
  return p;
};
const scrolled = (): ViolinFamilyParams => {
  const p = arched();
  NeckPanel.seed(p);
  VolutePanel.seed(p);
  return p;
};
const strung = (): ViolinFamilyParams => {
  const p = scrolled();
  StringSetupPanel.seed(p);
  return p;
};

const opened = (p: ViolinFamilyParams): Export3dPanel => {
  const panel = new Export3dPanel();
  panel.params = p;
  panel.flags = { ...DEFAULT_VIOLIN_FAMILY_VIEW_FLAGS };
  panel.drawCanvas();
  return panel;
};

describe('the panel', () => {
  it('offers the plates\' solids once they are arched, and no mesh off localhost however far the instrument is drafted', () => {
    const panel = opened(arched());
    expect([...panel.solidsReady].sort()).toEqual(['back', 'top']);
    expect(opened(seeded()).meshesReady.size).toBe(0);
  });
});

// the triangles of a binary STL as flat vertex arrays, with the normal each was written with
function stlTriangles(buf: ArrayBuffer): { n: number[]; v: number[][] }[] {
  const dv = new DataView(buf);
  const count = dv.getUint32(80, true);
  const tris = [];
  for (let t = 0; t < count; t++) {
    const off = 84 + t * 50;
    const f = (k: number) => dv.getFloat32(off + k * 4, true);
    tris.push({ n: [f(0), f(1), f(2)], v: [[f(3), f(4), f(5)], [f(6), f(7), f(8)], [f(9), f(10), f(11)]] });
  }
  return tris;
}

describe('the plate solids', () => {
  it('carry the back\'s button as a flat top at the edge thickness, not a hollow ring', () => {
    const p = arched();
    const surface = solveCrossArching(p).back!;
    const button = p.plateContour!.button;
    const tris = stlTriangles(plateStl(p, surface, 'back', 2));
    // a top face lying wholly past the body's end is the button's
    const buttonTops = tris.filter(t => t.n[2] > 0.5 && t.v.every(v => v[1] > p.body.height + 1));
    expect(buttonTops.length).toBeGreaterThan(0);
    for (const t of buttonTops) for (const v of t.v) expect(v[2]).toBeCloseTo(p.arching!.back.thickness, 6);
    const reach = Math.max(...buttonTops.flatMap(t => t.v.map(v => v[1])));
    expect(reach).toBeGreaterThan(p.body.height + button.height - 4);
  });

  it('close at the outline: the top covers the plate to its edge, not a grid staircase short of it', () => {
    const p = arched();
    const surface = solveCrossArching(p).back!;
    const gridMm = 2;
    const tris = stlTriangles(plateStl(p, surface, 'back', gridMm));
    const footprint = (v: number[][]) => Math.abs((v[1][0] - v[0][0]) * (v[2][1] - v[0][1]) - (v[2][0] - v[0][0]) * (v[1][1] - v[0][1])) / 2;
    const topArea = tris.filter(t => t.n[2] > 0).reduce((sum, t) => sum + footprint(t.v), 0);
    const baseArea = tris.filter(t => t.n[2] < 0).reduce((sum, t) => sum + footprint(t.v), 0);
    const o = surface.outline;
    const outlineArea = Math.abs(o.reduce((sum, a, k) => { const b = o[(k + 1) % o.length]; return sum + a.x * b.y - b.x * a.y; }, 0)) / 2;
    // a staircase eroded by up to a cell falls short by about half a cell round the whole edge
    const perimeter = o.reduce((sum, a, k) => { const b = o[(k + 1) % o.length]; return sum + Math.hypot(b.x - a.x, b.y - a.y); }, 0);
    expect(Math.abs(topArea - outlineArea)).toBeLessThan(perimeter * gridMm / 20);
    expect(baseArea).toBeCloseTo(topArea, 6);
  });
});

const StringSetupPanelSolve = (p: ViolinFamilyParams) => solveStringSetup(p)!;

describe('the fingerboard solid', () => {
  const footprint = (v: number[][]) => Math.abs((v[1][0] - v[0][0]) * (v[2][1] - v[0][1]) - (v[2][0] - v[0][0]) * (v[1][1] - v[0][1])) / 2;

  it('waits for the board, and withholds itself while the scoop doesn\'t solve', () => {
    expect(fingerboardStl(scrolled())).toBeNull();
    const p = strung();
    p.stringSetup!.scoopAt = 0;
    expect(fingerboardStl(p)).toBeNull();
    expect(opened(p).solidsReady.has('fingerboard')).toBe(false);
    expect(opened(strung()).solidsReady.has('fingerboard')).toBe(true);
  });

  it('stands on a flat gluing face the board\'s trapezoid, nut on y = 0, its top covering it to the edge', () => {
    const p = strung();
    const ss = p.stringSetup!;
    const gridMm = 1;
    const tris = stlTriangles(fingerboardStl(p, gridMm)!);
    const top = tris.filter(t => t.n[2] > 0), base = tris.filter(t => t.n[2] < 0);
    for (const t of base) for (const v of t.v) expect(v[2]).toBe(0);
    const topArea = top.reduce((sum, t) => sum + footprint(t.v), 0);
    const baseArea = base.reduce((sum, t) => sum + footprint(t.v), 0);
    const s = StringSetupPanelSolve(p);
    const nutHalf = p.neck!.topWidth / 2, endHalf = neckHalfWidthAt(p, s.neck, s.fingerboardEnd!.y);
    const outlineArea = (nutHalf + endHalf) * ss.fingerboardLength;
    const perimeter = 2 * ss.fingerboardLength + 2 * nutHalf + 2 * endHalf;
    expect(Math.abs(topArea - outlineArea)).toBeLessThan(perimeter * gridMm / 20);
    expect(baseArea).toBeCloseTo(topArea, 6);
    const ys = tris.flatMap(t => t.v.map(v => v[1]));
    expect(Math.min(...ys)).toBeCloseTo(0, 6);
    expect(Math.max(...ys)).toBeCloseTo(ss.fingerboardLength, 6);
  });

  it('crowns higher down the middle than at the edges, scoops the bass edge deeper than the treble, and holds the edge thickness at the nut', () => {
    const p = strung();
    const ss = p.stringSetup!;
    const tris = stlTriangles(fingerboardStl(p, 1)!);
    const topVerts = tris.filter(t => t.n[2] > 0).flatMap(t => t.v);
    const t = ss.fingerboardThickness;
    const near = (v: number[], x: number, y: number) => Math.abs(v[0] - x) < 0.51 && Math.abs(v[1] - y) < 0.51;
    const zNear = (x: number, y: number) => {
      const found = topVerts.filter(v => near(v, x, y));
      expect(found.length, `vertex near ${x},${y}`).toBeGreaterThan(0);
      return found.reduce((sum, v) => sum + v[2], 0) / found.length;
    };
    const mid = ss.scoopAt;
    const s = StringSetupPanelSolve(p);
    const halfMid = neckHalfWidthAt(p, s.neck, s.fingerboardEnd!.y) * mid / ss.fingerboardLength + (p.neck!.topWidth / 2) * (1 - mid / ss.fingerboardLength);
    // the solid's frame mirrors the front view's: bass at +x
    const centre = zNear(0, mid), bass = zNear(halfMid - 1, mid), treble = zNear(-halfMid + 1, mid);
    expect(centre).toBeGreaterThan(bass);
    expect(centre).toBeGreaterThan(treble);
    expect(bass).toBeLessThan(treble);
    // every top vertex within the crown's rise above the edge thickness and the scoop below it
    for (const v of topVerts) {
      expect(v[2]).toBeLessThanOrEqual(t + 6);
      expect(v[2]).toBeGreaterThanOrEqual(t - Math.max(ss.scoopBass, ss.scoopTreble) - 1e-6);
    }
    const nutEdge = topVerts.filter(v => Math.abs(v[0] + p.neck!.topWidth / 2) < 1e-6 && v[1] < 0.51);
    expect(nutEdge.length).toBeGreaterThan(0);
    for (const v of nutEdge) expect(v[2]).toBeCloseTo(t, 2);
  });
});

// The two documents. What matters is that a page only says what the instrument has: a stage not
// reached has no page and no row, a figure on a dimension is what its arrows measure, and a height
// is the solved surface's, not a number retyped.
