// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { solveMainBouts } from '../panels/main-bouts-panel/main-bouts-panel';
import { solveCorners } from '../panels/corners-panel/corners-panel';
import { solvePlateContour } from '../panels/plate-contour-panel/plate-contour-panel';
import { solveFholeContours } from '../panels/fhole-contours-panel/fhole-contours-panel';
import { solveLongArching } from '../panels/long-arching-panel/long-arching-panel';
import { solveMould } from '../panels/mould-panel/mould-panel';
import { solveNeck } from '../panels/neck-panel/neck-panel';
import { solveStringSetup } from '../panels/string-setup-panel/string-setup-panel';
import { VIOLIN_FAMILY_PANEL_IDS } from '../violin-family-types';
import { normalizeViolinFamilyRecipe, recipeFormat } from './violin-family-normalizer';
import amati from './fixtures/0.9.0/amati-violin-brookings-2022560097.json';
import amati0902 from './fixtures/0.9.0.2/amati-violin-brookings-2022560097.json';
import amati0903 from './fixtures/0.9.0.3/amati-violin-brookings-2022560097.json';
import { Arc } from '../../../models/types';
import { angleOnDrawnArc, pointOnCircle, TURN } from '../../../helpers/math/simpleGeometry';
import { setMirrored } from '../violin-family-sides';
import { solveFluting } from '../panels/fluting-panel/fluting-panel';

// A file as 0.9.0 wrote it: that release's served Amati. The Ceruti files have their own spec
const file090 = (): any => JSON.parse(JSON.stringify(amati));
// A file as 0.9.0.2 wrote it: the Amati that release served, under the version it stamped on a save
const file0902 = (): any => JSON.parse(JSON.stringify(amati0902));
// A file as 0.9.0.3 wrote it: the Amati that release served, under the version it stamped on a save
const file0903 = (): any => JSON.parse(JSON.stringify(amati0903));

describe('a 0.9.0 file', () => {
  it('is recognised by its version, and solves at every stage the release changed', () => {
    expect(recipeFormat(amati)).toBe('0.9.0');
    const p = normalizeViolinFamilyRecipe(file090())!.params;
    for (const solve of [solveMainBouts, solveCorners, solvePlateContour, solveFholeContours, solveLongArching, solveMould, solveNeck, solveStringSetup]) {
      expect(solve(p)!.failures.map(f => f.message), solve.name).toEqual([]);
    }
  });

  it('keeps the join arcs it drew, on the bouts and level, and nothing of them on the corners', () => {
    const p = normalizeViolinFamilyRecipe(file090())!.params;
    expect(p.bouts).toMatchObject({ U2R: amati.params.corners.U2R, L2R: amati.params.corners.L2R, UJoinY: 0, LJoinY: 0 });
    for (const key of ['U2R', 'L2R', 'U2Y', 'L2Y']) expect(p.corners).not.toHaveProperty(key);
  });

  it('seeds the join arcs where the file stopped before the corners', () => {
    const file = file090();
    for (const stage of Object.keys(file.params)) if (!['body', 'bouts'].includes(stage)) delete file.params[stage];
    const p = normalizeViolinFamilyRecipe(file)!.params;
    expect(solveMainBouts(p)!.failures).toEqual([]);
  });

  it('turns the clamp box toggle into the choice it stood for', () => {
    const on = normalizeViolinFamilyRecipe(file090())!.params.mould!;
    expect(on.clampBox).toBe('windows');
    expect(on.windowInset).toBeGreaterThan(Math.max(on.neckBlock.height, on.endBlock.height));
    const off = file090();
    off.params.mould.clampBox = false;
    expect(normalizeViolinFamilyRecipe(off)!.params.mould!.clampBox).toBe('none');
  });

  it('shows on Main Bouts what was listed for the Center Bout, and leaves no scope naming a panel that is gone', () => {
    const file = file090();
    const img = (id: string, scope?: object) => ({ id, href: `/${id}.png`, x: 0, y: 0, width: 1, height: 1, scope });
    file.referenceImages = [
      img('only center', { only: ['centerBout'] }),
      img('both', { only: ['mainBouts', 'centerBout', 'corners'] }),
      img('off center', { except: ['centerBout'] }),
      img('off both', { except: ['centerBout', 'mainBouts'] }),
      img('elsewhere', { only: ['neck'] }),
    ];
    file.toolboxState = { layers: [{ id: 'l', name: 'L', scope: { only: ['centerBout'] } }], shapes: [] };
    const d = normalizeViolinFamilyRecipe(file)!;
    expect(Object.fromEntries(d.referenceImages!.map(i => [i.id, i.scope]))).toEqual({
      'only center': { only: ['mainBouts'] },
      both: { only: ['mainBouts', 'corners'] },
      'off center': undefined,
      'off both': { except: ['mainBouts'] },
      elsewhere: { only: ['neck'] },
    });
    expect((d.toolboxState as any).layers[0].scope).toEqual({ only: ['mainBouts'] });
    const named = [...d.referenceImages!, ...(d.toolboxState as any).layers].flatMap(i => i.scope?.only ?? i.scope?.except ?? []);
    for (const id of named) expect(VIOLIN_FAMILY_PANEL_IDS).toContain(id);
  });

  it('is left alone once it is in this release\'s shape, whatever version it says', () => {
    const once = normalizeViolinFamilyRecipe(file090())!;
    once.params.stringSetup!.bridgeWidth += 3;
    once.params.mould!.clampBox = 'holes';
    once.params.bouts!.UJoinY = 4;
    const twice = normalizeViolinFamilyRecipe(JSON.parse(JSON.stringify(once)))!;
    expect(twice).toEqual(JSON.parse(JSON.stringify(once)));
  });

  it('is not written on by the step', () => {
    const file = file090();
    normalizeViolinFamilyRecipe(file);
    expect(file).toEqual(file090());
  });
});

describe('a 0.9.0.2 file', () => {
  it('is recognised by its version, and its channels solve', () => {
    expect(recipeFormat(amati0902)).toBe('0.9.0.1');
    const p = normalizeViolinFamilyRecipe(file0902())!.params;
    expect(solveFluting(p)!.failures.map(f => f.message)).toEqual([]);
    expect(p.fluting).not.toHaveProperty('cornerGouge');
  });

  it('keeps one width all the way round a channel whose C bout toggle was off', () => {
    const file = file0902();
    file.params.fluting.top.useCBoutGouge = false;
    const { top, back } = normalizeViolinFamilyRecipe(file)!.params.fluting!;
    expect(top.cBoutWidth).toBe(top.width);
    expect(back.cBoutWidth).toBe(file.params.fluting.back.cBoutWidth);
    expect(top).not.toHaveProperty('useCBoutGouge');
    expect(back).not.toHaveProperty('useCBoutGouge');
  });

  it('takes 0 for every takeoff it has no number for, and keeps the ones it has', () => {
    const file = file0902();
    file.params.fluting.takeoff = { upperBout: null, upperCBout: 4 };
    expect(normalizeViolinFamilyRecipe(file)!.params.fluting!.takeoff).toEqual({ upperBout: 0, upperCBout: 4, lowerBout: 0, lowerCBout: 0 });
  });

  it('is left alone once it is in this release\'s shape', () => {
    const once = normalizeViolinFamilyRecipe(file0902())!;
    once.params.fluting!.takeoff.lowerBout = -2;
    expect(normalizeViolinFamilyRecipe(JSON.parse(JSON.stringify(once)))).toEqual(JSON.parse(JSON.stringify(once)));
  });

  it('is not written on by the step', () => {
    const file = file0902();
    normalizeViolinFamilyRecipe(file);
    expect(file).toEqual(file0902());
  });
});

describe('a 0.9.0.3 file', () => {
  // how far one end's drawn arcs reach up or down the page, which is what its rise used to say
  const levelReach = (arcs: (Arc | null)[], up: 1 | -1): number => Math.max(...arcs.filter((a): a is Arc => !!a).flatMap(a => [
    up * pointOnCircle(a, a.start).y,
    up * pointOnCircle(a, a.end).y,
    ...(angleOnDrawnArc(a, up * TURN.quarter) ? [up * a.y + a.r] : []),
  ]));

  it('is recognised by its version, and keeps each hole as tall on the page as it was drawn', () => {
    expect(recipeFormat(amati0903)).toBe('0.9.0.3');
    const { UEye, LEye, URise, LRise } = amati0903.params.fHoles;
    for (const doubled of [false, true]) {
      const file = file0903();
      // a tighter second arm that takes over before the top, so the peak is its own
      if (doubled) Object.assign(file.params.fHoleContours, { U1End: 110, U2Sweep: 5, U21DoubleArc: true });
      const p = normalizeViolinFamilyRecipe(file)!.params;
      const s = solveFholeContours(p)!;
      expect(s.failures).toEqual([]);
      expect(levelReach([s.U1, s.U2, s.U21], 1)).toBeCloseTo(UEye.y + UEye.r + URise, 1);
      expect(levelReach([s.L1, s.L2, s.L21], -1)).toBeCloseTo(-(LEye.y - LEye.r - LRise), 1);
      expect(p.fHoles!.URise).toBeLessThan(URise);
    }
  });

  it('converts a split left by its own values', () => {
    const file = file0903();
    setMirrored(file.params, 'fHoles', false);
    const p = normalizeViolinFamilyRecipe(file)!.params;
    expect(p.left!.fHoles!.URise).toBe(p.fHoles!.URise);
    expect(p.left!.fHoles!.LRise).toBe(p.fHoles!.LRise);
  });

  it('keeps the rises as typed where no contours were drawn from them', () => {
    const file = file0903();
    delete file.params.fHoleContours;
    expect(normalizeViolinFamilyRecipe(file)!.params.fHoles).toEqual(amati0903.params.fHoles);
  });

  it('is converted once, however often it is reopened', () => {
    const once = normalizeViolinFamilyRecipe(file0903())!;
    expect(recipeFormat(once)).toBe('0.9.0.4');
    expect(normalizeViolinFamilyRecipe(JSON.parse(JSON.stringify(once)))).toEqual(JSON.parse(JSON.stringify(once)));
  });

  it('is not written on by the step', () => {
    const file = file0903();
    normalizeViolinFamilyRecipe(file);
    expect(file).toEqual(file0903());
  });
});
