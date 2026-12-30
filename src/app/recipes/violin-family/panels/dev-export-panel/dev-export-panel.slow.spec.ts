// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { planExport } from './dev-export-panel';
import { DEFAULT_SETTINGS, EXPORTS, TOOLS } from './dev-export-shop';
import { cutPlan, jobNotes } from './dev-export-toolpaths';
import { ThemeService } from '../../../../theme/theme.service';
import { bitFor, seeded } from './dev-export-spec-seeds';

describe('the exports on offer, as fine as the file', () => {
  const p = seeded();
  const pal = ThemeService.getPalette('classicCremona');
  const flags = {} as any;
  const feeds = TOOLS[0].feeds.soft!;

  it('plan every export the dropdown lists as finely as for the file, and say how long the cut is', () => {
    for (const { id } of EXPORTS) {
      const plan = planExport(p, { ...DEFAULT_SETTINGS, job: id }, bitFor(id, p), pal, flags, true);
      expect(plan, id).not.toBeNull();
      expect(plan!.toolpaths.failures, id).toEqual([]);
      expect(plan!.toolpaths.paths.length + plan!.toolpaths.surfaces.length).toBeGreaterThan(0);
      expect(plan!.layers.length).toBeGreaterThan(0);
      expect(cutPlan(plan!.toolpaths, feeds).metres, id).toBeGreaterThan(0);
      expect(jobNotes(plan!.toolpaths, feeds).join('\n'), id).toMatch(/^Z-?[\d.]+ to Z-?[\d.]+ in \d+ pass/m);
    }
  }, 30000);
});
