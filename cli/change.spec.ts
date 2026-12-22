// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import { applyAssignments, compareFailures, diffParams, parseAssignments } from './change';
import { CliError, loadDesign, valueAtPath } from './design';
import { ViolinFamilyParams } from '../src/app/recipes/violin-family/violin-family-types';

const code = (run: () => unknown) => {
  try {
    run();
  } catch (e) {
    return (e as CliError).code;
  }
  return null;
};

let params: ViolinFamilyParams;
beforeAll(() => {
  params = loadDesign('blank').params;
});

describe('reading a change', () => {
  it('reads a value as JSON when it parses, and as a string when it does not', () => {
    const read = (word: string) => parseAssignments([word])[0].value;
    expect(read('a.b=15')).toBe(15);
    expect(read('a.b=-0.5')).toBe(-0.5);
    expect(read('a.b=true')).toBe(true);
    expect(read('a.b="15"')).toBe('15');
    expect(read('a.b=top')).toBe('top');
    expect(read('a.b=1e999')).toBe('1e999');
    expect(read('a.b=x=y')).toBe('x=y');
    expect(read('a.b={"k":[1,2]}')).toEqual({ k: [1, 2] });
  });

  it('refuses a word that is not a path and a value, and an empty set', () => {
    expect(code(() => parseAssignments(['body.width']))).toBe('badAssignment');
    expect(code(() => parseAssignments(['=3']))).toBe('badAssignment');
    expect(code(() => parseAssignments([]))).toBe('needsAssignment');
  });
});

describe('applying a change', () => {
  it('changes the paths named and leaves the params given alone', () => {
    const before = JSON.stringify(params);
    const { params: after, changes } = applyAssignments(params, parseAssignments(['body.width=1', 'arching.top.long.height=2']));
    expect(JSON.stringify(params)).toBe(before);
    expect(valueAtPath(after, 'body.width')).toBe(1);
    expect(changes.map(c => c.path)).toEqual(['body.width', 'arching.top.long.height']);
    expect(changes[0].from).toBe(params.body.width);
  });

  it('is exactly undone by setting each path back to its old value', () => {
    const { params: after, changes } = applyAssignments(params, parseAssignments(['body.width=1', 'arching.top.cross.points[0].x=3']));
    const back = applyAssignments(after, changes.map(c => ({ path: c.path, value: c.from }))).params;
    expect(JSON.stringify(back)).toBe(JSON.stringify(params));
  });

  it('refuses a path that is not there, and a change of type, with a code each', () => {
    expect(code(() => applyAssignments(params, parseAssignments(['body.nothing=1'])))).toBe('noSuchPath');
    expect(code(() => applyAssignments(params, parseAssignments(['body.width="wide"'])))).toBe('typeChange');
    expect(code(() => applyAssignments(params, parseAssignments(['body=3'])))).toBe('typeChange');
    expect(code(() => applyAssignments(params, parseAssignments(['__proto__.x=1'])))).toBe('noSuchPath');
  });

  it('refuses a word a param cannot take, set alone or inside an object, and takes each it can', () => {
    const set = (...words: string[]) => () => applyAssignments(params, parseAssignments(words));
    for (const word of ['arching.top.long.type=parabola', 'arching.back.cross.type=parabola', 'mould.clampBox=doors', 'scroll.style=roman', 'wood.top=pine', 'arching.top.long={"type":"parabola"}']) {
      expect(code(set(word)), word).toBe('badChoice');
    }
    for (const word of ['arching.top.long.type=spline', 'arching.back.cross.type=cycloid', 'mould.clampBox=none', 'scroll.style=kelly', 'wood.top=cedar']) expect(code(set(word)), word).toBe(null);
  });

  it('lets another change through a design that already holds such a word, and lets the word be mended', () => {
    const odd = structuredClone(params);
    (odd.arching!.top.long as { type: string }).type = 'parabola';
    expect(code(() => applyAssignments(odd, parseAssignments(['body.width=1'])))).toBe(null);
    expect(code(() => applyAssignments(odd, parseAssignments(['arching.top.long.type=spline'])))).toBe(null);
  });

  it('lands nothing when a later path is refused', () => {
    const before = JSON.stringify(params);
    expect(code(() => applyAssignments(params, parseAssignments(['body.width=1', 'body.nothing=2'])))).toBe('noSuchPath');
    expect(JSON.stringify(params)).toBe(before);
  });
});

describe('comparing designs', () => {
  it('finds exactly the paths that were set', () => {
    const { params: after, changes } = applyAssignments(params, parseAssignments(['body.width=1', 'arching.top.cross.points[0].x=3']));
    expect(diffParams(params, after).map(c => c.path).sort()).toEqual(changes.map(c => c.path).sort());
    expect(diffParams(params, params)).toEqual([]);
  });

  it('reports each side, and reverses when the sides swap', () => {
    const { params: after } = applyAssignments(params, parseAssignments(['body.width=1']));
    const [forward] = diffParams(params, after);
    const [reverse] = diffParams(after, params);
    expect(forward).toEqual({ path: 'body.width', from: params.body.width, to: 1 });
    expect([reverse.from, reverse.to]).toEqual([forward.to, forward.from]);
  });

  it('names failures raised and cleared by stage and message', () => {
    const f = (stage: string, message = 'm') => ({ stage, message, unsolved: [] });
    expect(compareFailures([f('a'), f('b')], [f('b'), f('c')])).toEqual({ raised: [f('c')], cleared: [f('a')] });
  });
});
