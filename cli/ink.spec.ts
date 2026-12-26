// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { loadDesign } from './design';
import { paintParams } from './ink';

const p = loadDesign('blank').params;

describe('a value as the terminal shows it', () => {
  it('stands alone and exact when it is one value', () => {
    expect(paintParams(6.9999999999999964)).toEqual({ rows: ['6.9999999999999964'], shut: false });
    expect(paintParams('spruce').rows).toEqual(['spruce']);
    expect(paintParams([]).rows).toEqual(['none']);
  });

  it('gives a group a row to each thing in it, and says when more is shut inside', () => {
    const { rows, shut } = paintParams(p.bouts);
    expect(rows.map(r => r.split(' ')[0])).toEqual(Object.keys(p.bouts!));
    expect(shut).toBe(false);
    expect(paintParams(p).shut).toBe(true);
  });

  it('names an item of a list by the index its path takes', () => {
    expect(paintParams([{ t: 75, z: 11, mirror: false }]).rows).toEqual(['[0]  t 75  z 11  mirror false']);
    expect(paintParams({ stations: [{ y: 1 }] }).rows).toEqual(['stations  [0] …']);
  });
});
