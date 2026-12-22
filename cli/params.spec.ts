// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { CliError, loadDesign, valueAtPath } from './design';
import { listAllowed } from './change';
import { readParamHelp } from './params';

const params = loadDesign('blank').params;
const stages = Object.keys(params).filter(k => k !== 'solved');

describe('the help on a param', () => {
  it('reads as full sentences, with every mark closed', () => {
    for (const { path, means } of stages.flatMap(readParamHelp)) {
      expect(means, path).toMatch(/^[A-Z`].*\.$/);
      expect(means.split('`').length % 2, path).toBe(1);
    }
  });

  it('gives each param a path that get and set take, once an item is named', () => {
    for (const { path } of stages.flatMap(readParamHelp)) {
      // the blank has none of these: no viol neck, no stations, no wood of the maker's own
      if (/\.viol\.|neckPurflingRadius|stations|wood\.own|peakRow|cross\.points|long\.points/.test(path)) continue;
      expect(() => valueAtPath(params, path.replace(/\[\]/g, '[0]')), path).not.toThrow();
    }
  });

  it('names one item of an array, or all of them, by the same words', () => {
    const [one] = readParamHelp('bassBar.points[2].h');
    const [all] = readParamHelp('bassBar.points[].h');
    expect(one).toEqual({ ...all, path: 'bassBar.points[2].h' });
    expect(readParamHelp('bassBar.points').map(l => l.path)).toContain('bassBar.points[].h');
    expect(readParamHelp('bassBar.points[2]').map(l => l.path)).toContain('bassBar.points[2].h');
  });

  it('knows every param that picks from a list of words', () => {
    const helped = new Set(stages.flatMap(readParamHelp).map(l => l.path));
    for (const path of listAllowed().keys()) expect(helped).toContain(path);
  });

  it('refuses a name that is no param', () => {
    for (const path of ['frob', 'bassBar.frob', 'bassBar.width.frob', 'solved', 'bassBar.points.each', 'toString']) {
      expect(() => readParamHelp(path), path).toThrow(CliError);
    }
  });
});
