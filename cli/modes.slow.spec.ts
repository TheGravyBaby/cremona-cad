// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadDesign } from './design';
import { MeshPart, readMeshOptions } from './mesh';
import { Mode, writeModes } from './modes';

const temp = () => mkdtempSync(join(tmpdir(), 'cremona-cli-'));
const design = loadDesign('blank');
const p = design.params;
const options = (part: MeshPart, flags: Record<string, string | boolean>) => readMeshOptions(p, part, flags);

// CalculiX is a separate install, so a machine without it skips these
const noCcx = !!spawnSync('ccx', ['-v']).error;
const dot = (a: number[], b: number[]) => a.reduce((sum, v, i) => sum + v * b[i], 0);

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
