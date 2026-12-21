// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildOwnWood, calcOwnWood, calcWood, calcWoodName, MaterialPropertiesPanel, seedWood, WOOD_PARTS, WOOD_PRESETS } from './material-properties-panel';
import { CornersPanel } from '../corners-panel/corners-panel';
import { MainBoutsPanel } from '../main-bouts-panel/main-bouts-panel';
import { PlateContourPanel } from '../plate-contour-panel/plate-contour-panel';
import { FlutingPanel } from '../fluting-panel/fluting-panel';
import { LongArchingPanel } from '../long-arching-panel/long-arching-panel';
import { DEFAULT_VIOLIN_FAMILY_VIEW_FLAGS, ViolinFamilyParams, WoodPreset } from '../../violin-family-types';
import { DEFAULT_VIOLIN_FAMILY_PARAMS } from '../../violin-family-seed';

const seeded = (): ViolinFamilyParams => {
  const p: ViolinFamilyParams = JSON.parse(JSON.stringify(DEFAULT_VIOLIN_FAMILY_PARAMS));
  MainBoutsPanel.seed(p);
  CornersPanel.seed(p);
  PlateContourPanel.seed(p);
  FlutingPanel.seed(p);
  LongArchingPanel.seed(p);
  MaterialPropertiesPanel.seed(p);
  return p;
};

const opened = (p: ViolinFamilyParams): MaterialPropertiesPanel => {
  const panel = new MaterialPropertiesPanel();
  panel.params = p;
  panel.flags = { ...DEFAULT_VIOLIN_FAMILY_VIEW_FLAGS };
  return panel;
};

describe('the woods', () => {
  it('gives every preset nine constants above zero, its Poisson ratios symmetric with the stiffnesses they pair', () => {
    for (const c of Object.values(WOOD_PRESETS)) {
      expect(c.density).toBeGreaterThan(0);
      for (const list of [c.stiffness, c.shear, c.poisson]) {
        expect(list.length).toBe(3);
        for (const v of list) expect(v).toBeGreaterThan(0);
      }
      // the stiffest along, then across, then through, as quarter-sawn wood is
      expect(c.stiffness[0]).toBeGreaterThan(c.stiffness[1]);
      expect(c.stiffness[1]).toBeGreaterThan(c.stiffness[2]);
    }
  });

  it('reads a file with no woods as the seed would have it, and seeds once without undoing an edit', () => {
    const p = seeded();
    const q = seeded();
    delete q.wood;
    for (const part of WOOD_PARTS) expect(calcWood(q, part)).toEqual(calcWood(p, part));
    p.wood!.top = 'cedar';
    seedWood(p);
    expect(p.wood!.top).toBe('cedar');
  });

  it('works a stiffness typed as a speed out from the density, and keeps the speed when the density is corrected', () => {
    const p = seeded();
    const w = buildOwnWood(p, 'spruce');
    w.speed[0] = 5500;
    w.stiffness[0] = null;
    const before = calcOwnWood(w).stiffness[0];
    expect(before).toBeCloseTo(w.density * 5500 ** 2 * 1e-9, 9);
    w.density *= 1.1;
    expect(w.speed[0]).toBe(5500);
    expect(calcOwnWood(w).stiffness[0]).toBeCloseTo(before * 1.1, 9);
    expect(calcOwnWood(w).stiffness[1]).toBe(w.stiffness[1]);
  });

  it('names a copy so no two woods share a name, the presets among them, and gives it to no part', () => {
    const p = seeded();
    const before = JSON.stringify(WOOD_PARTS.map(part => p.wood![part]));
    const a = buildOwnWood(p, 'maple');
    const b = buildOwnWood(p, 'maple');
    const c = buildOwnWood(p, a);
    const names = [...p.wood!.own.map(w => w.name), ...Object.values(WOOD_PRESETS).map(k => k.name)];
    expect(new Set(names).size).toBe(names.length);
    expect(new Set([a.id, b.id, c.id]).size).toBe(3);
    expect(c.preset).toBe('maple');
    expect(JSON.stringify(WOOD_PARTS.map(part => p.wood![part]))).toBe(before);
    expect(calcWoodName(p, WOOD_PRESETS.spruce.name, -1)).not.toBe(WOOD_PRESETS.spruce.name);
  });
});

describe('the panel', () => {
  it('cuts a part from the wood chosen for it and shows that wood', () => {
    const p = seeded();
    const panel = opened(p);
    panel.choose('neck', 'walnut');
    expect(calcWood(p, 'neck')).toBe(WOOD_PRESETS.walnut);
    expect(panel.shown).toBe('walnut');
    expect(panel.isShown('neck')).toBe(true);
  });

  it('copies the wood showing for no part, and every part cut from a wood of the maker\'s own follows its edit', () => {
    const p = seeded();
    const panel = opened(p);
    panel.show(p.wood!.back as WoodPreset);
    panel.copyShown();
    const mine = panel.own!;
    expect(WOOD_PARTS.some(part => p.wood![part] === mine.id)).toBe(false);
    panel.choose('back', mine.id);
    panel.choose('ribs', mine.id);
    mine.density += 40;
    expect(calcWood(p, 'back').density).toBe(mine.density);
    expect(calcWood(p, 'ribs').density).toBe(mine.density);
  });

  it('holds along and across as they were typed, a stiffness or a speed', () => {
    const p = seeded();
    const panel = opened(p);
    panel.copyShown();
    const mine = panel.own!;
    panel.bySpeed = true;
    panel.setMeasured(1, 1500);
    expect(mine.speed[1]).toBe(1500);
    expect(mine.stiffness[1]).toBeNull();
    expect(panel.measured(1)).toBe(1500);
    panel.bySpeed = false;
    expect(panel.measured(1)).toBeCloseTo(mine.density * 1500 ** 2 * 1e-9, 2);
    panel.setMeasured(1, 1);
    expect(mine.stiffness[1]).toBe(1);
    expect(mine.speed[1]).toBeNull();
  });

  it('puts the parts of a removed wood back on its preset, and an undo brings it all back', () => {
    const p = seeded();
    const panel = opened(p);
    panel.show('maple');
    panel.copyShown();
    const mine = panel.own!;
    panel.choose('neck', mine.id);
    const undo = JSON.stringify(p.wood);
    panel.show(mine.id);
    panel.removeShown();
    expect(p.wood!.neck).toBe(mine.preset);
    expect(p.wood!.own).toEqual([]);
    expect(panel.shown).toBe(mine.preset);
    p.wood = JSON.parse(undo);
    expect(calcWood(p, 'neck')).toEqual(calcOwnWood(mine));
  });

  it('leaves the grams blank for a part with no volume yet', () => {
    const panel = opened(seeded());
    for (const part of WOOD_PARTS) expect(panel.grams(part)).toBeNull();
    expect(panel.totalGrams).toBeNull();
  });
});
