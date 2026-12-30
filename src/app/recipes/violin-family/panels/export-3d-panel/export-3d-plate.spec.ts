// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildFemDeck, calcWoodMaterial, isFemBuilt, solvedFem } from './export-3d-panel';
import { solveGraduation } from '../graduation-panel/graduation-panel';
import { rowAt, solveCrossArching, surfaceZAt } from '../cross-arching-panel/cross-arching-panel';
import { calcWood } from '../material-properties-panel/material-properties-panel';
import { seeded, ownWood } from './export-3d-spec-seeds';

const euler = (corners: number, triangles: number[][]): number => {
  const edges = new Set<string>();
  for (const [a, b, c] of triangles) {
    for (const [u, v] of [[a, b], [b, c], [c, a]]) edges.add(`${Math.min(u, v)} ${Math.max(u, v)}`);
  }
  return corners - edges.size + triangles.length;
};

describe('the plate as shell elements', () => {
  const p = seeded();
  const step = 8;
  const top = solvedFem(p, { plate: 'top', step, bar: true })!;
  const back = solvedFem(p, { plate: 'back', step, bar: true })!;

  it('reads every part\'s default wood in a file with none, and never writes to the params', () => {
    const q = seeded();
    delete q.wood;
    expect(solvedFem(q, { plate: 'top', step, bar: true })!.failures).toEqual([]);
    expect(q.wood).toBeUndefined();

    const snapshot = JSON.stringify(p);
    solvedFem(p, { plate: 'top', step, bar: true });
    expect(JSON.stringify(p)).toBe(snapshot);
  });

  it('meshes each plate as one sheet, the top with its two holes', () => {
    expect(top.failures).toEqual([]);
    expect(back.failures).toEqual([]);
    expect(solveGraduation(p)!.holes.length).toBe(2);
    expect(euler(top.corners, top.triangles)).toBe(-1);
    expect(euler(back.corners, back.triangles)).toBe(1);
    expect(back.web).toEqual([]);
  });

  it('stands every corner node half its thickness in from the outside, square to it, and every midside node halfway between its edge\'s ends in plan', () => {
    const surface = solveCrossArching(p)!.back!;
    for (let n = 0; n < back.corners; n += 7) {
      const at = back.plan[n], mid = back.nodes[n], normal = back.normals[n];
      const z = surfaceZAt(surface, at.x, at.y, rowAt(surface, at.y)) ?? 0;
      const off = { x: at.x - mid.x, y: at.y - mid.y, z: z - mid.z };
      expect(Math.hypot(off.x, off.y, off.z)).toBeCloseTo(back.thickness[n] / 2, 9);
      expect(off.x * normal.x + off.y * normal.y + off.z * normal.z).toBeCloseTo(back.thickness[n] / 2, 9);
    }
    for (const tri of back.triangles) {
      for (let k = 0; k < 3; k++) {
        const [a, b, mid] = [tri[k], tri[(k + 1) % 3], tri[3 + k]].map(n => back.nodes[n]);
        expect(mid.x).toBeCloseTo((a.x + b.x) / 2, 9);
        expect(mid.y).toBeCloseTo((a.y + b.y) / 2, 9);
      }
    }
  });

  it('hangs the bar from the plate\'s own nodes, plumb, down to its underside', () => {
    const plateNodes = Math.max(...top.triangles.flat()) + 1;
    expect(top.web.length).toBeGreaterThan(0);
    for (const [lowA, lowB, upB, upA, lowMid, , upMid] of top.web) {
      for (const [up, low] of [[upA, lowA], [upB, lowB], [upMid, lowMid]]) {
        expect(up).toBeLessThan(plateNodes);
        expect(low).toBeGreaterThanOrEqual(plateNodes);
        expect(top.nodes[low].x).toBe(top.nodes[up].x);
        expect(top.nodes[low].y).toBe(top.nodes[up].y);
        expect(top.nodes[low].z).toBeLessThan(top.nodes[up].z);
      }
    }
    expect(top.barVolume).toBeGreaterThan(0);
    expect(top.barVolume).toBeLessThan(top.webVolume);
    expect(solvedFem(p, { plate: 'top', step, bar: false })!.web).toEqual([]);
  });

  it('keeps a built mesh through a wood edit, and no longer once the plate or the mesh fields move', () => {
    const q = seeded();
    const options = { plate: 'back' as const, step, bar: false };
    expect(isFemBuilt(q, options)).toBe(false);
    solvedFem(q, options);
    ownWood(q, 'back').density += 10;
    expect(isFemBuilt(q, options)).toBe(true);
    expect(isFemBuilt(q, { ...options, step: step + 1 })).toBe(false);
    q.graduation!.back.points[0].thickness += 0.5;
    expect(isFemBuilt(q, options)).toBe(false);
  });

  it('weighs more the thicker it is graduated', () => {
    const q = seeded();
    for (const pt of q.graduation!.back.points) pt.thickness = 4;
    expect(solvedFem(q, { plate: 'back', step, bar: false })!.plateVolume).toBeGreaterThan(back.plateVolume);
  });

  it('reports a plate with no readings, a cleared wood field and a mesh too fine', () => {
    const q = seeded();
    q.graduation!.back.points = [];
    expect(solvedFem(q, { plate: 'back', step, bar: false })!.failures.map(f => f.field)).toEqual(['graduation.back']);
    const r = seeded();
    (ownWood(r, 'back') as any).density = null;
    expect(solvedFem(r, { plate: 'back', step, bar: false })!.failures.map(f => f.field)).toEqual(['wood.back']);
    expect(solvedFem(p, { plate: 'back', step: 0.1, bar: false })!.failures.map(f => f.field)).toEqual(['mesh.step']);
  });

  it('writes a deck whose elements name only nodes it holds', () => {
    const lines = buildFemDeck(p, top, 12, 'spec').split('\n');
    const nodeFrom = lines.findIndex(l => l.startsWith('*NODE,'));
    const nodeTo = lines.findIndex((l, i) => i > nodeFrom && l.startsWith('*'));
    expect(nodeTo - nodeFrom - 1).toBe(top.nodes.length);
    let named = 0, inElements = false;
    for (const line of lines) {
      if (line.startsWith('*')) { inElements = line.startsWith('*ELEMENT'); continue; }
      if (!inElements) continue;
      for (const id of line.split(',').slice(1).map(Number)) {
        expect(id).toBeGreaterThanOrEqual(1);
        expect(id).toBeLessThanOrEqual(top.nodes.length);
        named++;
      }
    }
    expect(named).toBe(6 * top.triangles.length + 8 * top.web.length);
    expect(lines.filter(l => l.startsWith('*SHELL SECTION')).length).toBe(2);
  });

  it('turns the stiffer cross axis into the plane with the rings standing, out of it with them lying, the Poisson ratios kept symmetric', () => {
    const quarter = calcWoodMaterial('W', calcWood(p, 'back'), 'R');
    const slab = calcWoodMaterial('W', calcWood(p, 'back'), 'T');
    expect(quarter.E2).toBeGreaterThan(quarter.E3);
    expect(slab.E3).toBe(quarter.E2);
    expect(slab.E2).toBe(quarter.E3);
    expect(slab.G12).toBe(quarter.G13);
    expect(slab.nu23 / slab.E2).toBeCloseTo(quarter.nu23 / quarter.E2, 12);
  });
});
