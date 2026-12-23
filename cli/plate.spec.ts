// @vitest-environment node
// The way from mesh to deck to CalculiX to frequencies, held against flat free plates whose answers
// are published. It says nothing of arching, graduation, the bar, glue or our own wood values.
//
// Steel: Y. Narita, "Natural Frequencies of Isotropic Rectangular Plates in Improved Accuracy", EPI Int.
// J. of Engineering 5(1), 2022, table 17 (F-F-F-F, a/b = 1.5): omega a^2 sqrt(rho h / D) at a Poisson's
// ratio of 0.3. It prints A. W. Leissa's values of 1973 beside its own, up to 1% higher.
// https://eprints.lib.hokudai.ac.jp/repo/huscap/all/87807/EPI%20IJE%20vol.5%20no.1%20freq.of%20rectangular%20plates.pdf
//
// Spruce: M. E. McIntyre and J. Woodhouse, "On measuring the elastic and damping constants of
// orthotropic sheet materials", Acta Metallurgica 36(6), 1988: plate 4 of table 5 (mm, kg/m³, MPa) and
// its "best predicted" frequencies of table 8, Hz.
// https://euphonics.org/wp-content/uploads/2022/03/ActaMet.pdf

import { spawnSync } from 'node:child_process';
import { beforeAll, describe, expect, it } from 'vitest';
import { calcReading, readFrequencies, readShapes, runCcx } from './modes';
import { buildCalculixDeck, buildTriangleMesh, FemMaterial } from '../src/app/helpers/femExporter';
import { Pt, Pt3D } from '../src/app/models/types';
import { calcWoodMaterial } from '../src/app/recipes/violin-family/panels/export-3d-panel/export-3d-panel';

// a mode is known by how many lines stand still across the plate's length, and across its width
interface Plate { length: number; width: number; thickness: number; material: FemMaterial; steps: [number, number]; within: number; published: [along: number, across: number, hz: number][] }
interface Mode { hz: number; along: number; across: number }

const calcSteel = (): Plate => {
  const [length, thickness, E, nu, density] = [300, 2, 210000, 0.3, 7.85e-9];
  const G = E / 2 / (1 + nu);
  const D = E * thickness ** 3 / 12 / (1 - nu ** 2);
  const toHz = Math.sqrt(D / density / thickness) / length ** 2 / 2 / Math.PI;
  return {
    length, width: 200, thickness, steps: [10, 7],
    material: { name: 'STEEL', density, E1: E, E2: E, E3: E, nu12: nu, nu13: nu, nu23: nu, G12: G, G13: G, G23: G },
    // the published sets differ by as much as this
    within: 0.01,
    published: [[1, 1, 20.096 * toHz], [2, 0, 21.413 * toHz], [2, 1, 46.347 * toHz], [0, 2, 49.910 * toHz], [3, 0, 57.713 * toHz], [1, 2, 67.030 * toHz]],
  };
};

const calcSpruce = (): Plate => {
  // the paper's equation 15, turned round
  const [D1, D2, D3, D4] = [1.320, 0.077, 0.082, 0.227];
  const held = 1 - D2 ** 2 / (4 * D1 * D3);
  const EL = 12 * D1 * held, ER = 12 * D3 * held;
  // its thin-plate theory has nothing through the thickness, so what the deck asks for there is
  // set to do nothing: too stiff to shear, and no pull from the faces
  const wood = { name: 'spruce', density: 415, stiffness: [EL, ER, ER], shear: [3 * D4, EL, EL], poisson: [D2 / 2 / D3, 0, 0] };
  return {
    length: 178, width: 178, thickness: 2.4, steps: [6, 4],
    material: calcWoodMaterial('SPRUCE', wood, 'R'),
    // as for steel, and as much again for frequencies printed to a whole Hz
    within: 0.02,
    // the table's ring and X modes are of another size of plate
    published: [[1, 1, 102], [0, 2, 119], [1, 2, 240], [0, 3, 328], [2, 0, 480], [2, 1, 523]],
  };
};

const GRID = 16;
const wave = (bends: number, i: number) => Math.cos(bends * Math.PI * (i + 0.5) / GRID) * (bends ? Math.SQRT2 : 1);

// the lines of a mode are those of the product of cosines that makes up most of its shape
const solvePlate = (plate: Plate, step: number): Mode[] => {
  const x = plate.width / 2, y = plate.length / 2;
  const { nodes, triangles, lost } = buildTriangleMesh([new Pt(-x, -y), new Pt(x, -y), new Pt(x, y), new Pt(-x, y)], [], [], step);
  expect(lost).toEqual([]);
  // laid out as a violin's plate is: the grain up it, a thickness and a normal at every node
  const deck = buildCalculixDeck({
    heading: ['a flat plate, free'],
    nodes: nodes.map(q => new Pt3D(q.x, q.y, 0)),
    thickness: nodes.map(() => plate.thickness),
    sets: [{ name: 'PLATE', type: 'S6', elements: triangles, material: plate.material.name, orientation: 'GRAIN', thickness: null, normals: nodes.map(() => ({ x: 0, y: 0, z: 1 })) }],
    solids: [],
    ties: [],
    materials: [plate.material],
    orientations: [{ name: 'GRAIN', x: { x: 0, y: 1, z: 0 }, xy: { x: -1, y: 0, z: 0 } }],
    modes: 14,
  });
  const { dat, frd } = runCcx(deck.replace('\n*NODE FILE\n', '\n*NODE FILE, OUTPUT=2D\n'));
  const shapes = readShapes(frd);
  const cells = Array.from({ length: GRID ** 2 }, (_, k) => ({ i: Math.floor(k / GRID), j: k % GRID }));
  const readings = cells.map(({ i, j }) => calcReading({ plan: nodes, triangles }, new Pt(((j + 0.5) / GRID - 0.5) * plate.width, ((i + 0.5) / GRID - 0.5) * plate.length)));
  return readFrequencies(dat).map((hz, k) => {
    const moved = readings.map(r => r.reduce((sum, [n, weight]) => sum + weight * shapes[k].get(n + 1)![2], 0));
    let most = 0, along = 0, across = 0;
    for (let m = 0; m < 6; m++) {
      for (let n = 0; n < 6; n++) {
        const part = Math.abs(cells.reduce((sum, { i, j }, c) => sum + moved[c] * wave(m, i) * wave(n, j), 0));
        if (part > most) [most, along, across] = [part, m, n];
      }
    }
    return { hz, along, across };
  });
};

const noCcx = !!spawnSync('ccx', ['-v']).error;
describe.skipIf(noCcx).each([['steel', calcSteel], ['spruce', calcSpruce]] as const)('a flat free plate of %s', (_, calcPlate) => {
  const plate = calcPlate();
  let coarse: Mode[], fine: Mode[];
  beforeAll(() => {
    [coarse, fine] = plate.steps.map(step => solvePlate(plate, step));
  }, 60000);
  const find = (modes: Mode[], along: number, across: number): number => {
    const found = modes.slice(6).filter(m => m.along === along && m.across === across);
    expect(found, `${along} along, ${across} across`).toHaveLength(1);
    return found[0].hz;
  };

  it('moves whole in six ways and then bends', () => {
    expect(fine[5].hz).toBeLessThan(1);
    expect(fine[6].hz).toBeGreaterThan(10);
  });

  it('rings where it is published to, each mode found by its shape', () => {
    for (const [along, across, hz] of plate.published) expect(Math.abs(find(fine, along, across) / hz - 1), `${along} along, ${across} across`).toBeLessThan(plate.within);
  });

  it('has settled: a finer mesh moves no mode by half a percent', () => {
    for (const [along, across] of plate.published) expect(Math.abs(find(coarse, along, across) / find(fine, along, across) - 1), `${along} along, ${across} across`).toBeLessThan(0.005);
  });
});
