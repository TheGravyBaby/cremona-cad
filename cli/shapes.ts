// A plate's modes as one picture: the plate seen from outside, neck end up, once for each mode,
// banded by how far the wood moves. The ground between the two colours stays still, which is where
// the sand gathers on a Chladni plate.

import { PICTURE } from './messages';
import type { MeshOptions } from './mesh';
import type { Mode } from './modes';
import { ViolinFamilyRecipe } from '../src/app/recipes/violin-family/violin-family-types';
import { fieldBands } from '../src/app/helpers/math/pathVibes';
import { pathFromPolygon } from '../src/app/helpers/math/pathMath';
import { MOTION_SCALE, SHEET } from '../src/app/theme/palettes';
import { Pt } from '../src/app/models/types';
import { solveBassBar } from '../src/app/recipes/violin-family/panels/bassbar-panel/bassbar-panel';
import { solvedCrossArching } from '../src/app/recipes/violin-family/panels/cross-arching-panel/cross-arching-panel';
import { solvedGraduation } from '../src/app/recipes/violin-family/panels/graduation-panel/graduation-panel';

const PER_ROW = 6;
// between the plates and round the picture, mm of the plate, and the height of a line of words
const GAP = 24;
const LINE = 22;
// a free plate's corners fling far past the rest, so the strongest colour starts where all but this
// share of the points have been passed
const FLUNG = 0.02;
// how many points past the edge a shape is carried, enough to reach into the tip of a corner
const CARRIED = 3;
const AROUND = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

// a shape read between its points, 1 at the strongest colour. The points stop short of the edge, so
// it is carried on past them in a straight line
export function buildField(points: number[][], shape: number[], spacing: number): (x: number, y: number) => number {
  let sizes = shape.map(Math.abs).sort((a, b) => a - b);
  let full = sizes[Math.floor((sizes.length - 1) * (1 - FLUNG))] || 1;
  let known = new Map(points.map(([x, y], k) => [`${Math.round(x / spacing)},${Math.round(y / spacing)}`, shape[k] / full]));
  let edge = [...known.keys()];
  for (let pass = 0; pass < CARRIED; pass++) {
    let carried = new Map<string, number>();
    for (let key of edge) {
      let [i, j] = key.split(',').map(Number);
      for (let [di, dj] of AROUND) {
        let at = `${i + di},${j + dj}`;
        if (known.has(at) || carried.has(at)) continue;
        // from every side that has two points in line to carry on from, or failing that from one
        let lines: number[] = [], beside: number[] = [];
        for (let [ei, ej] of AROUND) {
          let near = known.get(`${i + di + ei},${j + dj + ej}`), far = known.get(`${i + di + 2 * ei},${j + dj + 2 * ej}`);
          if (near === undefined) continue;
          beside.push(near);
          if (far !== undefined) lines.push(2 * near - far);
        }
        let from = lines.length ? lines : beside;
        carried.set(at, from.reduce((sum, v) => sum + v, 0) / from.length);
      }
    }
    for (let [at, v] of carried) known.set(at, v);
    edge = [...carried.keys()];
  }
  return (x, y) => {
    let i = Math.floor(x / spacing), j = Math.floor(y / spacing);
    let u = x / spacing - i, v = y / spacing - j;
    let on = (a: number, b: number) => known.get(`${i + a},${j + b}`) ?? 0;
    return (on(0, 0) * (1 - u) + on(1, 0) * u) * (1 - v) + (on(0, 1) * (1 - u) + on(1, 1) * u) * v;
  };
}

// where each band of the scale begins, the first having no beginning: even steps either side of a
// still band about nothing
export function calcBandStarts(count: number): number[] {
  return Array.from({ length: count - 1 }, (_, k) => (2 * k + 2 - count) / (count - 1));
}

const rounded = (loop: Pt[]) => pathFromPolygon(loop.map(q => new Pt(Number(q.x.toFixed(1)), Number(q.y.toFixed(1)))));
const escaped = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');

export function buildShapesSvg(design: ViolinFamilyRecipe, o: MeshOptions, points: number[][], modes: Mode[], spacing: number): string {
  let p = design.params;
  let plate = o.part as 'top' | 'back';
  let outline = solvedCrossArching(p)![plate]!.outline;
  let holes = plate === 'top' ? solvedGraduation(p)?.holes ?? [] : [];
  let xs = outline.map(q => q.x), ys = outline.map(q => q.y);
  let box = { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
  let wood = [outline, ...holes].map(rounded).join(' ');
  let bar = o.bar ? solveBassBar(p) : null;
  let line = `fill="none" stroke="${SHEET.note}" stroke-width="1"`;
  let starts = calcBandStarts(MOTION_SCALE.length);

  let across = box.maxX - box.minX + GAP, down = box.maxY - box.minY + GAP + LINE;
  let head = GAP + 2 * LINE;
  let plates = modes.map(({ hz, shape }, k) => {
    let bands = fieldBands(buildField(points, shape as number[], spacing), box, spacing / 2, starts, null);
    // each band lies over the ones before it, so a colour shows as far as the next begins
    let ground = bands.map(b => `<path d="${b.polygons.flat().map(rounded).join(' ')}" fill="${MOTION_SCALE[starts.indexOf(b.level) + 1]}" fill-rule="evenodd"/>`).join('');
    let x = GAP + (k % PER_ROW) * across - box.minX, y = head + Math.floor(k / PER_ROW) * down + box.maxY;
    let barLine = bar?.upperLeft ? `<path d="${rounded([bar.upperLeft, bar.upperRight!, bar.lowerRight!, bar.lowerLeft!])}" ${line}/>` : '';
    return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)})"><g transform="scale(1 -1)"><g clip-path="url(#wood)"><rect x="${box.minX.toFixed(1)}" y="${box.minY.toFixed(1)}" width="${(box.maxX - box.minX).toFixed(1)}" height="${(box.maxY - box.minY).toFixed(1)}" fill="${MOTION_SCALE[0]}"/>${ground}</g>${barLine}<use href="#edge"/></g>`
      + `<text x="${((box.minX + box.maxX) / 2).toFixed(1)}" y="${(LINE - box.minY).toFixed(1)}" text-anchor="middle">${PICTURE.mode(k + 1, hz)}</text></g>`;
  });

  let width = Math.ceil(GAP + Math.min(modes.length, PER_ROW) * across), height = Math.ceil(head + Math.ceil(modes.length / PER_ROW) * down);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="sans-serif" font-size="13" fill="${SHEET.note}">`
    + `<defs><path id="edge" d="${wood}" ${line}/><clipPath id="wood"><path d="${wood}" clip-rule="evenodd"/></clipPath></defs><rect width="${width}" height="${height}" fill="white"/>`
    + `<text x="${GAP}" y="${GAP + 4}" font-size="16" font-weight="bold">${escaped(PICTURE.title(design.fileName.trim() || 'violin-family', plate))}</text><text x="${GAP}" y="${GAP + LINE}">${PICTURE.key}</text>`
    + `${plates.join('')}</svg>`;
}
