// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { solvedFem } from './export-3d-panel';
import { seeded } from './export-3d-spec-seeds';

describe('the plate as shell elements, finely', () => {
  const p = seeded();

  // a fine mesh stands midside nodes on the channel's wall, where the plate is steepest
  it.each([['top', 3.5], ['top', 4], ['back', 4]] as const)('folds no element of the %s over at an element size of %s', (plate, size) => {
    expect(solvedFem(p, { plate, step: size, bar: true })!.failures).toEqual([]);
  }, 30000);
});
