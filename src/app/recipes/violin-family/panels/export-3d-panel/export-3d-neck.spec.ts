// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildNeckDeck, isFemNeckBuilt, solvedFemNeck } from './export-3d-panel';
import { calcNeckTaper, neckHalfWidthAt, solveNeck } from '../neck-panel/neck-panel';
import { TURN } from '../../../../helpers/math/simpleGeometry';
import { fingerboardRadiusAt, solveStringSetup } from '../string-setup-panel/string-setup-panel';
import { ViolinFamilyParams } from '../../violin-family-types';
import { seeded, ownWood } from './export-3d-spec-seeds';

describe('the neck, head and fingerboard as elements', () => {
  const p = seeded();
  const step = 8;
  const s = solvedFemNeck(p, step)!;
  const n = solveNeck(p)!;
  const angle = p.neck!.angle * TURN.degree;
  // how far a node stands off the fingerboard plane, toward the strings
  const offPlane = (i: number): number => (s.nodes[i].z - n.neckTop!.x) * Math.cos(angle) + (s.nodes[i].y - n.neckTop!.y) * Math.sin(angle);
  const signedVolume = (a: number, b: number, c: number, d: number): number => {
    const [o, u, v, w] = [a, b, c, d].map(i => s.nodes[i]);
    return ((u.x - o.x) * ((v.y - o.y) * (w.z - o.z) - (v.z - o.z) * (w.y - o.y))
      - (u.y - o.y) * ((v.x - o.x) * (w.z - o.z) - (v.z - o.z) * (w.x - o.x))
      + (u.z - o.z) * ((v.x - o.x) * (w.y - o.y) - (v.y - o.y) * (w.x - o.x)));
  };

  it('builds without a failure and never writes to the params', () => {
    const snapshot = JSON.stringify(p);
    expect(solvedFemNeck(p, step)!.failures).toEqual([]);
    expect(JSON.stringify(p)).toBe(snapshot);
  });

  it('stands every element the right way out, on nodes all its own, with no node left over', () => {
    for (const wedge of s.wedges) {
      expect(new Set(wedge).size).toBe(15);
      expect(signedVolume(wedge[0], wedge[1], wedge[2], wedge[3])).toBeGreaterThan(0);
    }
    for (const brick of s.bricks) {
      expect(new Set(brick).size).toBe(20);
      expect(signedVolume(brick[0], brick[1], brick[3], brick[4])).toBeGreaterThan(0);
    }
    expect(new Set([...s.wedges.flat(), ...s.bricks.flat()]).size).toBe(s.nodes.length);
  });

  it('is the same wood either side of the centre line', () => {
    const key = (x: number, y: number, z: number): string => `${x.toFixed(6)} ${y.toFixed(6)} ${z.toFixed(6)}`;
    const at = new Set(s.nodes.map(q => key(q.x, q.y, q.z)));
    for (const q of s.nodes) expect(at.has(key(-q.x || 0, q.y, q.z))).toBe(true);
  });

  it('leaves the pegbox hollow between its cheeks, and nowhere else', () => {
    expect(s.wedges.length).toBeLessThan(3 * s.triangles.length);
    expect(s.wedges.length).toBeGreaterThan(2 * s.triangles.length);
    const q = seeded();
    q.scroll!.wall += 1;
    expect(solvedFemNeck(q, step)!.wedges.length).toBeGreaterThanOrEqual(s.wedges.length);
  });

  it('glues the fingerboard to the neck\'s front by the neck\'s own nodes, and runs it on free over the body', () => {
    const neckNodes = new Set(s.wedges.flat());
    let glued = 0, free = 0;
    for (const brick of s.bricks) {
      const underside = [...brick.slice(0, 4), ...brick.slice(8, 12)];
      for (const i of underside) expect(offPlane(i)).toBeCloseTo(0, 9);
      for (const i of brick.slice(4, 8)) expect(offPlane(i)).toBeGreaterThanOrEqual(p.stringSetup!.fingerboardThickness - 1e-9);
      expect(brick.slice(4, 8).some(i => neckNodes.has(i))).toBe(false);
      if (underside.every(i => neckNodes.has(i))) glued++;
      else if (!underside.some(i => neckNodes.has(i))) free++;
    }
    expect(glued).toBeGreaterThan(0);
    expect(free).toBeGreaterThan(0);
    // the one row of bricks at the root has an edge on the neck and the rest over the body
    expect(s.bricks.length - glued - free).toBeLessThanOrEqual(3);
    for (const i of neckNodes) expect(offPlane(i)).toBeLessThan(p.neck!.nutHeight + 1e-6);
  });

  it('weighs a board between its edge thickness and its crown, and a neck lighter than its block', () => {
    const ss = p.stringSetup!;
    const plan = ss.fingerboardLength * (p.neck!.topWidth + 2 * Math.max(...s.nodes.map(q => q.x))) / 2;
    expect(s.boardVolume).toBeGreaterThan(plan * ss.fingerboardThickness);
    expect(s.boardVolume).toBeLessThan(plan * (ss.fingerboardThickness + 3));
    // the section under the crown's arc, carried up the board from station to station
    const setup = solveStringSetup(p)!;
    const sectionAt = (y: number) => {
      const half = neckHalfWidthAt(p, setup.neck, y), r = fingerboardRadiusAt(p, setup, y);
      return 2 * half * ss.fingerboardThickness + r * r * Math.asin(half / r) - half * Math.sqrt(r * r - half * half);
    };
    const crowned = s.bricks.filter((_, i) => i % 3 === 0).reduce((sum, brick) => {
      const a = s.nodes[brick[0]], b = s.nodes[brick[3]];
      return sum + Math.hypot(b.y - a.y, b.z - a.z) * (sectionAt(a.y) + sectionAt(b.y)) / 2;
    }, 0);
    expect(Math.abs(s.boardVolume / crowned - 1)).toBeLessThan(0.01);
    expect(s.neckVolume).toBeGreaterThan(0);
    const q = seeded();
    q.neck!.upperThickness += 2;
    q.neck!.lowerThickness += 2;
    expect(solvedFemNeck(q, step)!.neckVolume).toBeGreaterThan(s.neckVolume);
  });

  it('rounds the neck alike all along its straight back, the wood only narrowing as it goes deeper', () => {
    const nt = n.neckTop!, taper = calcNeckTaper(p, n);
    const normal = { x: Math.cos(angle), y: Math.sin(angle) }, up = { x: -Math.sin(angle), y: Math.cos(angle) };
    const heelStart = { x: n.heel!.x + n.heel!.r * Math.cos(n.heel!.start), y: n.heel!.y + n.heel!.r * Math.sin(n.heel!.start) };
    const heelAt = (heelStart.x - nt.x) * up.x + (heelStart.y - nt.y) * up.y;
    // the middle half of the straight, clear of the cove and the nape
    const halves = new Map<string, { t: number; share: number }>();
    for (const q of [...new Set(s.wedges.flat())].map(i => s.nodes[i])) {
      const y = (q.z - nt.x) * up.x + (q.y - nt.y) * up.y;
      if (y < 0.75 * heelAt || y > 0.25 * heelAt) continue;
      const t = -((q.z - nt.x) * normal.x + (q.y - nt.y) * normal.y) / (p.neck!.upperThickness - taper * y);
      const share = Math.abs(q.x) / neckHalfWidthAt(p, n, nt.y + up.y * y);
      const key = `${q.y.toFixed(6)} ${q.z.toFixed(6)}`;
      if (!halves.has(key) || halves.get(key)!.share < share) halves.set(key, { t, share });
    }
    const byDepth = [...halves.values()].sort((a, b) => a.t - b.t);
    expect(byDepth.length).toBeGreaterThan(20);
    for (let i = 1; i < byDepth.length; i++) expect(byDepth[i].share).toBeLessThanOrEqual(byDepth[i - 1].share + 1e-3);
  });

  it('stands each turn of the volute out to its own width, the eye\'s across the eye and the crown\'s over the top', () => {
    const up = { x: -Math.sin(angle), y: Math.cos(angle) };
    const height = (q: { y: number; z: number }): number => (q.z - n.neckTop!.x) * up.x + (q.y - n.neckTop!.y) * up.y;
    const widest = (params: ViolinFamilyParams): number => 2 * Math.max(...solvedFemNeck(params, step)!.nodes.map(q => q.x));
    const top = (params: ViolinFamilyParams): number => {
      const nodes = solvedFemNeck(params, step)!.nodes;
      const highest = Math.max(...nodes.map(height));
      return 2 * Math.max(...nodes.filter(q => height(q) > highest - 1e-9).map(q => q.x));
    };
    expect(widest(p)).toBeCloseTo(p.scroll!.widths.eye, 9);
    const q = seeded();
    q.scroll!.widths.eye += 6;
    expect(widest(q)).toBeCloseTo(widest(p) + 6, 9);
    const r = seeded();
    r.scroll!.widths.crown += 4;
    expect(top(r) - top(p)).toBeGreaterThan(3);
    expect(top(r) - top(p)).toBeLessThanOrEqual(4 + 1e-9);
  });

  it('keeps a built neck through a wood edit, and no longer once the neck, scroll or board moves', () => {
    const q = seeded();
    expect(isFemNeckBuilt(q, step)).toBe(false);
    solvedFemNeck(q, step);
    ownWood(q, 'neck').density += 10;
    expect(isFemNeckBuilt(q, step)).toBe(true);
    expect(isFemNeckBuilt(q, step + 1)).toBe(false);
    q.neck!.length += 1;
    expect(isFemNeckBuilt(q, step)).toBe(false);
    solvedFemNeck(q, step);
    q.scroll!.widths.turn1Bottom += 1;
    expect(isFemNeckBuilt(q, step)).toBe(false);
    solvedFemNeck(q, step);
    q.stringSetup!.fingerboardThickness += 0.5;
    expect(isFemNeckBuilt(q, step)).toBe(false);
  });

  it('reports a neck with no scroll drafted, a cleared wood field and a mesh too fine', () => {
    const q = seeded();
    delete q.scroll;
    expect(solvedFemNeck(q, step)!.failures.map(f => f.field)).toEqual(['neck']);
    const r = seeded();
    (ownWood(r, 'fingerboard') as any).density = null;
    expect(solvedFemNeck(r, step)!.failures.map(f => f.field)).toEqual(['wood.fingerboard']);
    expect(solvedFemNeck(p, 0.1)!.failures.map(f => f.field)).toEqual(['mesh.step']);
  });

  it('writes a deck of solids alone, a section for each set', () => {
    const lines = buildNeckDeck(p, s, 12, 'spec').split('\n');
    expect(lines.filter(l => l.startsWith('*ELEMENT')).map(l => l.split('ELSET=')[1])).toEqual(['NECK', 'FINGERBOARD']);
    expect(lines.filter(l => l.startsWith('*SOLID SECTION')).length).toBe(2);
    expect(lines.some(l => l.startsWith('*SHELL SECTION') || l.startsWith('*NORMAL'))).toBe(false);
    expect(lines).toContain('*MATERIAL, NAME=BOARD_WOOD');
  });
});
