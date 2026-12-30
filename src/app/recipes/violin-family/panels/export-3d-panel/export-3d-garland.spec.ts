// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildGarlandDeck, isFemGarlandBuilt, solvedFemGarland } from './export-3d-panel';
import { definePurflingPath } from '../plate-contour-panel/plate-contour-panel';
import { solvedRibArcs } from '../corners-panel/corners-panel';
import { ribHeightAt, solveRibTaper } from '../long-arching-panel/long-arching-panel';
import { flattenPath } from '../../../../helpers/math/pathVibes';
import { distPointToPolyline } from '../../../../helpers/math/vibeMath';
import { Pt } from '../../../../models/types';
import { seeded, ownWood } from './export-3d-spec-seeds';

describe('the garland of a cornerless body', () => {
  it('meshes with the neck and end blocks alone, one run of lining down each side', () => {
    const p = seeded();
    p.corners!.cornerless = true;
    const g = solvedFemGarland(p, 8)!;
    expect(g.failures).toEqual([]);
    const ends = g.lined.filter((lined, e) => lined !== g.lined[(e + 1) % g.lined.length]);
    expect(ends.length).toBe(4);
    // no corner's tip, so every rib node has its own way outward
    for (const n of g.ribLine) expect(Math.hypot(g.normals[g.feet[n]].x, g.normals[g.feet[n]].y)).toBeCloseTo(1, 6);
  });
});

describe('the rib garland as elements', () => {
  const p = seeded();
  const step = 8;
  const g = solvedFemGarland(p, step)!;
  const ribLine = flattenPath(definePurflingPath(p, solvedRibArcs(p)!, 0)!, 0.25, true)[0];
  const taper = solveRibTaper(p)!;
  const ribs = g.runs.flatMap(run => run.ribs);
  const linings = g.runs.flatMap(run => run.linings);
  const signedVolume = (a: number, b: number, c: number, d: number): number => {
    const [o, u, v, w] = [a, b, c, d].map(n => g.nodes[n]);
    return ((u.x - o.x) * ((v.y - o.y) * (w.z - o.z) - (v.z - o.z) * (w.y - o.y))
      - (u.y - o.y) * ((v.x - o.x) * (w.z - o.z) - (v.z - o.z) * (w.x - o.x))
      + (u.z - o.z) * ((v.x - o.x) * (w.y - o.y) - (v.y - o.y) * (w.x - o.x)));
  };

  it('builds without a failure and never writes to the params', () => {
    const snapshot = JSON.stringify(p);
    expect(solvedFemGarland(p, step)!.failures).toEqual([]);
    expect(JSON.stringify(p)).toBe(snapshot);
  });

  it('steps the rib line off on the ribs\' inner face, round once, lined everywhere but over a block', () => {
    expect(g.ribLine.length % 2).toBe(0);
    expect(new Set(g.ribLine).size).toBe(g.ribLine.length);
    expect(g.lined.length).toBe(g.ribLine.length / 2);
    for (const n of g.ribLine) expect(distPointToPolyline(g.plan[n], ribLine)).toBeLessThan(0.15 * step);
    const onBlock = new Set(g.triangles.flat());
    g.lined.forEach((lined, e) => {
      const ends = [g.ribLine[2 * e], g.ribLine[(2 * e + 2) % g.ribLine.length]];
      if (!lined) expect(ends.every(n => onBlock.has(n))).toBe(true);
    });
    expect(g.lined.filter(lined => !lined).length).toBeGreaterThanOrEqual(6);
    expect(g.lined.filter(lined => lined).length).toBeGreaterThan(g.lined.length / 2);
  });

  it('stands the ribs as one closed band from the back\'s gluing plane to the top\'s, looking outward', () => {
    const edges = new Set<string>();
    const corners = new Set<number>();
    for (const quad of ribs) {
      const [a, b, c, d] = quad;
      for (const [u, v] of [[a, b], [b, c], [c, d], [d, a]]) edges.add(`${Math.min(u, v)} ${Math.max(u, v)}`);
      for (const n of [a, b, c, d]) corners.add(n);
      expect(g.nodes[d].z).toBeGreaterThan(g.nodes[a].z);
      expect(g.nodes[d].x).toBe(g.nodes[a].x);
      expect(g.nodes[d].y).toBe(g.nodes[a].y);
      const run = { x: g.nodes[b].x - g.nodes[a].x, y: g.nodes[b].y - g.nodes[a].y };
      for (const n of quad) {
        const normal = g.normals[n];
        if (normal.x || normal.y) expect(run.y * normal.x - run.x * normal.y).toBeGreaterThan(0);
      }
    }
    expect(corners.size - edges.size + ribs.length).toBe(0);
    for (const n of corners) {
      expect(g.nodes[n].z).toBeGreaterThanOrEqual(0);
      expect(g.nodes[n].z).toBeLessThanOrEqual(ribHeightAt(p, g.nodes[n].y, taper) + 1e-9);
    }
    const tops = [...corners].filter(n => Math.abs(g.nodes[n].z - ribHeightAt(p, g.nodes[n].y, taper)) < 1e-9);
    const feet = [...corners].filter(n => g.nodes[n].z === 0);
    expect(tops.length).toBe(g.ribLine.length / 2);
    expect(feet.length).toBe(g.ribLine.length / 2);
  });

  it('glues every lining and block to the ribs by the ribs\' own nodes, each element the right way out', () => {
    const ribNodes = new Set(ribs.flat());
    for (const brick of linings) {
      expect(brick.length).toBe(20);
      expect(new Set(brick).size).toBe(20);
      const glued = [...brick.slice(4, 8), ...brick.slice(12, 16)];
      expect(glued.every(n => ribNodes.has(n))).toBe(true);
      expect(brick.slice(0, 4).some(n => ribNodes.has(n))).toBe(false);
      expect(signedVolume(brick[0], brick[1], brick[3], brick[4])).toBeGreaterThan(0);
      for (let k = 0; k < 4; k++) {
        const inner = g.nodes[brick[k]], outer = g.nodes[brick[k + 4]];
        expect(Math.hypot(inner.x - outer.x, inner.y - outer.y)).toBeGreaterThan(p.graduation!.lining - 1e-6);
        expect(distPointToPolyline(new Pt(inner.x, inner.y), ribLine)).toBeCloseTo(p.graduation!.lining, 1);
        // a block's node reads the taper where it stands, a lining's breadth off the rib's
        expect(inner.z).toBeCloseTo(outer.z, 1);
      }
    }
    for (const wedge of g.wedges) {
      expect(new Set(wedge).size).toBe(15);
      expect(signedVolume(wedge[0], wedge[1], wedge[2], wedge[3])).toBeGreaterThan(0);
    }
    expect(g.wedges.flat().filter(n => ribNodes.has(n)).length).toBeGreaterThan(0);
    const used = new Set([...ribs.flat(), ...linings.flat(), ...g.wedges.flat()]);
    expect(used.size).toBe(g.nodes.length);
  });

  it('butts both ends of every lining against a block, the end face on the block\'s own nodes', () => {
    const blockNodes = new Set(g.wedges.flat());
    const ends = 2 * g.lined.filter((lined, e) => lined && !g.lined[(e + g.lined.length - 1) % g.lined.length]).length;
    const perStretch = linings.length / g.lined.filter(lined => lined).length;
    expect(ends).toBe(12);
    for (const size of [step, 5]) {
      const each = size === step ? g : solvedFemGarland(p, size)!;
      const bricks = each.runs.flatMap(run => run.linings);
      const blocks = new Set(each.wedges.flat());
      const rows = bricks.length / each.lined.filter(lined => lined).length;
      // an end face is the brick's nodes at one end of its run: two inner, two outer, a midside on each and two halfway
      const butted = bricks.filter(brick => [[0, 3, 4, 7, 11, 15, 16, 19], [1, 2, 5, 6, 9, 13, 17, 18]].some(face => face.every(k => blocks.has(brick[k]))));
      expect(butted.length).toBe(ends * rows);
    }
    expect(perStretch).toBeGreaterThanOrEqual(2);
    expect(linings.some(brick => brick.slice(0, 4).some(n => blockNodes.has(n)))).toBe(true);
  });

  it('weighs what the ribs, linings and blocks measure', () => {
    const perimeter = ribLine.slice(1).reduce((sum, q, i) => sum + Math.hypot(q.x - ribLine[i].x, q.y - ribLine[i].y), 0);
    const height = (taper.zLower + taper.zUpper) / 2;
    expect(g.ribVolume / (perimeter * height * p.body.rib)).toBeGreaterThan(0.97);
    expect(g.ribVolume / (perimeter * height * p.body.rib)).toBeLessThan(1.03);
    const linedShare = g.liningVolume / (2 * perimeter * p.graduation!.liningHeight * p.graduation!.lining);
    expect(linedShare).toBeGreaterThan(0.5);
    expect(linedShare).toBeLessThan(1);
    const q = seeded();
    q.graduation!.liningHeight += 2;
    expect(solvedFemGarland(q, step)!.liningVolume).toBeGreaterThan(g.liningVolume);
    expect(solvedFemGarland(q, step)!.blockVolume).toBeCloseTo(g.blockVolume, 6);
  });

  it('keeps a built garland through a wood edit, and no longer once the ribs, linings or blocks move', () => {
    const q = seeded();
    expect(isFemGarlandBuilt(q, step)).toBe(false);
    solvedFemGarland(q, step);
    ownWood(q, 'ribs').density += 10;
    expect(isFemGarlandBuilt(q, step)).toBe(true);
    expect(isFemGarlandBuilt(q, step + 1)).toBe(false);
    q.graduation!.liningHeight += 1;
    expect(isFemGarlandBuilt(q, step)).toBe(false);
    solvedFemGarland(q, step);
    q.arching!.ribHeightUpper -= 1;
    expect(isFemGarlandBuilt(q, step)).toBe(false);
    solvedFemGarland(q, step);
    q.graduation!.lining += 0.5;
    expect(isFemGarlandBuilt(q, step)).toBe(false);
  });

  it('reports linings with no height or too tall, a cleared wood field and a mesh too fine', () => {
    const q = seeded();
    (q.graduation as any).liningHeight = undefined;
    expect(solvedFemGarland(q, step)!.failures.map(f => f.field)).toEqual(['graduation.liningHeight']);
    q.graduation!.liningHeight = q.arching!.ribHeightUpper;
    expect(solvedFemGarland(q, step)!.failures.map(f => f.field)).toEqual(['graduation.liningHeight']);
    const r = seeded();
    ownWood(r, 'blocks').stiffness[0] = null;
    expect(solvedFemGarland(r, step)!.failures.map(f => f.field)).toEqual(['wood.blocks']);
    expect(solvedFemGarland(p, 0.1)!.failures.map(f => f.field)).toEqual(['mesh.step']);
  });

  it('writes a deck with a section for every element set, the solids among them', () => {
    const lines = buildGarlandDeck(p, g, 12, 'spec').split('\n');
    const sets = lines.filter(l => l.startsWith('*ELEMENT')).map(l => l.split('ELSET=')[1]);
    const sections = lines.filter(l => l.startsWith('*SHELL SECTION') || l.startsWith('*SOLID SECTION')).map(l => l.split('ELSET=')[1].split(',')[0]);
    expect(new Set(sets).size).toBe(sets.length);
    expect([...sections].sort()).toEqual([...sets].sort());
    expect(sets).toContain('BLOCKS');
    for (const line of lines.filter(l => l.startsWith('*SHELL SECTION') || l.startsWith('*SOLID SECTION'))) {
      const material = line.split('MATERIAL=')[1].split(',')[0], orientation = line.split('ORIENTATION=')[1].split(',')[0];
      expect(lines).toContain(`*MATERIAL, NAME=${material}`);
      expect(lines.some(l => l.startsWith(`*ORIENTATION, NAME=${orientation},`))).toBe(true);
    }
  });
});
