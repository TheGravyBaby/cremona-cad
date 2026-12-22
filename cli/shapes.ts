// The modes as one picture, neck end up, once for each mode, banded by how far the wood moves. The
// ground between the two colours stays still, which is where the sand gathers on a Chladni plate. A
// plate is seen from outside. The whole instrument is seen from the front, the side and the back,
// and as its neck swings and bends more than it moves in and out, it is drawn bent as well.

import { PICTURE } from './messages';
import type { MeshOptions } from './mesh';
import type { Mode } from './modes';
import { ViolinFamilyRecipe } from '../src/app/recipes/violin-family/violin-family-types';
import { fieldBands } from '../src/app/helpers/math/pathVibes';
import { pathFromPolygon } from '../src/app/helpers/math/pathMath';
import { MOTION_SCALE, SHEET } from '../src/app/theme/palettes';
import { calcSeedStep, solvedFemNeck } from '../src/app/recipes/violin-family/panels/export-3d-panel/export-3d-panel';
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
// the instrument's modes to a row, how far its furthest point is drawn from where it stands at rest,
// mm, and how strong the shape at rest is
const INSTRUMENTS_PER_ROW = 3;
const BENT = 16;
// every instrument is drawn with its body this long, a violin's, so a cello's words and bends read as well
const BODY = 356;
const AT_REST = 0.35;
const AROUND = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

// how far a point moves to take the strongest colour
function calcFull(shape: number[]): number {
  let sizes = shape.map(Math.abs).sort((a, b) => a - b);
  return sizes[Math.floor((sizes.length - 1) * (1 - FLUNG))] || 1;
}

// a shape read between its points, 1 where it moves by `full`. The points stop short of the edge, so
// it is carried on past them in a straight line
export function buildField(points: number[][], shape: number[], spacing: number, full = calcFull(shape)): (x: number, y: number) => number {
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
  let defs = `<path id="edge" d="${wood}" ${line}/><clipPath id="wood"><path d="${wood}" clip-rule="evenodd"/></clipPath>`;
  return buildPage(width, height, PICTURE.title(design.fileName.trim() || 'violin-family', plate), PICTURE.key, `<defs>${defs}</defs>`, plates.join(''));
}

function buildPage(width: number, height: number, title: string, key: string, defs: string, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="sans-serif" font-size="13" fill="${SHEET.note}">`
    + `${defs}<rect width="${width}" height="${height}" fill="white"/>`
    + `<text x="${GAP}" y="${GAP + 4}" font-size="16" font-weight="bold">${escaped(title)}</text><text x="${GAP}" y="${GAP + LINE}">${key}</text>`
    + `${body}</svg>`;
}

type Move = [across: number, up: number, out: number];

// the neck and head from the front, or the fingerboard: at each station up it its half width and how
// its bass and treble edges move
interface Station { y: number; half: number; bass: Move; treble: Move }

// one station to each row of the lattice on the cheeks, each side moving as its row does on average
function calcNeckStations(neck: number[][], moves: Move[]): Station[] {
  let rows = new Map<number, number[]>();
  neck.forEach((q, i) => rows.set(q[1], [...(rows.get(q[1]) ?? []), i]));
  let mean = (on: number[]): Move => [0, 1, 2].map(axis => on.reduce((sum, i) => sum + moves[i][axis], 0) / on.length) as Move;
  return [...rows].sort(([a], [b]) => a - b).flatMap(([y, on]) => {
    let bass = on.filter(i => neck[i][0] < 0), treble = on.filter(i => neck[i][0] > 0);
    return bass.length && treble.length ? [{ y, half: Math.max(...on.map(i => Math.abs(neck[i][0]))), bass: mean(bass), treble: mean(treble) }] : [];
  });
}

// the board is read at its bass edge, its middle and its treble edge
function calcBoardStations(board: number[][], moves: Move[]): Station[] {
  return board.flatMap((q, k) => (k % 3 ? [] : [{ y: board[k + 1][1], half: Math.abs(q[0]), bass: moves[k], treble: moves[k + 2] }]));
}

function stationMoveAt(stations: Station[], x: number, y: number): Move {
  let next = Math.max(1, stations.findIndex(s => s.y >= y));
  if (y > stations.at(-1)!.y) next = stations.length - 1;
  let [a, b] = [stations[next - 1], stations[next]];
  let t = Math.min(Math.max((y - a.y) / (b.y - a.y), 0), 1);
  let half = a.half + (b.half - a.half) * t;
  let u = Math.min(Math.max((x / half + 1) / 2, 0), 1);
  return [0, 1, 2].map(k => (a.bass[k] * (1 - t) + b.bass[k] * t) * (1 - u) + (a.treble[k] * (1 - t) + b.treble[k] * t) * u) as Move;
}

// the outline of a triangle mesh whose triangles all turn one way: the edges only one of them has
function calcMeshOutline(nodes: Pt[], triangles: number[][]): Pt[] {
  let after = new Map<number, number>();
  let has = new Set(triangles.flatMap(([a, b, c]) => [`${a} ${b}`, `${b} ${c}`, `${c} ${a}`]));
  for (let [a, b, c] of triangles) for (let [u, v] of [[a, b], [b, c], [c, a]]) if (!has.has(`${v} ${u}`)) after.set(u, v);
  let first = after.keys().next().value!;
  let loop = [first];
  for (let n = after.get(first)!; n !== first && loop.length <= after.size; n = after.get(n)!) loop.push(n);
  return loop.map(n => nodes[n]);
}

// `points` and the shapes as surveyInstrument() lays them out, `parts` how many are each part's
export function buildInstrumentSvg(design: ViolinFamilyRecipe, points: number[][], parts: Record<string, number>, modes: Mode[], spacing: number): string {
  let p = design.params;
  let starts = calcBandStarts(MOTION_SCALE.length);
  let scale = BODY / p.body.height;
  let scaled = (loop: Pt[]) => loop.map(q => new Pt(scale * q.x, scale * q.y));
  points = points.map(q => q.map(v => scale * v));
  spacing *= scale;
  let drawn = solvedFemNeck(p, calcSeedStep(p))!;
  let from = 0;
  let spans = Object.fromEntries(Object.entries(parts).map(([part, count]) => [part, [from, from += count]]));
  let of = <T>(part: string, all: T[]): T[] => all.slice(...(spans[part] as [number, number]));

  // the back as it lies on the ribs, seen through from the front; its view turns it over
  let top = scaled(solvedCrossArching(p)!.top!.outline), back = scaled(solvedCrossArching(p)!.back!.outline).map(q => new Pt(-q.x, q.y));
  let holes = (solvedGraduation(p)?.holes ?? []).map(scaled);
  let neck = of('neck', points), board = of('fingerboard', points);
  let atRest = points.map((): Move => [0, 0, 0]);
  let edgeOf = (stations: Station[]) => [...stations.map(s => new Pt(-s.half, s.y)), ...[...stations].reverse().map(s => new Pt(s.half, s.y))];
  let neckLoop = edgeOf(calcNeckStations(neck, atRest)), boardLoop = edgeOf(calcBoardStations(board, atRest));
  let neckSide = scaled(calcMeshOutline(drawn.side, drawn.triangles)), boardSide = scaled(drawn.board);

  // from the side z runs to the right, and the body is cut down the joint
  let cut = (plate: 'top' | 'back', ends: Pt[]): Pt[] => {
    let zAt = buildField(of(plate, points), of(plate, points).map(q => q[2]), spacing, 1);
    let low = Math.min(...ends.map(q => q.y)), high = Math.max(...ends.map(q => q.y));
    let count = Math.ceil((high - low) / spacing);
    return Array.from({ length: count + 1 }, (_, k) => low + (high - low) * k / count).map(y => new Pt(zAt(0, y), y));
  };
  let topCut = cut('top', top), backCut = cut('back', back);

  let halfWidth = Math.max(...[...top, ...back].map(q => Math.abs(q.x)));
  let sides = [...topCut, ...backCut, ...neckSide, ...boardSide];
  let [left, right] = [Math.min(...sides.map(q => q.x)), Math.max(...sides.map(q => q.x))];
  let [low, high] = [Math.min(...sides.map(q => q.y)), Math.max(...sides.map(q => q.y))];
  let step = GAP / 2 + BENT;
  let centres = [halfWidth + step, 2 * halfWidth + 2 * step - left + BENT, 3 * halfWidth + 3 * step + right - left + 2 * BENT];
  let across = centres[2] + halfWidth + step + 4 * GAP, down = high - low + 2 * BENT + GAP + 2 * LINE;
  let head = GAP + 2 * LINE;

  let ink = `fill="none" stroke="${SHEET.note}" stroke-width="1"`;
  let still = `fill="none" stroke="${SHEET.note}" stroke-width="0.7" stroke-dasharray="3 3" opacity="${AT_REST}"`;
  let path = (loops: Pt[][], style: string) => `<path d="${loops.map(rounded).join(' ')}" ${style}/>`;
  let defs: string[] = [];
  // an outline is written once and used wherever it is filled, clipped to or drawn
  let define = (id: string, loops: Pt[][]) => { defs.push(path(loops, `id="${id}"`)); };
  define('neck-rest', [neckLoop]);
  define('top-rest', [top, ...holes]);
  define('back-rest', [back]);
  define('side-rest', [[...backCut, ...[...topCut].reverse()], neckSide, boardSide]);

  let groups = modes.map(({ hz, shape }, k) => {
    let moves = shape as Move[];
    let bent = BENT / (Math.max(...moves.map(m => Math.hypot(...m))) || 1);
    let full = calcFull(['top', 'back', 'neck', 'fingerboard'].flatMap(part => of(part, moves).map(m => m[2])));
    let plateMoveAt = (plate: 'top' | 'back') => {
      let fields = [0, 1, 2].map(axis => buildField(of(plate, points), of(plate, moves).map(m => m[axis]), spacing, 1));
      return (x: number, y: number) => fields.map(at => at(x, y)) as Move;
    };
    let topAt = plateMoveAt('top'), backAt = plateMoveAt('back');
    let neckStations = calcNeckStations(neck, of('neck', moves)), boardStations = calcBoardStations(board, of('fingerboard', moves));
    let neckAt = (x: number, y: number) => stationMoveAt(neckStations, x, y);
    let boardAt = (x: number, y: number) => stationMoveAt(boardStations, x, y);

    // a piece seen square on: banded by how far it moves out of the page, and drawn where it moves to in it
    let paintPiece = (piece: string, loops: Pt[][], moveAt: (x: number, y: number) => Move): string => {
      let move = (q: Pt) => { let m = moveAt(q.x, q.y); return new Pt(q.x + bent * m[0], q.y + bent * m[1]); };
      let xs = loops[0].map(q => q.x), ys = loops[0].map(q => q.y);
      let box = { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
      let bands = fieldBands((x, y) => moveAt(x, y)[2] / full, box, spacing / 2, starts, null);
      let edge = `${piece}-${k + 1}`;
      define(edge, loops.map(loop => loop.map(move)));
      defs.push(`<clipPath id="${edge}-clip"><use href="#${edge}" clip-rule="evenodd"/></clipPath>`);
      return `<g clip-path="url(#${edge}-clip)"><use href="#${edge}" fill="${MOTION_SCALE[0]}"/>`
        + bands.map(b => path(b.polygons.flat().map(loop => loop.map(move)), `fill="${MOTION_SCALE[starts.indexOf(b.level) + 1]}" fill-rule="evenodd"`)).join('')
        + `</g><use href="#${piece}-rest" ${still}/><use href="#${edge}" ${ink}/>`;
    };
    let neckPiece = paintPiece('neck', [neckLoop], neckAt);
    let boardEdge = path([boardLoop.map(q => { let m = boardAt(q.x, q.y); return new Pt(q.x + bent * m[0], q.y + bent * m[1]); })], ink);
    let frontView = neckPiece + paintPiece('top', [top, ...holes], topAt) + boardEdge;
    let backView = neckPiece + paintPiece('back', [back], backAt);

    let cheeks = new Map<string, { at: number[]; moves: Move[] }>();
    neck.forEach((q, i) => {
      let key = `${q[2]},${q[1]}`;
      let held = cheeks.get(key) ?? cheeks.set(key, { at: [q[2], q[1]], moves: [] }).get(key)!;
      held.moves.push(of('neck', moves)[i]);
    });
    let both = [...cheeks.values()];
    let [upAt, outAt] = [1, 2].map(axis => buildField(both.map(c => c.at), both.map(c => c.moves.reduce((sum, m) => sum + m[axis], 0) / c.moves.length), spacing, 1));
    let bend = (line: Pt[], moveAt: (q: Pt) => Move) => line.map(q => { let m = moveAt(q); return new Pt(q.x + bent * m[2], q.y + bent * m[1]); });
    let bentBody = [...bend(backCut, q => backAt(0, q.y)), ...bend([...topCut].reverse(), q => topAt(0, q.y))];
    let sideView = `<use href="#side-rest" ${still}/>`
      + path([bentBody], `fill="${MOTION_SCALE[starts.length / 2]}" stroke="${SHEET.note}"`)
      + path([bend(neckSide, q => [0, upAt(q.x, q.y), outAt(q.x, q.y)])], `fill="${MOTION_SCALE[starts.length / 2]}" stroke="${SHEET.note}"`)
      + path([bend(boardSide, q => boardAt(0, q.y))], `fill="${MOTION_SCALE[starts.length / 2]}" stroke="${SHEET.note}"`);

    let x = GAP + (k % INSTRUMENTS_PER_ROW) * across, y = head + Math.floor(k / INSTRUMENTS_PER_ROW) * down + high + BENT;
    let views = [[frontView, 1], [sideView, 1], [backView, -1]] as const;
    return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)})">`
      + views.map(([view, facing], i) => `<g transform="translate(${centres[i].toFixed(1)} 0) scale(${facing} -1)">${view}</g><text x="${centres[i].toFixed(1)}" y="${(LINE - low + BENT).toFixed(1)}" text-anchor="middle">${PICTURE.views[i]}</text>`).join('')
      + `<text x="${centres[1].toFixed(1)}" y="${(2 * LINE - low + BENT).toFixed(1)}" text-anchor="middle" font-size="16">${PICTURE.mode(k + 1, hz)}</text></g>`;
  });

  let width = Math.ceil(GAP + Math.min(modes.length, INSTRUMENTS_PER_ROW) * across), height = Math.ceil(head + Math.ceil(modes.length / INSTRUMENTS_PER_ROW) * down);
  return buildPage(width, height, PICTURE.title(design.fileName.trim() || 'violin-family', PICTURE.instrument), PICTURE.instrumentKey, `<defs>${defs.join('')}</defs>`, groups.join(''));
}
