// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import { CliError, loadDesign } from './design';
import { applyMove, readMove } from './move';
import { leftSide } from '../src/app/recipes/violin-family/violin-family-sides';
import { ViolinFamilyParams, ViolinFamilyRecipe } from '../src/app/recipes/violin-family/violin-family-types';

const code = (run: () => unknown) => {
  try {
    run();
  } catch (e) {
    return (e as CliError).code;
  }
  return null;
};

let blank: ViolinFamilyRecipe;
beforeAll(() => {
  blank = loadDesign('blank');
});
const fresh = (): ViolinFamilyParams => structuredClone(blank).params;

describe('reading a move', () => {
  it('takes both sides unless one is named, and nothing for what is not said', () => {
    expect(readMove('fholes', { y: '-2' })).toEqual({ side: 'mirror', by: { x: 0, y: -2, turn: 0 } });
    expect(readMove('fholes', { side: 'left', x: '1.5', turn: '3' })).toEqual({ side: 'left', by: { x: 1.5, y: 0, turn: 3 } });
  });

  it('refuses a part that does not move, a side there is none of, a word for a number, and no move at all', () => {
    expect(code(() => readMove(undefined, { x: '1' }))).toBe('noSuchMove');
    expect(code(() => readMove('neck', { x: '1' }))).toBe('noSuchMove');
    expect(code(() => readMove('fholes', { side: 'mirror', x: '1' }))).toBe('badSide');
    expect(code(() => readMove('fholes', { x: 'far' }))).toBe('badMove');
    expect(code(() => readMove('fholes', { side: 'left' }))).toBe('needsMove');
    expect(code(() => readMove('fholes', { x: '0' }))).toBe('needsMove');
  });
});

describe('making a move', () => {
  it('moves a mirrored pair without setting the sides apart', () => {
    const p = fresh();
    const { split, changes } = applyMove(p, readMove('fholes', { x: '1', turn: '2' }));
    expect(split).toEqual([]);
    expect(leftSide(p)).toBe(p);
    expect(changes.map(c => c.path)).toContain('fHoles.stem.angle');
    expect(changes.every(c => c.path.startsWith('fHole'))).toBe(true);
  });

  it('names the split apart from the changes, which hold only the side that moved', () => {
    const right = applyMove(fresh(), readMove('fholes', { side: 'right', y: '1', turn: '2' }));
    expect(right.split).toEqual(['fHoles', 'fHoleContours']);
    expect(right.changes.every(c => c.path.startsWith('fHole'))).toBe(true);

    const left = applyMove(fresh(), readMove('fholes', { side: 'left', y: '1' }));
    expect(left.split).toEqual(['fHoles']);
    expect(left.changes.map(c => c.path).sort()).toEqual(['left.fHoles.LEye.y', 'left.fHoles.UEye.y', 'left.fHoles.stem.center.y']);
  });

  it('refuses a design with no f-holes', () => {
    const p = fresh();
    delete p.fHoles;
    expect(code(() => applyMove(p, readMove('fholes', { x: '1' })))).toBe('noFholes');
  });
});
