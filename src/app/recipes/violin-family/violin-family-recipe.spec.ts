import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { ViolinFamily, VIEW_TOGGLE_GROUPS } from './violin-family-recipe';

// the bar takes a panel's toggles by name from one table: a key missing there leaves the panel
// asking for a button that never shows

const toggles = VIEW_TOGGLE_GROUPS.flat();
const keys = toggles.flatMap(toggle => toggle.all ? [toggle.key, toggle.all.key] : [toggle.key]);

describe('the view toggles', () => {
  let recipe: ViolinFamily;

  beforeEach(async () => {
    sessionStorage.clear();
    await TestBed.configureTestingModule({ imports: [ViolinFamily] }).compileComponents();
    recipe = TestBed.createComponent(ViolinFamily).componentInstance;
  });

  it('are each in the table once, with every one a panel asks for among them', () => {
    expect(new Set(keys).size).toBe(keys.length);
    for (const panel of recipe['panelOrder']) {
      for (const key of panel.toggles) expect(keys, `${panel.id} asks for ${key}`).toContain(key);
    }
  });

  it('keep one order on every panel', () => {
    for (const panel of recipe['panelOrder']) {
      recipe.openPanel = panel.id;
      const places = recipe.viewToggleGroups.flat().map(toggle => toggles.findIndex(t => t.key === toggle.key));
      expect(places).toEqual([...places].sort((a, b) => a - b));
    }
  });

  it('never leave All lit over its own stage switched off', () => {
    for (const { key, all } of toggles) {
      if (!all) continue;
      recipe.viewFlags[key] = false;
      recipe.viewFlags[all.key] = false;
      recipe.onRenderToggle(all.key);
      expect([recipe.viewFlags[key], recipe.viewFlags[all.key]]).toEqual([true, true]);
      recipe.onRenderToggle(key);
      expect([recipe.viewFlags[key], recipe.viewFlags[all.key]]).toEqual([false, false]);
    }
  });
});
