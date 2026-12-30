// @vitest-environment node
import { solveCatenaryA } from './archMath';

describe('solveCatenaryA', () => {
  it('sags by the height asked for, from a nearly flat arch to one far taller than its span', () => {
    let L = 200;
    for (let H = 1e-4; H < 1e7; H *= 3) {
      let a = solveCatenaryA(H, L);
      expect(2 * a * Math.sinh(L / (4 * a)) ** 2 / H).toBeCloseTo(1, 9);
    }
  });
});
