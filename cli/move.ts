// The f-holes moved, turned or scaled whole, as the placement panel's Follow Stem does it: read
// off the flags, made on the design given, and told as what moved. A side moved by itself is first
// split from the other, which the reply names apart, so its changes hold only the moves.

import { Change, diffParams } from './change';
import { CliError } from './design';
import { FholeMove, moveFhole } from '../src/app/recipes/violin-family/panels/fhole-placement-panel/fhole-placement-panel';
import { isMirrored, setMirrored } from '../src/app/recipes/violin-family/violin-family-sides';
import { ViolinFamilyParams } from '../src/app/recipes/violin-family/violin-family-types';

export interface MoveOptions {
  side: 'mirror' | 'left' | 'right';
  by: FholeMove;
}

export function readMove(part: string | undefined, flags: Record<string, string | boolean>): MoveOptions {
  if (part !== 'fholes') throw new CliError('noSuchMove', { part: part ?? null });
  let side = flags['side'] ?? 'mirror';
  if (flags['side'] !== undefined && side !== 'left' && side !== 'right') throw new CliError('badSide', { side });
  let by: FholeMove = { x: 0, y: 0, turn: 0 };
  for (let key of ['x', 'y', 'turn'] as const) {
    if (flags[key] === undefined) continue;
    by[key] = Number(flags[key]);
    if (!Number.isFinite(by[key])) throw new CliError('badMove', { flag: `--${key}`, value: flags[key] });
  }
  if (flags['scale'] !== undefined) {
    by.scale = Number(flags['scale']);
    if (!(by.scale > 0 && Number.isFinite(by.scale))) throw new CliError('badScale', { value: flags['scale'] });
  }
  if (!by.x && !by.y && !by.turn && (by.scale ?? 1) === 1) throw new CliError('needsMove');
  return { side: side as MoveOptions['side'], by };
}

// moves the design's own params; `split` is whether this set the sides apart
export function applyMove(p: ViolinFamilyParams, { side, by }: MoveOptions): { split: boolean; changes: Change[] } {
  if (!p.fHoles) throw new CliError('noFholes');
  let before = structuredClone(p);
  moveFhole(p, side, by);
  let split = isMirrored(before) && !isMirrored(p);
  if (split) {
    delete before.left;
    setMirrored(before, false);
  }
  return { split, changes: diffParams(before, p) };
}
