// A part as a CalculiX deck, built and named as the 3D Export panel builds and names it, and the
// sidecar that lets a caller read the results back without the app: each deck node's plan and
// mid-surface position, the plate's outline and joint, the options, and where the design came from.

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CliError } from './design';
import { ViolinFamilyParams } from '../src/app/recipes/violin-family/violin-family-types';
import { FemSolve } from '../src/app/recipes/violin-family/violin-family-solves';
import { polylineCrossingsAtY } from '../src/app/helpers/math/vibeMath';
import { Pt } from '../src/app/models/types';
import { solvedCrossArching } from '../src/app/recipes/violin-family/panels/cross-arching-panel/cross-arching-panel';
import {
  buildFemDeck, buildGarlandDeck, buildNeckDeck, buildViolinDeck, calcSeedStep, solvedFem, solvedFemGarland, solvedFemNeck, solvedFemViolin,
} from '../src/app/recipes/violin-family/panels/export-3d-panel/export-3d-panel';

export const MESH_PARTS = ['top', 'back', 'garland', 'neck', 'violin'] as const;
export type MeshPart = typeof MESH_PARTS[number];

export interface MeshOptions {
  part: MeshPart;
  step: number;
  modes: number;
  bar: boolean;
  post: boolean;
}

// the panel's defaults: its seed step, twelve modes, the bar and the post in where they are drafted
export function readMeshOptions(p: ViolinFamilyParams, word: string | undefined, flags: Record<string, string | boolean>): MeshOptions {
  if (!word) throw new CliError('needsPart');
  if (!(MESH_PARTS as readonly string[]).includes(word)) throw new CliError('noSuchPart', { part: word });
  let part = word as MeshPart;
  let number = (flag: string, fallback: number, whole: boolean): number => {
    let given = flags[flag];
    if (given === undefined) return fallback;
    let n = Number(given);
    if (typeof given !== 'string' || !Number.isFinite(n) || n <= 0 || (whole && !Number.isInteger(n))) throw new CliError('badOption', { flag: `--${flag}`, value: given });
    return n;
  };
  return {
    part,
    step: number('step', calcSeedStep(p), false),
    modes: number('modes', 12, true),
    bar: flags['bar'] !== false && !!p.bassBar && (part === 'top' || part === 'violin'),
    post: flags['post'] !== false && !!p.stringSetup && part === 'violin',
  };
}

type Built = { nodes: { x: number; y: number; z: number }[]; failures: { message: string; unsolved: readonly string[] }[] };

// the panel offers a mesh once the plates are graduated, and the neck's and the whole violin's once
// the neck, scroll and string setup are drafted
function buildMesh(p: ViolinFamilyParams, o: MeshOptions): { mesh: Built; deck: (name: string) => string } {
  if (!p.graduation) throw new CliError('needsGraduation');
  if ((o.part === 'neck' || o.part === 'violin') && !(p.neck && p.scroll && p.stringSetup)) throw new CliError('needsNeck', { part: o.part });
  if (o.part === 'top' || o.part === 'back') {
    let mesh = solvedFem(p, { plate: o.part, step: o.step, bar: o.bar })!;
    return { mesh, deck: name => buildFemDeck(p, mesh, o.modes, name) };
  }
  if (o.part === 'garland') {
    let mesh = solvedFemGarland(p, o.step)!;
    return { mesh, deck: name => buildGarlandDeck(p, mesh, o.modes, name) };
  }
  if (o.part === 'neck') {
    let mesh = solvedFemNeck(p, o.step)!;
    return { mesh, deck: name => buildNeckDeck(p, mesh, o.modes, name) };
  }
  let mesh = solvedFemViolin(p, o.step, o.bar, o.post)!;
  return { mesh, deck: name => buildViolinDeck(p, mesh, o.modes, name) };
}

export function hashParams(p: unknown): string {
  return createHash('sha256').update(JSON.stringify(p)).digest('hex');
}

// writes `<part>.inp` and `<part>.json` into `dir`, or nothing when the mesh has failures; the
// sidecar takes the deck's name, as CalculiX names its `.dat` and `.frd`, so parts share a folder
export function writeMesh(p: ViolinFamilyParams, fileName: string, o: MeshOptions, dir: string, about: Record<string, unknown>) {
  let { mesh, deck } = buildMesh(p, o);
  let failures = mesh.failures.map(f => ({ stage: 'mesh', message: f.message, unsolved: [...f.unsolved] }));
  if (failures.length) return { failures, nodes: mesh.nodes.length, files: null };
  // the panel names its deck after the design, as the file was saved
  let text = deck(fileName.trim() || 'violin-family');
  let plate = o.part === 'top' || o.part === 'back' ? (mesh as unknown as FemSolve) : null;
  let surface = plate ? solvedCrossArching(p)?.[plate.plate] : null;
  let outline = surface?.outline ?? null;
  // the joint is the centreline where the outline crosses it, found as crossings across x = 0
  let along = outline ? polylineCrossingsAtY(outline.map(q => new Pt(q.y, q.x)), 0) : [];
  let sidecar = {
    ...about,
    options: o,
    paramsHash: hashParams(p),
    nodes: {
      plan: mesh.nodes.map((_, i) => (plate && i < plate.plan.length ? [plate.plan[i].x, plate.plan[i].y] : null)),
      surface: mesh.nodes.map(n => [n.x, n.y, n.z]),
    },
    outline: outline?.map(q => [q.x, q.y]) ?? null,
    joint: along.length ? [[0, Math.min(...along)], [0, Math.max(...along)]] : null,
  };
  mkdirSync(dir, { recursive: true });
  let deckFile = join(dir, `${o.part}.inp`);
  let sidecarFile = join(dir, `${o.part}.json`);
  writeFileSync(deckFile, text);
  writeFileSync(sidecarFile, JSON.stringify(sidecar));
  return { failures, nodes: mesh.nodes.length, files: { deck: deckFile, sidecar: sidecarFile } };
}
