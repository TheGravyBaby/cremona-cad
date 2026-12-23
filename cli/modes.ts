// A part's modes: its mesh solved by CalculiX in a folder that is thrown away, and one file of
// results that stands without the app, the frequencies and each mode's shape read at the same points
// of the part whatever the mesh, so two runs line up point for point. A plate's shapes are drawn
// too, and the whole instrument's.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CliError } from './design';
import { buildMesh, hashParams, MeshOptions, MeshPart } from './mesh';
import { checkFree, Output, writeOutput } from './output';
import { buildInstrumentSvg, buildShapesSvg } from './shapes';
import { FemSolve, GarlandFemSolve, NeckFemSolve, InstrumentFemSolve } from '../src/app/recipes/violin-family/violin-family-solves';
import { ViolinFamilyParams, ViolinFamilyRecipe } from '../src/app/recipes/violin-family/violin-family-types';
import { dist, lerpVec, pointInPolygon, signedPolygonArea, TURN } from '../src/app/helpers/math/simpleGeometry';
import { pointAtPolylineLength, polylineCumulativeLengths } from '../src/app/helpers/math/vibeMath';
import { flattenPath } from '../src/app/helpers/math/pathVibes';
import { Pt, Pt3D } from '../src/app/models/types';
import { solvedRibArcs } from '../src/app/recipes/violin-family/panels/corners-panel/corners-panel';
import { definePurflingPath } from '../src/app/recipes/violin-family/panels/plate-contour-panel/plate-contour-panel';
import { calcSeedStep, solvedFemNeck } from '../src/app/recipes/violin-family/panels/export-3d-panel/export-3d-panel';
import { solvedCrossArching } from '../src/app/recipes/violin-family/panels/cross-arching-panel/cross-arching-panel';
import { ribHeightAt, solveRibTaper } from '../src/app/recipes/violin-family/panels/long-arching-panel/long-arching-panel';
import { solvedGraduation } from '../src/app/recipes/violin-family/panels/graduation-panel/graduation-panel';

// the shapes are read on a square lattice this far apart, mm, standing on the joint
const POINT_SPACING = 5;
// a free plate moves whole in six ways, which a solver finds at next to nothing; its first mode
// that bends stands far above this, Hz
const RIGID_BELOW = 1;
const RIGID_COUNT = 6;
// the deck is in tonnes and a shape is per root of its mass; the file gives it per root kilogram
const ROOT_KG_PER_TONNE = Math.sqrt(1000);

// a plate's shape is a number to a point, how far it moves square to the plate; any other part's is
// three, across the body, up it and up off the back
export interface Mode { hz: number; shape: (number | Triple)[] }

export function readCcxVersion(): string {
  let asked = spawnSync('ccx', ['-v'], { encoding: 'utf8' });
  if (asked.error) throw new CliError('noCcx');
  return asked.stdout.match(/version\s+(\S+)/i)?.[1] ?? 'unknown';
}

// runs a deck and returns what CalculiX wrote; the folder goes whatever happens
export function runCcx(deck: string): { dat: string; frd: string; warnings: string[] } {
  let dir = mkdtempSync(join(tmpdir(), 'cremona-ccx-'));
  try {
    writeFileSync(join(dir, 'part.inp'), deck);
    // on more than one thread CalculiX can find other modes from one run to the next, and says nothing
    let env = { ...process.env, OMP_NUM_THREADS: '1' };
    let ran = spawnSync('ccx', ['part'], { cwd: dir, encoding: 'utf8', maxBuffer: Infinity, env });
    if (ran.error || ran.status !== 0) throw new CliError('ccxFailed', { reason: readNotes(ran.stdout ?? '', 'ERROR')[0] ?? `it stopped with ${ran.signal ?? `status ${ran.status}`}` });
    return { dat: readFileSync(join(dir, 'part.dat'), 'utf8'), frd: readFileSync(join(dir, 'part.frd'), 'latin1'), warnings: readNotes(ran.stdout, 'WARNING') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// each *ERROR or *WARNING of a log on one line, a note running on to the next blank line or note
export function readNotes(log: string, kind: 'ERROR' | 'WARNING'): string[] {
  let notes = log.split(/\n\s*\n|\n(?=\s*\*(?:ERROR|WARNING))/).map(note => note.trim().replace(/\s+/g, ' '));
  return [...new Set(notes.filter(note => note.startsWith(`*${kind}`)).map(note => note.replace(/^\*\w+:? (in \w+: )?/, '')))];
}

// the frequencies of a .dat, Hz, in order
export function readFrequencies(dat: string): number[] {
  return [...dat.matchAll(/^ +\d+((?: +-?\d\.\d+E[+-]\d+){4}) *$/gm)].map(row => Number(row[1].trim().split(/ +/)[2]));
}

// how far each node moves along x, y and z, by its number in the deck, mode after mode. A
// line's columns are fixed, and a minus sign fills the space between two of them
export function readShapes(frd: string): Map<number, Triple>[] {
  let shapes: Map<number, Triple>[] = [];
  let reading = false;
  for (let line of frd.split('\n')) {
    if (line.startsWith(' -4')) {
      reading = line.includes('DISP');
      if (reading) shapes.push(new Map());
    } else if (line.startsWith(' -3')) reading = false;
    else if (reading && line.startsWith(' -1')) shapes.at(-1)!.set(Number(line.slice(3, 13)), [Number(line.slice(13, 25)), Number(line.slice(25, 37)), Number(line.slice(37, 49))]);
  }
  return shapes;
}

// the lattice's points on the plate, kept by the drawing and not the mesh, so they don't move with
// the element size
export function calcPoints(p: ViolinFamilyParams, plate: 'top' | 'back'): Pt[] {
  let outline = solvedCrossArching(p)?.[plate]?.outline ?? [];
  let holes = plate === 'top' ? solvedGraduation(p)?.holes ?? [] : [];
  let ys = outline.map(q => q.y), xs = outline.map(q => q.x);
  let points: Pt[] = [];
  for (let j = Math.ceil(Math.min(...ys) / POINT_SPACING); j * POINT_SPACING <= Math.max(...ys); j++) {
    for (let i = Math.ceil(Math.min(...xs) / POINT_SPACING); i * POINT_SPACING <= Math.max(...xs); i++) {
      let q = new Pt(i * POINT_SPACING, j * POINT_SPACING);
      if (pointInPolygon(q, outline) && !holes.some(hole => pointInPolygon(q, hole))) points.push(q);
    }
  }
  return points;
}

// what a field held at the mesh's nodes comes to at a point: the six nodes of the triangle it stands
// in and their weights, as the element itself reads between them. A point in the sliver between the
// drawn edge and the mesh's straight one takes the triangle it is least outside
export function calcReading(mesh: Pick<FemSolve, 'plan' | 'triangles'>, q: Pt): Reading {
  let best: { least: number; tri: number[]; L: number[] } | null = null;
  for (let tri of mesh.triangles) {
    let [a, b, c] = tri.map(n => mesh.plan[n]);
    let area = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
    let u = ((q.x - a.x) * (c.y - a.y) - (c.x - a.x) * (q.y - a.y)) / area;
    let v = ((b.x - a.x) * (q.y - a.y) - (q.x - a.x) * (b.y - a.y)) / area;
    let L = [1 - u - v, u, v];
    let least = Math.min(...L);
    if (!best || least > best.least) best = { least, tri, L };
    if (least >= 0) break;
  }
  let { tri, L } = best!;
  return tri.map((node, k) => [node, k < 3 ? L[k] * (2 * L[k] - 1) : 4 * L[k - 3] * L[(k - 2) % 3]]);
}

type Triple = [number, number, number];
type Reading = [node: number, weight: number][];

// where a part's shapes are read: each point, the nodes it is read from, and, where the part is of
// several kinds, how many of the points in order are each one's
interface Survey {
  points: number[][];
  readings: Reading[];
  parts?: Record<string, number>;
}

const readAt = (reading: Reading, at: (node: number) => number): number => reading.reduce((sum, [node, weight]) => sum + weight * at(node), 0);
const positionAt = (nodes: Pt3D[], reading: Reading): Triple => [readAt(reading, n => nodes[n].x), readAt(reading, n => nodes[n].y), readAt(reading, n => nodes[n].z)];

// the eight nodes of a quadrilateral and their weights at u, v, each -1 to 1: its corners round
// from (-1, -1), then the middles of its sides in the same order, as an S8 and a brick's face list them
function calcQuadReading(quad: number[], u: number, v: number): Reading {
  let corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => (1 + a * u) * (1 + b * v) * (a * u + b * v - 1) / 4);
  let middles = [(1 - u * u) * (1 - v) / 2, (1 + u) * (1 - v * v) / 2, (1 - u * u) * (1 + v) / 2, (1 - u) * (1 - v * v) / 2];
  return [...corners, ...middles].map((weight, k) => [quad[k], weight]);
}

// the ribs round the body from the bottom of the centreline, counterclockwise from the front, each
// station from the back's edge up to the top's. Stations and heights are shares, not lengths, so
// two outlines still line up point for point
export const RIB_STATIONS = 240;
export const RIB_LEVELS = [0, 0.25, 0.5, 0.75, 1];

export function surveyRibs(p: ViolinFamilyParams, mesh: Pick<GarlandFemSolve, 'nodes' | 'runs'>): Survey {
  let taper = solveRibTaper(p)!;
  let line = flattenPath(definePurflingPath(p, solvedRibArcs(p)!, 0)!, 0.1)[0];
  if (signedPolygonArea(line) < 0) line.reverse();
  if (dist(line[0], line.at(-1)!) < 1e-6) line.pop();
  // counterclockwise, the line crosses to the right of the joint at the bottom alone
  let last = line.findIndex((q, i) => q.x < 0 && line[(i + 1) % line.length].x >= 0);
  let before = line[last], after = line[(last + 1) % line.length];
  let bottom = lerpVec(before, after, -before.x / (after.x - before.x));
  line = [bottom, ...line.slice(last + 1), ...line.slice(0, last + 1), bottom];
  let lengths = polylineCumulativeLengths(line);
  let quads = mesh.runs.flatMap(run => run.ribs);
  let readings: Reading[] = [];
  for (let k = 0; k < RIB_STATIONS; k++) {
    let q = pointAtPolylineLength(line, lengths, lengths.at(-1)! * k / RIB_STATIONS);
    // the stretch of the ribs the station stands on, and how far along it, 0 to 1
    let near = Infinity, stack: { quad: number[]; t: number }[] = [];
    for (let quad of quads) {
      let a = mesh.nodes[quad[0]], b = mesh.nodes[quad[1]];
      let ex = b.x - a.x, ey = b.y - a.y;
      let t = Math.min(Math.max(((q.x - a.x) * ex + (q.y - a.y) * ey) / (ex * ex + ey * ey), 0), 1);
      let off = Math.hypot(a.x + ex * t - q.x, a.y + ey * t - q.y);
      if (off < near - 1e-6) { near = off; stack = []; }
      if (off < near + 1e-6 && (!stack.length || (stack[0].quad[0] !== quad[0] && dist(mesh.nodes[stack[0].quad[0]], a) < 1e-6))) stack.push({ quad, t });
    }
    let zAt = ({ quad, t }: { quad: number[]; t: number }, low: number, next: number) => mesh.nodes[quad[low]].z * (1 - t) + mesh.nodes[quad[next]].z * t;
    stack.sort((s, r) => zAt(s, 0, 1) - zAt(r, 0, 1));
    // on the instrument a column runs on into the plates, past the ribs' own edges
    let height = Math.min(ribHeightAt(p, q.y, taper), zAt(stack.at(-1)!, 3, 2));
    for (let level of RIB_LEVELS) {
      let on = stack.find(s => zAt(s, 3, 2) >= level * height - 1e-6)!;
      let foot = zAt(on, 0, 1), middle = zAt(on, 7, 5), head = zAt(on, 3, 2);
      // an element drawn out into a plate keeps its middle nodes, so they stand off halfway up it
      let bend = (foot + head) / 2 - middle, rise = (head - foot) / 2, up = level * height - middle;
      readings.push(calcQuadReading(on.quad, 2 * on.t - 1, 2 * up / (rise + Math.sqrt(rise ** 2 + 4 * bend * up))));
    }
  }
  return { points: readings.map(r => positionAt(mesh.nodes, r)), readings };
}

// the neck and head seen from the side: the outer face of each cheek as six-node triangles, y up
// the body and z up off the back. A wedge's first face looks to +x; one that is no other wedge's
// second face, and stands on that side, is the treble cheek, and the bass is the same turned round
function calcCheeks(mesh: Pick<NeckFemSolve, 'nodes' | 'wedges'>): Pick<FemSolve, 'plan' | 'triangles'>[] {
  let key = (face: number[]) => face.slice(0, 3).sort((a, b) => a - b).join();
  let near = mesh.wedges.map(w => [w[0], w[1], w[2], w[6], w[7], w[8]]), far = mesh.wedges.map(w => [w[3], w[4], w[5], w[9], w[10], w[11]]);
  let plan = mesh.nodes.map(q => new Pt(q.y, q.z));
  return [[near, far, 1] as const, [far, near, -1] as const].map(([faces, others, side]) => {
    let inner = new Set(others.map(key));
    return { plan, triangles: faces.filter(face => side * mesh.nodes[face[0]].x > 0 && !inner.has(key(face))) };
  });
}

export const BOARD_STATIONS = 50;

// the neck by a lattice on each cheek, and the fingerboard by its playing surface, from its end over
// the body to the nut: the bass edge, the middle and the treble edge at each station. The lattice is
// laid out on `drawn`, the mesh at the panel's own step, so it doesn't change with the one solved
export function surveyNeck(p: ViolinFamilyParams, mesh: Pick<NeckFemSolve, 'nodes' | 'wedges' | 'bricks'>, drawn: NeckFemSolve): Survey {
  let points: Triple[] = [], readings: Reading[] = [];
  let solvedCheeks = calcCheeks(mesh);
  calcCheeks(drawn).forEach((cheek, side) => {
    let on = [...new Set(cheek.triangles.flat())].map(n => cheek.plan[n]);
    let [minY, maxY] = [Math.min(...on.map(q => q.x)), Math.max(...on.map(q => q.x))];
    let [minZ, maxZ] = [Math.min(...on.map(q => q.y)), Math.max(...on.map(q => q.y))];
    for (let j = Math.ceil(minY / POINT_SPACING); j * POINT_SPACING <= maxY; j++) {
      for (let i = Math.ceil(minZ / POINT_SPACING); i * POINT_SPACING <= maxZ; i++) {
        let q = new Pt(j * POINT_SPACING, i * POINT_SPACING);
        if (!cheek.triangles.some(tri => pointInPolygon(q, tri.slice(0, 3).map(n => cheek.plan[n])))) continue;
        points.push([readAt(calcReading(cheek, q), n => drawn.nodes[n].x), q.x, q.y]);
        readings.push(calcReading(solvedCheeks[side], q));
      }
    }
  });
  let neck = points.length;

  let angle = p.neck!.angle * TURN.degree;
  // how far up the fingerboard's plane a node stands: the same right across a station
  let upAt = (n: number) => mesh.nodes[n].y * Math.cos(angle) - mesh.nodes[n].z * Math.sin(angle);
  let tops = mesh.bricks.map(b => [b[4], b[5], b[6], b[7], b[12], b[13], b[14], b[15]]);
  let from = Math.min(...tops.map(quad => upAt(quad[0]))), to = Math.max(...tops.map(quad => upAt(quad[3])));
  for (let k = 0; k <= BOARD_STATIONS; k++) {
    let at = from + (to - from) * k / BOARD_STATIONS;
    let row = tops.filter(quad => upAt(quad[0]) <= at + 1e-6 && upAt(quad[3]) >= at - 1e-6).slice(0, 3);
    let v = 2 * (at - upAt(row[0][0])) / (upAt(row[0][3]) - upAt(row[0][0])) - 1;
    for (let [quad, u] of [[row[0], -1], [row[1], 0], [row[2], 1]] as const) readings.push(calcQuadReading(quad, u, v));
  }
  points.push(...readings.slice(neck).map(r => positionAt(mesh.nodes, r)));
  return { points, readings, parts: { neck, fingerboard: points.length - neck } };
}

// the instrument by the surveys of its parts, one after another, every point in the garland's frame. The
// back is turned over onto the garland, so its lattice is mirrored across the joint
export function surveyInstrument(p: ViolinFamilyParams, mesh: InstrumentFemSolve, drawn: NeckFemSolve): Survey {
  let plan = mesh.nodes.map(q => new Pt(q.x, q.y));
  let surveyPlate = (triangles: number[][], points: Pt[]): Survey => {
    let readings = points.map(q => calcReading({ plan, triangles }, q));
    return { points: points.map((q, i) => [q.x, q.y, readAt(readings[i], n => mesh.nodes[n].z)]), readings };
  };
  let top = surveyPlate(mesh.top, calcPoints(p, 'top'));
  let back = surveyPlate(mesh.back, calcPoints(p, 'back').map(q => new Pt(-q.x, q.y)));
  let ribs = surveyRibs(p, mesh);
  let neck = surveyNeck(p, { nodes: mesh.nodes, wedges: mesh.neck, bricks: mesh.board }, drawn);
  let surveys = [top, back, ribs, neck];
  return {
    points: surveys.flatMap(s => s.points),
    readings: surveys.flatMap(s => s.readings),
    parts: { top: top.points.length, back: back.points.length, ribs: ribs.points.length, ...neck.parts },
  };
}

function surveyPart(p: ViolinFamilyParams, part: MeshPart, mesh: unknown): Survey {
  if (part === 'garland') return surveyRibs(p, mesh as GarlandFemSolve);
  if (part === 'neck') return surveyNeck(p, mesh as NeckFemSolve, solvedFemNeck(p, calcSeedStep(p))!);
  if (part === 'instrument') return surveyInstrument(p, mesh as InstrumentFemSolve, solvedFemNeck(p, calcSeedStep(p))!);
  let points = calcPoints(p, part);
  return { points: points.map(q => [q.x, q.y]), readings: points.map(q => calcReading(mesh as FemSolve, q)) };
}

// solves the part and writes `<part>.modes.json`, and for a plate or the whole instrument
// `<part>.modes.svg`, or nothing when the mesh has failures
export function writeModes(design: ViolinFamilyRecipe, o: MeshOptions, out: Output, about: Record<string, unknown>) {
  let p = design.params;
  // a plate moves square to itself, near enough; anything else moves every way
  let square = o.part === 'top' || o.part === 'back';
  let name = `${out.name ?? o.part}.modes`;
  checkFree(out, square || o.part === 'instrument' ? [`${name}.json`, `${name}.svg`] : [`${name}.json`]);
  let ccx = readCcxVersion();
  let { mesh, deck } = buildMesh(p, o);
  let failures = mesh.failures.map(f => ({ stage: 'mesh', message: f.message, unsolved: [...f.unsolved] }));
  if (failures.length) return { failures, nodes: mesh.nodes.length, files: null };

  // asked for in 2D, a shell's movement comes at the deck's own nodes, not at those CalculiX adds
  let { dat, frd, warnings } = runCcx(deck(design.fileName.trim() || 'violin-family').replace('\n*NODE FILE\n', '\n*NODE FILE, OUTPUT=2D\n'));
  let frequencies = readFrequencies(dat);
  let shapes = readShapes(frd);
  let whole = frequencies.filter(hz => hz < RIGID_BELOW).length;
  if (frequencies.length !== o.modes + RIGID_COUNT || shapes.length !== frequencies.length) throw new CliError('ccxFailed', { reason: `it found ${frequencies.length} modes of the ${o.modes + RIGID_COUNT} asked for` });
  if (whole !== RIGID_COUNT) throw new CliError('ccxFailed', { reason: `the part moves whole in ${whole} ways, not ${RIGID_COUNT}` });

  let { points, readings, parts } = surveyPart(p, o.part, mesh);
  let all: Mode[] = frequencies.map((hz, k) => {
    let moved = shapes[k];
    let along = (reading: Reading, axis: number) => Number((readAt(reading, n => moved.get(n + 1)![axis]) / ROOT_KG_PER_TONNE).toPrecision(5));
    return { hz: k < RIGID_COUNT ? 0 : hz, shape: readings.map(r => (square ? along(r, 2) : [along(r, 0), along(r, 1), along(r, 2)])) };
  });
  // held nowhere, the part also answers a push by moving whole, so its response needs these six too
  let rigid = all.slice(0, RIGID_COUNT), modes = all.slice(RIGID_COUNT);
  // the pictures a design is traced over say nothing here, and can outweigh the rest
  let { referenceImages: _, ...drawn } = design;
  let result = { ...about, ccx, options: o, paramsHash: hashParams(p), warnings, parts, points: points.map(q => q.map(v => Number(v.toFixed(3)))), rigid, modes, design: drawn };
  let texts: [string, string][] = [[`${name}.json`, JSON.stringify(result)]];
  if (square) texts.push([`${name}.svg`, buildShapesSvg(design, o, points, modes, POINT_SPACING)]);
  if (o.part === 'instrument') texts.push([`${name}.svg`, buildInstrumentSvg(design, points, parts!, modes, POINT_SPACING)]);
  let [file, picture] = writeOutput(out, texts);
  return { failures, nodes: mesh.nodes.length, frequencies: modes.map(m => m.hz), warnings, files: { modes: file, ...(picture && { shapes: picture }) } };
}
