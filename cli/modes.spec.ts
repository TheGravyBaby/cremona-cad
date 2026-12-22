// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { CliError, loadDesign, parseDesign } from './design';
import { hashParams, MeshPart, readMeshOptions } from './mesh';
import { calcPoints, calcReading, Mode, RIB_LEVELS, RIB_STATIONS, readFrequencies, readNotes, readShapes, surveyNeck, surveyRibs, surveyInstrument, writeModes } from './modes';
import { Pt3D } from '../src/app/models/types';
import { calcSeedStep, solvedFem, solvedFemGarland, solvedFemNeck, solvedFemInstrument } from '../src/app/recipes/violin-family/panels/export-3d-panel/export-3d-panel';
import { ribHeightAt, solveRibTaper } from '../src/app/recipes/violin-family/panels/long-arching-panel/long-arching-panel';
import { calcWood } from '../src/app/recipes/violin-family/panels/material-properties-panel/material-properties-panel';

const temp = () => mkdtempSync(join(tmpdir(), 'cremona-cli-'));
const code = (run: () => unknown) => {
  try {
    run();
  } catch (e) {
    return (e as CliError).code;
  }
  return null;
};
const design = loadDesign('blank');
const p = design.params;
const options = (part: MeshPart, flags: Record<string, string | boolean>) => readMeshOptions(p, part, flags);

describe('what CalculiX writes', () => {
  it('reads the frequency column of a .dat, and nothing from the tables after it', () => {
    const dat = [
      ' MODE NO    EIGENVALUE                       FREQUENCY   ',
      '      1  -0.1341433E-04   0.0000000E+00   0.0000000E+00   0.3662558E-02',
      '      7   0.4901312E+06   0.7000937E+03   0.1114234E+03   0.0000000E+00',
      '     P A R T I C I P A T I O N   F A C T O R S',
      '      1   0.1000000E+01   0.2000000E+01   0.3000000E+01   0.4000000E+01   0.5000000E+01   0.6000000E+01',
    ].join('\n');
    expect(readFrequencies(dat)).toEqual([0, 111.4234]);
  });

  it('reads each node\'s movement from columns that run together, and no other block', () => {
    const frd = [
      ' -4  DISP        4    1',
      ' -5  D3          1    2    3    0',
      ' -1         1-1.00000E+00-2.00000E+00-3.00000E+00',
      ' -1       250 1.00000E+00 2.00000E+00 4.00000E+00',
      ' -3',
      ' -4  STRESS      6    1',
      ' -1         1 9.00000E+00 9.00000E+00 9.00000E+00',
      ' -3',
      ' -4  DISP        4    1',
      ' -1         1 0.00000E+00 0.00000E+00 5.00000E+00',
      ' -3',
    ].join('\n');
    expect(readShapes(frd).map(shape => [...shape])).toEqual([[[1, [-1, -2, -3]], [250, [1, 2, 4]]], [[1, [0, 0, 5]]]]);
  });

  it('gathers a note over its lines, once however often it is given', () => {
    const log = ' fine\n\n *ERROR in e_c3d: nonpositive jacobian\n        determinant in element        1935\n\n *WARNING: a\n *WARNING: a\n *WARNING: b\n\n';
    expect(readNotes(log, 'ERROR')).toEqual(['nonpositive jacobian determinant in element 1935']);
    expect(readNotes(log, 'WARNING')).toEqual(['a', 'b']);
  });
});

describe('the points', () => {
  it('read a field that bends exactly, from any mesh', () => {
    const field = (x: number, y: number) => 2 + 0.03 * x - 0.01 * y + 0.002 * x * y - 0.0005 * y * y;
    const mesh = solvedFem(p, { plate: 'back', step: 10, bar: false })!;
    for (const q of calcPoints(p, 'back').filter((_, i) => i % 40 === 0)) {
      const read = calcReading(mesh, q).reduce((sum, [node, weight]) => sum + weight * field(mesh.plan[node].x, mesh.plan[node].y), 0);
      expect(read).toBeCloseTo(field(q.x, q.y), 6);
    }
  });

  // the nodes' own positions read as a shape is come back as the point, so a reading is taken where it says
  const strays = (nodes: Pt3D[], { points, readings }: ReturnType<typeof surveyRibs>) => points.map((q, i) => Math.hypot(...(['x', 'y', 'z'] as const).map((axis, k) => readings[i].reduce((sum, [n, weight]) => sum + weight * nodes[n][axis], 0) - q[k])));

  it('stand on the ribs from edge to edge, starting at the bottom of the joint, the same on any mesh', () => {
    const coarse = surveyRibs(p, solvedFemGarland(p, 8)!).points, fine = surveyRibs(p, solvedFemGarland(p, 6)!).points;
    const levels = RIB_LEVELS.length;
    expect(coarse).toHaveLength(RIB_STATIONS * levels);
    expect(Math.abs(coarse[0][0])).toBeLessThan(0.5);
    const taper = solveRibTaper(p)!;
    coarse.forEach((q, i) => {
      expect(q[2]).toBeCloseTo(RIB_LEVELS[i % levels] * ribHeightAt(p, q[1], taper), 1);
      expect(Math.hypot(...q.map((v, k) => v - fine[i][k])), `point ${i}`).toBeLessThan(1);
    });
    // a station and its mirror across the joint stand alike
    for (let k = 1; k < RIB_STATIONS; k++) {
      const q = fine[k * levels], mirror = fine[(RIB_STATIONS - k) * levels];
      expect(Math.hypot(q[0] + mirror[0], q[1] - mirror[1]), `station ${k}`).toBeLessThan(1);
    }
  });

  it('stand on the neck, both cheeks and the fingerboard, the same whatever mesh is solved', () => {
    const drawn = solvedFemNeck(p, calcSeedStep(p))!;
    const own = surveyNeck(p, drawn, drawn);
    expect(Math.max(...strays(drawn.nodes, own))).toBeLessThan(0.01);
    const coarse = solvedFemNeck(p, 9)!;
    const other = surveyNeck(p, coarse, drawn);
    const { neck, fingerboard } = own.parts!;
    expect(neck + fingerboard).toBe(own.points.length);
    expect(other.points.slice(0, neck)).toEqual(own.points.slice(0, neck));
    // seen from the side a reading is exact but by the curved edge; the cheek's width follows the mesh
    own.points.forEach((q, i) => expect(Math.hypot(...q.map((v, k) => v - other.points[i][k])), `point ${i}`).toBeLessThan(1));
    const treble = own.points.slice(0, neck).filter(q => q[0] > 0).length;
    expect(treble).toBeGreaterThan(0);
    expect(Math.abs(2 * treble - neck)).toBeLessThan(0.02 * neck);
  });

  it('stand on the whole instrument where they stand on each part alone', () => {
    const whole = solvedFemInstrument(p, 8, true, true)!;
    const own = surveyInstrument(p, whole, solvedFemNeck(p, 8)!);
    // a plate's elements bend along the rib line, so a point in one is read a little off it
    expect(Math.max(...strays(whole.nodes, own))).toBeLessThan(1);
    const parts = Object.values(own.parts!);
    expect(parts.reduce((sum, n) => sum + n, 0)).toBe(own.points.length);
    const [top, back, ribs] = parts;
    expect(own.points.slice(0, top).map(q => q.slice(0, 2))).toEqual(calcPoints(p, 'top').map(q => [q.x, q.y]));
    expect(own.points.slice(top, top + back).map(q => [0 - q[0], q[1]])).toEqual(calcPoints(p, 'back').map(q => [0 + q.x, q.y]));
    surveyRibs(p, solvedFemGarland(p, 8)!).points.forEach((q, i) => expect(Math.hypot(...q.map((v, k) => v - own.points[top + back + i][k])), `rib point ${i}`).toBeLessThan(0.2));
    // the top stands over the ribs and the back under them
    expect(Math.min(...own.points.slice(0, top).map(q => q[2]))).toBeGreaterThan(Math.max(...own.points.slice(top, top + back).map(q => q[2])));
    expect(ribs).toBe(RIB_STATIONS * RIB_LEVELS.length);
  }, 30000);
});

describe('a command that can\'t solve', () => {
  it('says CalculiX is missing, and writes nothing', () => {
    const path = process.env['PATH'];
    const dir = temp();
    process.env['PATH'] = '';
    try {
      expect(code(() => writeModes(design, options('back', {}), { dir, force: false }, {}))).toBe('noCcx');
    } finally {
      process.env['PATH'] = path;
    }
    expect(readdirSync(dir)).toEqual([]);
  });
});

// CalculiX is a separate install, so a machine without it skips what needs a solve
const noCcx = !!spawnSync('ccx', ['-v']).error;
const dot = (a: number[], b: number[]) => a.reduce((sum, v, i) => sum + v * b[i], 0);
describe.skipIf(noCcx)('a solved plate', () => {
  interface Result { points: [number, number][]; rigid: { hz: number; shape: number[] }[]; modes: { hz: number; shape: number[] }[]; design: unknown; paramsHash: string }
  const dir = temp();
  const solve = (name: string, step: string): Result => {
    writeModes(design, options('back', { step, modes: '6' }), { dir, name, force: false }, {});
    return JSON.parse(readFileSync(join(dir, `${name}.modes.json`), 'utf8'));
  };
  let coarse: Result, fine: Result;
  beforeAll(() => {
    coarse = solve('coarse', '12');
    fine = solve('fine', '9');
  }, 60000);

  it('gives the modes asked for, rising, with none of the plate moving whole', () => {
    expect(coarse.modes).toHaveLength(6);
    coarse.modes.forEach((m, i) => expect(m.hz).toBeGreaterThan(i ? coarse.modes[i - 1].hz : 10));
    for (const m of coarse.modes) expect(m.shape).toHaveLength(coarse.points.length);
  });

  it('reads every mesh at the same points, where the same mode has the same shape', () => {
    expect(fine.points).toEqual(coarse.points);
    coarse.modes.forEach((m, i) => {
      const n = fine.modes[i];
      expect(dot(m.shape, n.shape) ** 2 / dot(m.shape, m.shape) / dot(n.shape, n.shape), `mode ${i + 1}`).toBeGreaterThan(0.98);
    });
  });

  // the plate's mass shared over the points by the wood under each, kg
  const calcShares = (): number[] => {
    const mesh = solvedFem(p, { plate: 'back', step: 9, bar: false })!;
    const wood = coarse.points.map(([x, y]) => calcReading(mesh, { x, y }).reduce((sum, [node, weight]) => sum + weight * mesh.thickness[node], 0));
    const kg = mesh.plateVolume * 1e-9 * calcWood(p, 'back').density;
    const total = wood.reduce((sum, t) => sum + t, 0);
    return wood.map(t => kg * t / total);
  };

  it('keeps the six ways the plate moves whole, which together carry it as its own mass', () => {
    expect(fine.rigid.map(m => m.hz)).toEqual([0, 0, 0, 0, 0, 0]);
    const shares = calcShares();
    // every point pushed by its own weight lifts the plate evenly: each point moves by one
    const pushed = fine.rigid.map(m => dot(m.shape, shares));
    fine.points.forEach((q, i) => expect(Math.abs(fine.rigid.reduce((sum, m, k) => sum + m.shape[i] * pushed[k], 0) - 1), `point ${q}`).toBeLessThan(0.05));
  });

  it('scales each shape so that the plate\'s own mass moving in it comes to one kilogram', () => {
    // what it moves along itself is left out of the file, so the sum falls a little short
    const shares = calcShares();
    for (const [i, m] of fine.modes.entries()) {
      const moving = m.shape.reduce((sum, v, k) => sum + v * v * shares[k], 0);
      expect(moving, `mode ${i + 1}`).toBeGreaterThan(0.85);
      expect(moving, `mode ${i + 1}`).toBeLessThan(1.05);
    }
  });

  it('carries the design it came from, which opens as it was', () => {
    expect(hashParams(parseDesign(JSON.stringify(coarse.design), 'coarse').params)).toBe(coarse.paramsHash);
  });
});

describe.skipIf(noCcx)('solved ribs and neck', () => {
  const solve = (part: MeshPart, step: string): Mode[] => {
    const dir = temp();
    writeModes(design, options(part, { step, modes: '6' }), { dir, force: false }, {});
    return JSON.parse(readFileSync(join(dir, `${part}.modes.json`), 'utf8')).modes;
  };

  it.each([['garland', '8', '6'], ['neck', '7', '5']] as const)('have the same modes at the same points on two meshes: %s', (part, coarse, fine) => {
    const a = solve(part, coarse), b = solve(part, fine);
    a.forEach((m, i) => {
      const [s, t] = [m.shape.flat(), b[i].shape.flat()];
      expect(m.shape[0]).toHaveLength(3);
      expect(dot(s, t) ** 2 / dot(s, s) / dot(t, t), `mode ${i + 1}`).toBeGreaterThan(0.98);
      expect(Math.abs(m.hz / b[i].hz - 1), `mode ${i + 1}`).toBeLessThan(0.03);
    });
  }, 60000);
});

describe.skipIf(noCcx)('a solved instrument', () => {
  it('moves whole in six ways that keep every point as far from every other, neck, body and all, then bends', () => {
    const dir = temp();
    writeModes(design, options('instrument', { step: '8', modes: '2' }), { dir, force: false }, {});
    expect(readdirSync(dir)).toEqual(['instrument.modes.json', 'instrument.modes.svg']);
    const { points, rigid, modes, warnings } = JSON.parse(readFileSync(join(dir, 'instrument.modes.json'), 'utf8')) as { points: number[][]; rigid: { shape: number[][] }[]; modes: { hz: number; shape: number[][] }[]; warnings: string[] };
    // a node meant to be glued that finds nothing to hold to is a warning
    expect(warnings).toEqual([]);
    modes.forEach((m, i) => expect(m.hz).toBeGreaterThan(i ? modes[i - 1].hz : 10));
    // how fast two points part, against how far they move, at its worst over a spread of pairs
    const calcParting = (shape: number[][]): number => {
      const size = Math.max(...shape.map(d => Math.hypot(...d)));
      return Math.max(...points.map((q, i) => {
        const j = (i * 7 + 1301) % points.length;
        const apart = q.map((v, k) => v - points[j][k]);
        const length = Math.hypot(...apart);
        return length < 1 ? 0 : Math.abs(dot(apart, shape[i].map((v, k) => v - shape[j][k]))) / length / size;
      }));
    };
    for (const [i, m] of rigid.entries()) expect(calcParting(m.shape), `way ${i + 1}`).toBeLessThan(0.01);
    for (const [i, m] of modes.entries()) expect(calcParting(m.shape), `mode ${i + 1}`).toBeGreaterThan(0.01);
  }, 120000);
});
