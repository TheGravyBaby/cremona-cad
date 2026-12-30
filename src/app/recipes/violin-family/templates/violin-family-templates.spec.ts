// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { CORPUS_TEMPLATES, isLocSourced, shortName, thumbnailHref } from './corpus';
import { VIOLIN_FAMILY_PANEL_IDS, VIOLIN_FAMILY_RECIPE_NAME } from '../violin-family-types';
import { APP_VERSION, compareVersions } from '../../../models/types';
import { solveMainBouts } from '../panels/main-bouts-panel/main-bouts-panel';
import { solveCorners } from '../panels/corners-panel/corners-panel';
import { solvePlateContour } from '../panels/plate-contour-panel/plate-contour-panel';
import { solveFluting } from '../panels/fluting-panel/fluting-panel';
import { solveFholeContours } from '../panels/fhole-contours-panel/fhole-contours-panel';
import { solveLongArching } from '../panels/long-arching-panel/long-arching-panel';
import { solveCrossArching } from '../panels/cross-arching-panel/cross-arching-panel';
import { solveNeck } from '../panels/neck-panel/neck-panel';
import { solveStringSetup } from '../panels/string-setup-panel/string-setup-panel';
import { solveScroll } from '../panels/pegbox-panel/pegbox-panel';
import { solveScrollWidths } from '../panels/scroll-widths-panel/scroll-widths-panel';
import { buildSchematicPages } from '../panels/export-panel/export-panel';

// the served set, and the only spec that reads it: a file here is re-saved from the app whenever an
// instrument is retraced, so anything else would pin work that touched nothing near it
describe('CORPUS_TEMPLATES', () => {
  it('are Violin Family recipes, each distinguishable by key', () => {
    expect(CORPUS_TEMPLATES.length).toBeGreaterThan(0);
    for (const t of CORPUS_TEMPLATES) {
      expect(t.recipeName, t.key).toBe(VIOLIN_FAMILY_RECIPE_NAME);
      expect(compareVersions(t.version, APP_VERSION), `${t.key} is from a later release`).toBeLessThanOrEqual(0);
    }
    const keys = CORPUS_TEMPLATES.map(t => t.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.every(k => k.length > 0)).toBe(true);
  });

  it('go by a short name of their own, apart from the CLI\'s `blank`', () => {
    const names = ['blank', ...CORPUS_TEMPLATES.map(shortName)];
    expect(new Set(names).size).toBe(names.length);
  });

  it('cite a record', () => {
    for (const t of CORPUS_TEMPLATES) expect(t.source, `${t.key} source`).toBeTruthy();
  });

  // a mistyped or retired panel id means the image is never drawn, silently
  it('scope every reference image to panels that exist', () => {
    const valid = new Set<string>(VIOLIN_FAMILY_PANEL_IDS);
    const bad = CORPUS_TEMPLATES.flatMap(t =>
      (t.referenceImages ?? []).flatMap(img =>
        (img.scope ? 'only' in img.scope ? img.scope.only : img.scope.except : [])
          .filter(id => !valid.has(id)).map(id => `${t.key}: ${id}`)));
    expect(bad).toEqual([]);
  });

  it('solve at every stage they carry, with nothing left unsolved', () => {
    for (const t of CORPUS_TEMPLATES) {
      const p = t.params;
      type Stage = [string, { failures: { message: string }[] } | null];
      const stages: Stage[] = [
        ['main bouts', solveMainBouts(p)],
        ['corners', solveCorners(p)],
        ['plate contour', solvePlateContour(p)],
      ];
      if (p.fluting) stages.push(['fluting', solveFluting(p)]);
      if (p.fHoleContours) stages.push(['f-hole contours', solveFholeContours(p)]);
      const long = solveLongArching(p), cross = solveCrossArching(p);
      if (p.arching) stages.push(['long arching', long], ['cross arching', cross]);
      if (p.neck) stages.push(['neck', solveNeck(p)]);
      if (p.stringSetup) stages.push(['string setup', solveStringSetup(p)]);
      if (p.scroll) stages.push(['scroll', solveScroll(p)], ['scroll widths', solveScrollWidths(p)]);
      const failed = stages.flatMap(([name, solve]) =>
        solve ? solve.failures.map(f => `${t.key} ${name}: ${f.message}`) : [`${t.key} ${name}: no solve`]);
      expect(failed).toEqual([]);
      if (p.arching) expect([...long!.kinks, ...cross!.kinks], t.key).toEqual([]);
      if (p.stringSetup) expect(solveStringSetup(p)!.lowNut, t.key).toBeNull();
    }
    // cross arching every template takes a few seconds; the default 5 s flakes under a full run
  }, 20000);

  it('have a schematic page for each stage they carry, and no other', () => {
    for (const t of CORPUS_TEMPLATES) {
      const p = t.params;
      const expected = ['body', ...(p.arching ? ['arching'] : []), ...(p.fHoleContours ? ['fHoles'] : []), ...(p.neck ? ['neck'] : []), ...(p.scroll ? ['head'] : [])];
      expect(buildSchematicPages(p).map(page => page.name), t.key).toEqual(expected);
    }
  });
});
