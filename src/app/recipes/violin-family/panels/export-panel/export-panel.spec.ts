import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { describe, expect, it, vi } from 'vitest';
import { recordLayers } from '../../../../helpers/layer-recorder';
import { pathsBounds } from '../../../../helpers/math/pathMath';
import { dist } from '../../../../helpers/math/simpleGeometry';
import { expandMarks, fitView, formatHeight, formatMm, SheetMark, SheetPageSpec, SheetRow, SheetView } from '../../../../helpers/sheetDraft';
import { nightTheme } from '../../../../theme/theme-fixtures';
import { ThemeService } from '../../../../theme/theme.service';
import { setMirrored } from '../../violin-family-sides';
import { DEFAULT_VIOLIN_FAMILY_VIEW_FLAGS, RenderLayer, ViolinFamilyParams } from '../../violin-family-types';
import { DEFAULT_VIOLIN_FAMILY_PARAMS } from '../../violin-family-seed';
import { MainBoutsPanel } from '../main-bouts-panel/main-bouts-panel';
import { CornersPanel } from '../corners-panel/corners-panel';
import { PlateContourPanel } from '../plate-contour-panel/plate-contour-panel';
import { FlutingPanel } from '../fluting-panel/fluting-panel';
import { calcStemEdgePoints, FHolePlacementPanel, moveFhole } from '../fhole-placement-panel/fhole-placement-panel';
import { FHoleContoursPanel } from '../fhole-contours-panel/fhole-contours-panel';
import { LongArchingPanel } from '../long-arching-panel/long-arching-panel';
import { NeckPanel } from '../neck-panel/neck-panel';
import { calcScrollExtent, calcVoluteTurns, VolutePanel } from '../volute-panel/volute-panel';
import { solveStringSetup, StringSetupPanel } from '../string-setup-panel/string-setup-panel';
import { Export3dPanel } from '../export-3d-panel/export-3d-panel';
import { GraduationPanel, gridPoints } from '../graduation-panel/graduation-panel';
import { MouldPanel } from '../mould-panel/mould-panel';
import { solveScroll } from '../pegbox-panel/pegbox-panel';
import { buildScrollBackStrip, buildScrollCompassWalk, calcScrollWidthStations } from '../scroll-widths-panel/scroll-widths-panel';
import { calcBodyLandmarks, solveCrossArching, surfaceZAt } from '../cross-arching-panel/cross-arching-panel';
import {
  buildScaledDrawings, buildSchematic, buildSchematicPages, crossArchTemplates, ExportDocument, ExportPanel, ExportType, exportReady, exportSheet,
  SchematicPageName,
} from './export-panel';

// The last panel, and the one whose output leaves the app: a wrong path on a sheet is cut into wood.
// What matters here is that a sheet is offered only once the stages it is drawn from exist, that a
// sheet that can't be built writes nothing rather than an empty or broken file, and that every sheet
// lands inside the frame it is sized to.

const theme = nightTheme();

const PLAIN_EXPORTS = ['innerContour', 'topPlate', 'backPlate', 'mould', 'blocks'] as const;
const ARCHING_EXPORTS = ['crossArchTemplates', 'longArchTemplates'] as const;
const SCROLL_EXPORTS = ['scrollSide', 'scrollFrontView', 'scrollBackView', 'scrollBack', 'scrollCompass'] as const;

const blank = (): ViolinFamilyParams => JSON.parse(JSON.stringify(DEFAULT_VIOLIN_FAMILY_PARAMS));

// the rib outline drafted and nothing past it, as a blank instrument leaves it on reaching Export
const outlined = (): ViolinFamilyParams => {
  const p = blank();
  MainBoutsPanel.seed(p);
  CornersPanel.seed(p);
  return p;
};
const plated = (): ViolinFamilyParams => {
  const p = outlined();
  PlateContourPanel.seed(p);
  return p;
};
const holed = (): ViolinFamilyParams => {
  const p = plated();
  FlutingPanel.seed(p);
  FHolePlacementPanel.seed(p);
  FHoleContoursPanel.seed(p);
  return p;
};
const arched = (): ViolinFamilyParams => {
  const p = holed();
  LongArchingPanel.seed(p);
  return p;
};
const scrolled = (): ViolinFamilyParams => {
  const p = arched();
  NeckPanel.seed(p);
  VolutePanel.seed(p);
  return p;
};
const strung = (): ViolinFamilyParams => {
  const p = scrolled();
  StringSetupPanel.seed(p);
  return p;
};
const finished = (): ViolinFamilyParams => {
  const p = strung();
  MouldPanel.seed(p);
  return p;
};

function makePanel(p: ViolinFamilyParams, fileName = 'test-violin'): ExportPanel {
  ThemeService.useTheme(theme);
  const panel = new ExportPanel();
  panel.params = p;
  panel.fileName = fileName;
  return panel;
}

function previewed(panel: ExportPanel, type?: ExportType | ExportDocument): any[] {
  const emitted: any[] = [];
  panel.drawn.subscribe(layers => emitted.push(layers));
  if (type) panel.show(type);
  else panel.ngOnInit();
  return emitted;
}

// captures a download without navigating, returning the file's name and text
async function captured(run: () => void): Promise<{ name: string; text: string } | null> {
  let blob: Blob | undefined;
  let name = '';
  const create = vi.spyOn(URL, 'createObjectURL').mockImplementation((b: any) => { blob = b; return 'blob:test'; });
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    name = this.download;
  });
  try {
    run();
  } finally {
    create.mockRestore(); revoke.mockRestore(); click.mockRestore();
  }
  if (!blob) return null;
  const text = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob!);
  });
  return { name, text };
}

// the sheet without its size box, so the counts and bounds below are the content's
function parseSheet(text: string): Document {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  doc.getElementById('size-box')?.remove();
  return doc;
}
const sheetPaths = (doc: Document) => [...doc.querySelectorAll('path')].map(el => el.getAttribute('d')!);
const viewBox = (text: string) => text.match(/viewBox="([^"]+)"/)![1].split(' ').map(Number);
// the points a path's commands end on: the last pair of each, so an arc's radii and flags don't read as points
const endpoints = (d: string) => (d.replace(/Z/g, '').match(/[MLACQ][^MLACQ]*/g) ?? []).map(seg => {
  const n = seg.slice(1).trim().split(/[\s,]+/).map(Number);
  return { x: n[n.length - 2], y: n[n.length - 1] };
});

describe('the export panel on opening', () => {
  it('never writes to the params, previewing or downloading', async () => {
    const p = finished();
    const snapshot = JSON.stringify(p);
    const panel = makePanel(p);
    panel.ngOnInit();
    for (const type of [...PLAIN_EXPORTS, ...ARCHING_EXPORTS, 'fholeTemplate', 'neckTemplate', ...SCROLL_EXPORTS] as const) {
      panel.show(type);
      await captured(() => panel.download(type, 'svg'));
      await captured(() => panel.download(type, 'dxf'));
    }
    await captured(() => panel.downloadBundle('full'));
    expect(JSON.stringify(p)).toBe(snapshot);
    // every export rendered twice and bundled: about five seconds under the full suite's load
  }, 20000);

  it('previews the schematic on opening', () => {
    const panel = makePanel(plated());
    const emitted = previewed(panel);
    expect(panel.preview).toBe('schematic');
    expect(emitted).toHaveLength(1);
    expect(recordLayers(emitted[0]).elements.length).toBeGreaterThan(0);

    const bare = makePanel(outlined());
    previewed(bare);
    expect(bare.preview).toBe('schematic');
  });

  it('offers a bare outline its inner contour and nothing it would have to invent', () => {
    expect([...exportReady(outlined())]).toEqual(['innerContour']);
  });

  it('offers every sheet once every stage is reached', () => {
    const ready = exportReady(finished());
    for (const type of [...PLAIN_EXPORTS, ...ARCHING_EXPORTS, 'fholeTemplate', 'fholeTemplateArched', 'neckTemplate', ...SCROLL_EXPORTS] as const) {
      expect(ready.has(type), type).toBe(true);
    }
    expect(ready.has('fholeTemplateNoEyes')).toBe(false);
  });
});

describe('previewing a sheet', () => {
  it.each(ARCHING_EXPORTS)('%s draws the blanks, each labelled, once the plate is arched', type => {
    const drawn = recordLayers(previewed(makePanel(arched()), type)[0]);
    expect(drawn.paths.length).toBeGreaterThan(0);
    // an unlabelled sheet of templates is unusable: the blanks are only told apart by where they were cut
    expect(drawn.countByTag['text'] ?? 0).toBeGreaterThan(0);
  });

  it('develops the arched f-hole template over the top arch: the flat hole stretched, never shrunk, by less than the arch rises', () => {
    expect(exportSheet(holed(), 'fholeTemplateArched')).toBeNull();
    const hole = (p: ViolinFamilyParams, type: ExportType) => pathsBounds(exportSheet(p, type)!.paths.filter(path => path.laser === 'cut1').map(path => path.d));
    const flat = hole(arched(), 'fholeTemplate');
    const developed = hole(arched(), 'fholeTemplateArched');
    expect(developed.width).toBeGreaterThan(flat.width);
    expect(developed.height).toBeGreaterThan(flat.height);
    expect(developed.width - flat.width).toBeLessThan(5);
    expect(developed.height - flat.height).toBeLessThan(5);
    // on its own sheet like the flat one: centred, up from the blank's bottom margin
    expect(developed.minX + developed.maxX).toBeCloseTo(0, 6);
    expect(developed.minY).toBeGreaterThan(0);
  });

  it('falls back to the first sheet it can draw when asked for one whose stage was never reached', () => {
    expect(exportSheet(plated(), 'crossArchTemplates')).toBeNull();
    expect(exportSheet(plated(), 'neckTemplate')).toBeNull();
    const panel = makePanel(plated());
    const emitted = previewed(panel, 'neckTemplate');
    expect(panel.preview).toBe('topPlate');
    expect(recordLayers(emitted[0]).elements.length).toBeGreaterThan(0);
  });

  it('previews the neck template as the outline and the stencil, two layers', () => {
    const emitted = previewed(makePanel(scrolled()), 'neckTemplate');
    expect(emitted[0]).toHaveLength(2);
    expect(recordLayers(emitted[0]).paths.join('')).not.toMatch(/NaN|Infinity/);
  });
});

describe('a sheet whose stage was never reached', () => {
  it('writes nothing, in any format', async () => {
    const panel = makePanel(outlined());
    for (const type of ['topPlate', 'backPlate', 'fholeTemplate', 'fholeTemplateArched', 'mould', 'blocks', 'crossArchTemplates', 'neckTemplate', ...SCROLL_EXPORTS] as const) {
      for (const format of ['svg', 'pdf', 'dxf'] as const) expect(await captured(() => panel.download(type, format)), `${type} ${format}`).toBeNull();
    }
    expect(await captured(() => panel.downloadBundle('templates'))).toBeNull();
  });

  it('writes the inner contour on a sheet with no button to make room for', async () => {
    const result = await captured(() => makePanel(outlined()).download('innerContour', 'svg'));
    expect(result).not.toBeNull();
    expect(result!.text).not.toMatch(/NaN|Infinity|undefined/);
  });
});

describe('the plate sheets', () => {
  it('cut both holes out of the top plate once they are drawn, and none before', () => {
    const holes = exportSheet(holed(), 'topPlate')!.paths.filter(path => path.laser === 'cut1');
    expect(holes).toHaveLength(2);
    for (const hole of holes) expect(hole.d.match(/M/g)).toHaveLength(1);
    expect(exportSheet(plated(), 'topPlate')!.paths.some(path => path.laser === 'cut1')).toBe(false);
    expect(exportSheet(holed(), 'backPlate')!.paths.some(path => path.laser === 'cut1')).toBe(false);
  });

  it('etch the purfling rather than cutting it', () => {
    const sheet = exportSheet(plated(), 'backPlate')!;
    expect(sheet.paths.filter(path => path.laser === 'etch')).toHaveLength(2);
  });
});

describe('the f-hole cutting template', () => {
  it('draws exactly one unmirrored hole in a blank, sized to its own bounds rather than the plan', async () => {
    const p = holed();
    const result = await captured(() => makePanel(p).download('fholeTemplate', 'svg'));
    const doc = parseSheet(result!.text);
    const paths = sheetPaths(doc);
    // the blank and the hole, each its own path so the laser can cut the hole first
    expect(paths).toHaveLength(2);
    for (const d of paths) expect(d.match(/M/g)).toHaveLength(1);
    expect(viewBox(result!.text)[2]).toBeLessThan(p.body.width);
  });

  it('lands inside the sheet it is sized to, not off at the hole\'s real plate position', async () => {
    const result = await captured(() => makePanel(holed()).download('fholeTemplate', 'svg'));
    const doc = parseSheet(result!.text);
    const [vx, vy, vw, vh] = viewBox(result!.text);
    const [tx, ty] = doc.querySelector('svg > g')!.getAttribute('transform')!.match(/translate\(([^ ]+) ([^)]+)\)/)!.slice(1).map(Number);
    const tolerance = 1;
    for (const pt of endpoints(sheetPaths(doc).join(' '))) {
      const x = pt.x + tx;
      const y = ty - pt.y;
      expect(x).toBeGreaterThanOrEqual(vx - tolerance);
      expect(x).toBeLessThanOrEqual(vx + vw + tolerance);
      expect(y).toBeGreaterThanOrEqual(vy - tolerance);
      expect(y).toBeLessThanOrEqual(vy + vh + tolerance);
    }
  });

  it('labels only the arched f-hole template, in its blank\'s bottom right corner clear of the hole', () => {
    expect(exportSheet(finished(), 'fholeTemplate')!.texts).toEqual([]);
    const sheet = exportSheet(finished(), 'fholeTemplateArched')!;
    expect(sheet.texts.map(t => t.text)).toEqual(['Arched']);
    const blank = pathsBounds([sheet.paths[0].d]);
    const hole = pathsBounds([sheet.paths[1].d]);
    const { x, y } = sheet.texts[0];
    expect(x).toBeGreaterThan((blank.minX + blank.maxX) / 2);
    expect(x).toBeLessThan(blank.maxX);
    expect(y).toBeGreaterThan(blank.minY);
    expect(y).toBeLessThan(hole.minY);
  });

  it('gives each hole a template of its own once they differ, side by side and named, both on the schematic', () => {
    const p = arched();
    setMirrored(p, false);
    p.left!.fHoles!.UEye.y += 1;
    expect(exportSheet(p, 'fholeTemplate')!.texts.map(t => t.text)).toEqual(['Left', 'Right']);
    expect(exportSheet(p, 'fholeTemplateArched')!.texts.map(t => t.text)).toEqual(['Arched', 'Left', 'Arched', 'Right']);
    const { paths } = exportSheet(p, 'fholeTemplate')!;
    const [leftBlank, leftHole, rightBlank, rightHole] = paths.map(path => pathsBounds([path.d]));
    expect(paths).toHaveLength(4);
    expect(leftBlank.maxX).toBeLessThan(rightBlank.minX);
    expect(leftBlank.minX + rightBlank.maxX).toBeCloseTo(0, 6);
    for (const [blank, hole] of [[leftBlank, leftHole], [rightBlank, rightHole]]) {
      expect(hole.minX).toBeGreaterThan(blank.minX);
      expect(hole.maxX).toBeLessThan(blank.maxX);
    }
    // a measure the move changed gives both figures, one it didn't stays single
    const row = (label: string) => pageRows(schematicPage(p, 'fHoles')!).find(row => row.label === label)!.value;
    expect(row('Upper eye centre to lower eye centre')).toMatch(/^L .+ \/ R /);
    expect(row('Stem width')).toBe(formatMm(p.fHoles!.stem.width, 2));
  });

  it('closes both eyes with the short arc instead of drawing their long rim when asked for no eyes', () => {
    const flags = (d: string) => [...d.matchAll(/A\s+[\d.eE+-]+\s+[\d.eE+-]+\s+0\s+(\d)\s+\d/g)].map(m => Number(m[1]));
    const eyed = exportSheet(holed(), 'fholeTemplate')!.paths.map(path => path.d).join(' ');
    const noEyes = exportSheet(holed(), 'fholeTemplateNoEyes')!.paths.map(path => path.d).join(' ');
    expect(flags(eyed).filter(f => f === 1)).toHaveLength(2);
    expect(flags(noEyes).filter(f => f === 1)).toHaveLength(0);
  });

  it('leaves the stem runs straight when the placement has its notches off', () => {
    const corners = (p: ViolinFamilyParams) => (exportSheet(p, 'fholeTemplate')!.paths.map(path => path.d).join(' ').match(/L/g) ?? []).length;
    const plain = holed();
    plain.fHoles!.notches = false;
    expect(corners(holed())).toBeGreaterThan(corners(plain));
  });
});

describe('the mould sheets', () => {
  it('mark the upper blocks U and the lower blocks L, the corner pairs included', async () => {
    const result = await captured(() => makePanel(finished()).download('blocks', 'svg'));
    const labels = [...parseSheet(result!.text).querySelectorAll('text')].map(t => t.textContent);
    expect(labels.sort()).toEqual(['L', 'L', 'L', 'U', 'U', 'U']);
  });

  it('cut the mould with its clamp windows, one path, on the plan\'s sheet', async () => {
    const p = finished();
    const result = await captured(() => makePanel(p).download('mould', 'svg'));
    const doc = parseSheet(result!.text);
    expect(sheetPaths(doc)).toHaveLength(1);
    expect(sheetPaths(doc)[0].match(/M/g)!.length).toBe(4);
    expect(viewBox(result!.text)[2]).toBeGreaterThanOrEqual(p.body.width);
  });
});

describe('the SVG a download writes', () => {
  it.each(PLAIN_EXPORTS)('%s is a parseable sheet named after the recipe', async type => {
    const result = await captured(() => makePanel(finished()).download(type, 'svg'));
    expect(result).not.toBeNull();
    expect(result!.name).toBe(`test-violin-${type}.svg`);
    const doc = parseSheet(result!.text);
    expect(doc.querySelector('parsererror')).toBeNull();
    expect(doc.querySelectorAll('path').length).toBeGreaterThan(0);
    expect(result!.text).not.toMatch(/NaN|Infinity|undefined/);
  });

  it('names the file after the instrument, or the recipe when it has no name', async () => {
    expect((await captured(() => makePanel(plated(), '  ').download('topPlate', 'svg')))!.name).toBe('violin-family-topPlate.svg');
  });

  it('sizes an arching sheet to its own blanks, not to the plan', async () => {
    const result = await captured(() => makePanel(arched()).download('crossArchTemplates', 'svg'));
    const [, , w, h] = viewBox(result!.text);
    expect(w).toBeGreaterThan(0);
    expect(h).toBeGreaterThan(0);
    expect(result!.text).toContain('<text');
  });
});

describe('the neck and scroll sheets', () => {
  it('write the neck template sized to the neck and scroll, the stencil inside the outline', async () => {
    const result = await captured(() => makePanel(scrolled()).download('neckTemplate', 'svg'));
    expect(result!.name).toBe('test-violin-neckTemplate.svg');
    const doc = parseSheet(result!.text);
    expect(doc.querySelector('parsererror')).toBeNull();
    expect(doc.querySelectorAll('path')).toHaveLength(2);
    expect(result!.text).not.toMatch(/NaN|Infinity|undefined/);
    const [, , w, h] = viewBox(result!.text);
    // taller than the body's neck end to the scroll's top, and narrower than the plan
    expect(h).toBeGreaterThan(200);
    expect(w).toBeLessThan(120);
    const [outline, stencil] = sheetPaths(doc).map(d => pathsBounds([d]));
    expect(stencil.minX).toBeGreaterThan(outline.minX);
    expect(stencil.maxX).toBeLessThan(outline.maxX);
    expect(stencil.maxY).toBeLessThan(outline.maxY);
  });

  it('write the back strip as long and wide as the strip, the outline alone', async () => {
    const p = scrolled();
    const result = await captured(() => makePanel(p).download('scrollBack', 'svg'));
    expect(result!.name).toBe('test-violin-scrollBack.svg');
    const doc = parseSheet(result!.text);
    expect(doc.querySelectorAll('path')).toHaveLength(1);
    expect(doc.querySelectorAll('text')).toHaveLength(0);
    expect(result!.text).not.toMatch(/NaN|Infinity|undefined/);
    const strip = buildScrollBackStrip(p, solveScroll(p)!);
    const [, , w, h] = viewBox(result!.text);
    expect(h).toBeGreaterThan(strip.length);
    expect(w / 2).toBeGreaterThan(pathsBounds([strip.d]).maxX);
  });

  it('write the compass walk as a box holding the marks, the centres and the edges, every circle inside the box, each centre a star of three lines', async () => {
    const p = scrolled();
    const result = await captured(() => makePanel(p).download('scrollCompass', 'svg'));
    const doc = parseSheet(result!.text);
    const paths = sheetPaths(doc);
    expect(paths).toHaveLength(4);
    expect(doc.querySelectorAll('text')).toHaveLength(0);
    const [box, marks] = paths.map(endpoints);
    const xs = box.map(pt => pt.x), ys = box.map(pt => pt.y);
    for (const pt of marks) {
      expect(pt.x).toBeGreaterThanOrEqual(Math.min(...xs));
      expect(pt.x).toBeLessThanOrEqual(Math.max(...xs));
      expect(pt.y).toBeGreaterThanOrEqual(Math.min(...ys));
      expect(pt.y).toBeLessThanOrEqual(Math.max(...ys));
    }
    const walk = buildScrollCompassWalk(p, solveScroll(p)!);
    const stars = endpoints(paths[2]);
    expect(stars).toHaveLength(6 * walk.stations.length);
    for (let k = 0; k < stars.length; k += 2) {
      expect(stars[k].x + stars[k + 1].x).toBeCloseTo(0, 9);
      expect(Math.hypot(stars[k].x - stars[k + 1].x, stars[k].y - stars[k + 1].y)).toBeCloseTo(2, 9);
    }
    // the duck tail's circle clears the box's bottom
    expect(Math.min(...marks.filter(pt => Math.abs(pt.x) > 1e-9).map(pt => pt.y))).toBeGreaterThan(Math.min(...ys) + 2);
  });

  it.each(['scrollFrontView', 'scrollBackView'] as const)('write the %s as one path on a sheet that starts at its foot', async type => {
    const result = await captured(() => makePanel(scrolled()).download(type, 'svg'));
    expect(result!.name).toBe(`test-violin-${type}.svg`);
    const doc = parseSheet(result!.text);
    expect(doc.querySelectorAll('path')).toHaveLength(1);
    expect(doc.querySelectorAll('text')).toHaveLength(0);
    expect(result!.text).not.toMatch(/NaN|Infinity|undefined/);
    const ys = endpoints(sheetPaths(doc)[0]).map(pt => pt.y);
    expect(Math.min(...ys)).toBeCloseTo(0, 6);
    expect(viewBox(result!.text)[3]).toBeGreaterThan(Math.max(...ys));
  });

  it('write the side profile centred on a sheet that starts at its foot', async () => {
    const result = await captured(() => makePanel(scrolled()).download('scrollSide', 'svg'));
    const doc = parseSheet(result!.text);
    expect(doc.querySelectorAll('text')).toHaveLength(0);
    const b = pathsBounds(sheetPaths(doc));
    expect(b.minY).toBeCloseTo(0, 1);
    expect(b.minX + b.maxX).toBeCloseTo(0, 1);
  });

  it('leave the pegbox\'s front off the back view sheet', async () => {
    const p = scrolled();
    p.scroll!.widths.hip = 46;
    p.neck!.nutWidth = 42;
    p.neck!.topWidth = 33;
    p.scroll!.hipHeight = -p.neck!.nutHeight;
    const xs = async (type: 'scrollFrontView' | 'scrollBackView') => {
      const result = await captured(() => makePanel(p).download(type, 'svg'));
      return endpoints(sheetPaths(parseSheet(result!.text))[0]).map(pt => Math.abs(pt.x));
    };
    // the cheeks stand 23 out from the centreline, wider than anything of the back's own
    expect((await xs('scrollFrontView')).some(x => Math.abs(x - 23) < 1e-6)).toBe(true);
    expect((await xs('scrollBackView')).some(x => Math.abs(x - 23) < 1e-6)).toBe(false);
  });
});

describe('the DXF a download writes', () => {
  it.each([...PLAIN_EXPORTS, 'neckTemplate', ...SCROLL_EXPORTS] as const)('%s is a complete drawing in millimetres', async type => {
    const result = await captured(() => makePanel(finished()).download(type, 'dxf'));
    expect(result!.name).toBe(`test-violin-${type}.dxf`);
    expect(result!.text).toContain('ENTITIES');
    expect(result!.text.trimEnd().endsWith('EOF')).toBe(true);
    expect(result!.text).toMatch(/\$INSUNITS\n\s*70\n4/);
    expect(result!.text).not.toMatch(/NaN|Infinity|undefined/);
  });

  it('keeps the outline as true arcs rather than flattening it', async () => {
    const result = await captured(() => makePanel(plated()).download('topPlate', 'dxf'));
    const arcs = result!.text.split('\n').filter((l, i, all) => l === 'ARC' && all[i - 1] === '0');
    expect(arcs.length).toBeGreaterThan(0);
  });

  it('carries the blank labels through as TEXT', async () => {
    const result = await captured(() => makePanel(arched()).download('crossArchTemplates', 'dxf'));
    expect(result!.text).toContain('TEXT');
  });
});

describe('the bundled SVGs', () => {
  const groups = (text: string) => text.match(/<g transform="translate\(/g)?.length ?? 0;

  it('pack the templates onto one sheet, like templates kept together', async () => {
    const result = await captured(() => makePanel(finished()).downloadBundle('templates'));
    expect(result!.name).toBe('test-violin-templates.svg');
    const doc = parseSheet(result!.text);
    expect(doc.querySelector('parsererror')).toBeNull();
    expect(result!.text).not.toMatch(/NaN|Infinity|undefined/);
    // every cross-arch blank of both plates in the one piece, and the long arch's pair in another
    const pieceOf = (label: RegExp) => new Set([...doc.querySelectorAll('text')].filter(t => label.test(t.textContent!)).map(t => t.parentElement));
    expect(pieceOf(/^(Top|Back) (LB|LC|C|UC|UB) /).size).toBe(1);
    expect(pieceOf(/ Long$/).size).toBe(1);
    expect(pieceOf(/ Long$/)).not.toEqual(pieceOf(/^(Top|Back) LB /));
  });

  it('pack more into the full sheet than the templates alone', async () => {
    const templates = await captured(() => makePanel(finished()).downloadBundle('templates'));
    const full = await captured(() => makePanel(finished()).downloadBundle('full'));
    expect(full!.name).toBe('test-violin-full.svg');
    expect(parseSheet(full!.text).querySelector('parsererror')).toBeNull();
    expect(groups(full!.text)).toBeGreaterThan(groups(templates!.text));
  });
});

const heading = { title: 'test-violin', description: 'a test', date: '2026-01-01', version: '0.0.0' };
const schematicPage = (p: ViolinFamilyParams, name: SchematicPageName): SheetPageSpec | undefined => buildSchematicPages(p).find(page => page.name === name)?.spec;
const pageViews = (spec: SheetPageSpec, scale = 1): SheetView[] =>
  spec.columns.flatMap(column => column.blocks).flatMap(block => 'view' in block ? [typeof block.view === 'function' ? block.view(scale) : block.view] : []);
const pageRows = (spec: SheetPageSpec): SheetRow[] => spec.columns.flatMap(column => column.blocks).flatMap(block => 'tables' in block ? block.tables.flat() : []);
const marksOf = <K extends SheetMark['kind']>(view: SheetView, kind: K) => view.marks.filter((m): m is Extract<SheetMark, { kind: K }> => m.kind === kind);

describe('the schematic', () => {
  it('has a page for each stage reached, in the bench\'s order, and none for a stage that isn\'t', () => {
    const names = (p: ViolinFamilyParams) => buildSchematicPages(p).map(page => page.name);
    expect(names(blank())).toEqual([]);
    expect(names(outlined())).toEqual(['body']);
    expect(names(holed())).toEqual(['body', 'fHoles']);
    expect(names(arched())).toEqual(['body', 'arching', 'fHoles']);
    expect(names(scrolled())).toEqual(['body', 'arching', 'fHoles', 'neck', 'head']);
    expect(buildSchematic(holed(), heading)).toHaveLength(2);
  });

  it('prints no row it has no value for: a later stage adds rows, an unreached one leaves none blank', () => {
    for (const p of [outlined(), plated(), holed(), arched(), finished()]) {
      for (const { name, spec } of buildSchematicPages(p)) {
        for (const row of pageRows(spec)) {
          expect(row.label, name).toBeTruthy();
          expect(row.value, `${name}: ${row.label}`).toMatch(/\d/);
          expect(row.value, `${name}: ${row.label}`).not.toMatch(/NaN|undefined|null|Infinity/);
        }
      }
    }
    const bodyRows = (p: ViolinFamilyParams) => pageRows(schematicPage(p, 'body')!).length;
    expect(bodyRows(outlined())).toBeLessThan(bodyRows(plated()));
    expect(bodyRows(plated())).toBeLessThan(bodyRows(arched()));
  });

  it('prints on every dimension the length between its two points, or along its direction when it has one, at whatever scale the view is drawn', () => {
    let measured = 0;
    for (const { name, spec } of buildSchematicPages(finished())) {
      for (const scale of [1, 4]) {
        for (const view of pageViews(spec, scale)) {
          for (const mark of marksOf(view, 'dimension')) {
            if (mark.text !== undefined) continue;
            const length = mark.along ? Math.abs((mark.to.x - mark.from.x) * mark.along.x + (mark.to.y - mark.from.y) * mark.along.y) : dist(mark.from, mark.to);
            expect(expandMarks([mark], scale).texts.map(t => t.text), name).toEqual([formatMm(length)]);
            measured++;
          }
        }
      }
    }
    expect(measured).toBeGreaterThan(20);
  });

  it('draws the body\'s side beside the plan on the same stations, once there are ribs to stand the plates on', () => {
    const stations = (p: ViolinFamilyParams) => marksOf(pageViews(schematicPage(p, 'body')!)[0], 'station');
    const strokes = (p: ViolinFamilyParams) => pageViews(schematicPage(p, 'body')!)[0].strokes;
    const p = arched();
    expect(stations(p).map(st => st.y)).toEqual(calcBodyLandmarks(p).map(m => m.y));
    expect(strokes(p).length).toBeGreaterThan(strokes(holed()).length);
    // the side stands to the right of the plan, and every station line reaches across it
    const planRight = p.body.width / 2;
    const reach = Math.max(...strokes(p).map(st => pathsBounds([st.d]).maxX));
    expect(reach).toBeGreaterThan(planRight + p.arching!.ribHeightLower);
    for (const st of stations(p)) expect(st.to).toBeGreaterThanOrEqual(reach);
    for (const st of stations(holed())) expect(st.to).toBeLessThan(planRight + p.arching!.ribHeightLower);
  });

  it('reads every arch height off the solved surface: each plate\'s sections edge to edge at even steps from the joint, each long arch at even steps up the body', () => {
    const p = arched();
    const c = solveCrossArching(p)!;
    const [cross, long] = pageViews(schematicPage(p, 'arching')!);
    const stations = calcBodyLandmarks(p).filter(m => ['UB', 'C', 'LB'].includes(m.code)).sort((m, n) => n.y - m.y);
    const sections = marksOf(cross, 'ordinates').filter(m => m.values === 'base');
    expect(sections).toHaveLength(6);
    sections.forEach((section, i) => {
      const surface = i < 3 ? c.top! : c.back!;
      const y = stations[i % 3].y;
      // edge to edge: as many heights left of the joint as right of it, the joint's own between
      expect(section.stations.length % 2).toBe(1);
      expect(section.stations.length).toBeGreaterThanOrEqual(5);
      const joint = section.origin.x + section.stations[(section.stations.length - 1) / 2].at;
      expect(joint).toBeCloseTo(0, 9);
      section.stations.forEach((st, k) => {
        const x = section.origin.x + st.at;
        if (k) expect(st.at - section.stations[k - 1].at).toBeCloseTo(section.stations[1].at - section.stations[0].at, 9);
        expect(st.height).toBeCloseTo(surfaceZAt(surface, x, y)!, 9);
        expect(st.text).toBe(`(${formatMm(x)}, ${formatHeight(st.height)})`);
      });
    });
    const arches = marksOf(long, 'ordinates').filter(m => m.values === 'tip');
    expect(arches).toHaveLength(2);
    arches.forEach((arch, i) => {
      const surface = i === 0 ? c.back! : c.top!;
      // the back bows to the left, as it lies in the side elevation
      expect(Math.sign(arch.normal.x)).toBe(i === 0 ? -1 : 1);
      expect(arch.stations.length).toBeGreaterThan(3);
      arch.stations.forEach(st => {
        expect(st.height).toBeCloseTo(surfaceZAt(surface, 0, st.at)!, 9);
        expect(st.text).toBe(`(${formatMm(st.at, 0)}, ${formatHeight(st.height)})`);
      });
      // the peak is among the points and nothing on the joint stands taller; the rest stand every
      // seventh of the body out from it, both ways, besides the neck's end
      const h = p.body.height;
      const peak = arch.stations.reduce((m, st) => st.height > m.height ? st : m);
      for (let y = 0; y <= h; y += 2) expect(surfaceZAt(surface, 0, y) ?? 0).toBeLessThanOrEqual(peak.height + 0.05);
      expect(arch.stations[arch.stations.length - 1].at).toBe(h);
      const steps = arch.stations.filter(st => st !== peak && st.at !== h).map(st => (st.at - peak.at) * 7 / h);
      expect(steps.length).toBeGreaterThan(3);
      for (const k of steps) expect(k).toBeCloseTo(Math.round(k), 9);
      expect(steps).toContainEqual(expect.closeTo(-1, 9));
      expect(steps).toContainEqual(expect.closeTo(1, 9));
    });
  });

  it('draws both arching views as large with their points written as with bare heights', () => {
    const spec = schematicPage(arched(), 'arching')!;
    for (const column of spec.columns) {
      const block = column.blocks[0] as { view: (scale: number) => SheetView; h: number };
      const bare = (scale: number): SheetView => {
        const view = block.view(scale);
        return { ...view, marks: view.marks.map(m => m.kind === 'ordinates' ? { ...m, stations: m.stations.map(({ at, height }) => ({ at, height })) } : m) };
      };
      expect(fitView(block.view, column.w, block.h).scale).toBe(fitView(bare, column.w, block.h).scale);
    }
  });

  it('boxes both f-holes in place and gives the stop from the upper edge to the notches', () => {
    const p = holed();
    const spec = schematicPage(p, 'fHoles')!;
    const [view] = pageViews(spec);
    const frame = pathsBounds([view.strokes[0].d]);
    const holes = pathsBounds(exportSheet(p, 'topPlate')!.paths.filter(path => path.laser === 'cut1').map(path => path.d));
    expect(frame.minX).toBeLessThan(holes.minX);
    expect(frame.maxX).toBeGreaterThan(holes.maxX);
    expect(frame.minY).toBeLessThan(holes.minY);
    expect(frame.maxY).toBeGreaterThan(holes.maxY);
    expect(holes.minX + holes.maxX).toBeCloseTo(0, 6);
    expect(pageRows(spec)).toHaveLength(10);
    expect(pageRows(spec).map(row => row.value)).toContain(formatMm(p.body.height - calcStemEdgePoints(p.fHoles!.stem).inner.y, 2));
  });

  it('measures each f-hole on its own once they differ, every arrow ending on the hole it measures', () => {
    const p = holed();
    const shared = marksOf(pageViews(schematicPage(p, 'fHoles')!)[0], 'dimension').length;
    moveFhole(p, 'left', { x: -0.4, y: 1, turn: -1 });
    const own = p.left!.fHoles!;
    const spec = schematicPage(p, 'fHoles')!;
    const [view] = pageViews(spec);
    const dimensions = marksOf(view, 'dimension');
    expect(dimensions.length).toBeGreaterThan(shared);
    const ends = dimensions.flatMap(m => [m.from, m.to]);
    const texts = [...dimensions, ...marksOf(view, 'callout')].map(m => m.text);
    for (const f of [p.fHoles!, own]) {
      for (const eye of [f.UEye, f.LEye]) {
        // out from the joint at the eye's own height, and across the eye
        const fromJoint = dimensions.find(m => m.from.x === 0 && m.from.y === eye.y && dist(m.to, eye) < 1e-9);
        expect(fromJoint?.text).toBe(formatMm(Math.abs(eye.x), 2));
        for (const x of [eye.x - eye.r, eye.x + eye.r]) expect(ends.some(end => dist(end, { x, y: eye.y }) < 1e-9)).toBe(true);
      }
      expect(texts).toContain(formatMm(f.stem.width, 2));
    }
    const row = (label: string) => pageRows(spec).find(row => row.label === label)!.value;
    // the left's bearing falls as its top turns in, the right's rises
    expect(row('Stem lean toward joint')).toBe(`L ${formatMm(90 - own.stem.angle)}° / R ${formatMm(p.fHoles!.stem.angle - 90)}°`);
    expect(row('Upper eye centre from upper edge')).toMatch(/^L .+ \/ R /);
  });

  it('measures the string along the string, to the millimetre and marked as near enough, only once there is a string', () => {
    const approximate = (p: ViolinFamilyParams) => pageViews(schematicPage(p, 'neck')!).flatMap(view => marksOf(view, 'dimension')).filter(m => m.text?.startsWith('~'));
    expect(pageViews(schematicPage(scrolled(), 'neck')!)).toHaveLength(1);
    expect(approximate(scrolled())).toEqual([]);

    const p = strung();
    const s = solveStringSetup(p)!;
    const [string] = approximate(p);
    expect(pageViews(schematicPage(p, 'neck')!)).toHaveLength(2);
    expect(approximate(p)).toHaveLength(1);
    expect([string.from, string.to]).toEqual([s.nutTop, s.bridgeTop]);
    expect(string.text).toBe(`~${Math.round(dist(s.nutTop!, s.bridgeTop!))}`);
  });

  it('pairs the volute\'s turns either side of the eye\'s centre from the inside out, each at its furthest reach', () => {
    const p = scrolled();
    const s = solveScroll(p)!;
    const eye = s.eye!;
    const turns = calcVoluteTurns(s);
    expect(turns.widths.length).toBeGreaterThanOrEqual(2);
    expect(turns.heights.length).toBeGreaterThanOrEqual(2);
    turns.widths.forEach(([a, b], i) => {
      expect(a.x).toBeLessThan(eye.x);
      expect(b.x).toBeGreaterThan(eye.x);
      if (i) {
        expect(a.x).toBeLessThan(turns.widths[i - 1][0].x);
        expect(b.x).toBeGreaterThan(turns.widths[i - 1][1].x);
      }
    });
    turns.heights.forEach(([a, b], i) => {
      expect(a.y).toBeLessThan(eye.y);
      expect(b.y).toBeGreaterThan(eye.y);
      if (i) {
        expect(a.y).toBeLessThan(turns.heights[i - 1][0].y);
        expect(b.y).toBeGreaterThan(turns.heights[i - 1][1].y);
      }
    });
    // the innermost spans the eye at least, and the outermost height reaches the head's top, off the plumb
    expect(turns.widths[0][1].x - turns.widths[0][0].x).toBeGreaterThanOrEqual(2 * eye.r - 1e-6);
    expect(turns.heights.at(-1)![1].y).toBeCloseTo(calcScrollExtent(s).height, 2);
    const dimensions = marksOf(pageViews(schematicPage(p, 'head')!)[0], 'dimension');
    for (const pair of [...turns.widths, ...turns.heights]) expect(dimensions.some(m => dist(m.from, pair[0]) < 1e-9 && dist(m.to, pair[1]) < 1e-9)).toBe(true);
  });

  it('draws the head\'s side, front and back at one scale', () => {
    const views = schematicPage(scrolled(), 'head')!.columns.flatMap(column => column.blocks).flatMap(block => 'view' in block ? [block] : []);
    expect(views).toHaveLength(2);
    expect(views.every(block => block.scales?.length === 1 && block.scales[0] === views[0].scales![0])).toBe(true);
  });

  it('draws each of the head\'s widths across its level, its height off the nut line stacked clear of the rest', () => {
    const p = scrolled();
    const stations = calcScrollWidthStations(p, solveScroll(p)!);
    for (const scale of [1, 2]) {
      const [, view] = pageViews(schematicPage(p, 'head')!, scale);
      const dimensions = marksOf(view, 'dimension');
      const level = dimensions.filter(m => Math.abs(m.from.y - m.to.y) < 1e-9);
      const upright = dimensions.filter(m => Math.abs(m.from.x - m.to.x) < 1e-9);
      for (const st of stations.filter(st => level.some(m => m.from.y === st.at.y && m.text === formatMm(st.width, 2)))) {
        const across = level.find(m => m.from.y === st.at.y && m.text === formatMm(st.width, 2))!;
        expect(dist(across.from, across.to)).toBeCloseTo(st.width, 9);
        if (Math.abs(st.at.y) < 1e-6) continue;
        const up = upright.filter(m => Math.abs(m.from.x - across.from.x) < 1e-9 || Math.abs(m.from.x - across.to.x) < 1e-9);
        expect(up.some(m => Math.min(m.from.y, m.to.y) === Math.min(0, st.at.y) && Math.max(m.from.y, m.to.y) === Math.max(0, st.at.y))).toBe(true);
      }
      expect(level.length).toBeGreaterThan(8);
      // heights measured from one edge each sit at their own offset, none on another
      const stacks = new Map<number, number[]>();
      for (const m of upright.filter(m => m.through && m.through.y === 0)) stacks.set(m.through!.x, [...(stacks.get(m.through!.x) ?? []), m.offset!]);
      for (const offsets of stacks.values()) expect(new Set(offsets).size).toBe(offsets.length);
    }
  });

  it('is A4 pages with nothing off the paper and nothing unsolved on it, and leaves the params alone', () => {
    const p = finished();
    const snapshot = JSON.stringify(p);
    const pages = buildSchematic(p, heading);
    expect(pages).toHaveLength(5);
    for (const page of pages) {
      expect([page.width, page.height]).toEqual([210, 297]);
      expect(JSON.stringify(page)).not.toMatch(/NaN|Infinity|undefined/);
      const b = pathsBounds(page.paths.map(path => path.d));
      expect(b.minX).toBeGreaterThanOrEqual(-105);
      expect(b.maxX).toBeLessThanOrEqual(105);
      expect(b.minY).toBeGreaterThanOrEqual(0);
      expect(b.maxY).toBeLessThanOrEqual(297);
    }
    expect(JSON.stringify(p)).toBe(snapshot);
  });
});

describe('the schematic\'s sections', () => {
  it('show both halves of a crown drawn one side at a time, each as it was drawn', () => {
    const p = arched();
    const cross = p.arching!.top.cross;
    cross.type = 'spline';
    cross.points = [{ x: 20, z: 40, mirror: false }, { x: 75, z: 85, mirror: false }];
    const section = marksOf(pageViews(schematicPage(p, 'arching')!)[0], 'ordinates')[0];
    const heightAt = (x: number) => section.stations.find(st => Math.abs(section.origin.x + st.at - x) < 1e-9)!.height;
    expect(Math.abs(heightAt(-40) - heightAt(40))).toBeGreaterThan(0.5);
  });

  it('take fewer heights across a section the smaller it is drawn, so the figures keep their room on the paper', () => {
    const spec = schematicPage(arched(), 'arching')!;
    const pitch = (scale: number) => {
      const [first, second] = marksOf(pageViews(spec, scale)[0], 'ordinates')[0].stations;
      return (second.at - first.at) / scale;
    };
    const count = (scale: number) => marksOf(pageViews(spec, scale)[0], 'ordinates')[0].stations.length;
    for (const scale of [1, 2, 2.5, 4, 5]) expect(pitch(scale)).toBeGreaterThanOrEqual(8);
    expect(count(5)).toBeLessThan(count(1));
  });
});

describe('the scaled drawings', () => {
  it('print the plan sheets a page each and the rest packed after them, every page the one paper', () => {
    const p = holed();
    const snapshot = JSON.stringify(p);
    const pages = buildScaledDrawings(p, heading);
    // top, back and inner contour, then the f-hole template
    expect(pages).toHaveLength(4);
    const papers = new Set(pages.map(page => [page.width, page.height].sort((a, b) => a - b).join('x')));
    expect(papers.size).toBe(1);
    pages.forEach(page => {
      const texts = page.texts.map(t => t.text);
      expect(texts).toContain(heading.title);
      expect(texts).toContain('1:1');
      expect(JSON.stringify(page)).not.toMatch(/NaN|Infinity|undefined/);
    });
    expect(JSON.stringify(p)).toBe(snapshot);
  });

  it('are the inner contour alone for a bare outline', () => {
    expect(buildScaledDrawings(blank(), heading)).toEqual([]);
    expect(buildScaledDrawings(outlined(), heading)).toHaveLength(1);
  });
});

describe('previewing a document', () => {
  it.each(['schematic', 'scaledDrawings'] as const)('%s lays its pages out on the canvas, one layer a page, each in a box the size of its paper', document => {
    const p = holed();
    const panel = makePanel(p);
    const emitted = previewed(panel, document);
    const pages = document === 'schematic' ? buildSchematic(p, heading) : buildScaledDrawings(p, heading);
    expect(panel.preview).toBe(document);
    expect(emitted[0]).toHaveLength(pages.length);
    const drawn = recordLayers(emitted[0]);
    expect(drawn.countByTag['text'] ?? 0).toBeGreaterThan(pages.length);
    expect(drawn.paths.join('')).not.toMatch(/NaN|Infinity/);
    // drawn as any sheet is, in line on the canvas: nothing filled but an arrowhead or the wordmark's letters
    const filled = drawn.elements.filter(el => el.tag === 'path' && el.attrs['fill'] !== 'none').map(el => pathsBounds([String(el.attrs['d'])]));
    for (const b of filled) expect(Math.min(b.width, b.height)).toBeLessThan(8);
    const boxes = drawn.paths.map(d => pathsBounds([d]));
    for (const page of pages) expect(boxes.some(b => Math.abs(b.width - page.width) < 1 && Math.abs(b.height - page.height) < 1)).toBe(true);
  });

  it('sets no more than three pages to a row, each row clear below the last', () => {
    const emitted = previewed(makePanel(scrolled()), 'schematic');
    const groups = recordLayers(emitted[0]).elements.filter(el => el.layer === 'g' && el.tag === 'g' && !el.parent);
    const at = groups.map(el => String(el.attrs['transform']).match(/-?[\d.]+/g)!.map(Number));
    expect(at).toHaveLength(5);
    const rows = new Map<number, number[]>();
    for (const [x, y] of at) rows.set(y, [...(rows.get(y) ?? []), x]);
    expect([...rows.values()].map(xs => xs.length)).toEqual([3, 2]);
    for (const xs of rows.values()) for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeGreaterThan(210);
    const [first, second] = [...rows.keys()];
    expect(first - second).toBeGreaterThan(297);
  });

  it('falls back to a sheet when the instrument has nothing to make a page of', () => {
    const panel = makePanel(blank());
    previewed(panel, 'schematic');
    expect(panel.preview).not.toBe('schematic');
  });
});

describe('the cross-arch templates', () => {
  it('are cut at the upper bout, the waist and the lower bout of each plate, and at any station set by hand besides', () => {
    const p = arched();
    expect(crossArchTemplates(p)).toHaveLength(6);
    const marks = calcBodyLandmarks(p);
    const y = Math.round((marks.find(m => m.code === 'LB')!.y + marks.find(m => m.code === 'LC')!.y) / 2);
    const { d, pct, peak, points } = p.arching!.top.cross;
    p.arching!.top.cross.stations.push({ y, d, pct, peak, points });
    const shapes = crossArchTemplates(p);
    expect(shapes).toHaveLength(7);
    expect(shapes.filter(shape => shape.label.includes(`${y}mm`))).toHaveLength(1);
  });
});

describe('the FEM meshes', () => {
  const mounted = (p: ViolinFamilyParams) => {
    ThemeService.useTheme(theme);
    const fixture = TestBed.createComponent(ExportPanel);
    const draws: RenderLayer[][] = [];
    fixture.componentInstance.drawn.subscribe(layers => draws.push(layers));
    fixture.componentRef.setInput('params', p);
    fixture.componentRef.setInput('flags', { ...DEFAULT_VIOLIN_FAMILY_VIEW_FLAGS });
    fixture.detectChanges();
    const meshes = fixture.debugElement.query(By.directive(Export3dPanel))?.componentInstance as Export3dPanel | undefined;
    return { panel: fixture.componentInstance, meshes, draws };
  };
  const pathsOf = (layers: RenderLayer[]) => recordLayers(layers).paths;

  it('are offered once the plates are graduated', () => {
    expect(mounted(arched()).meshes).toBeUndefined();
  });

  it('share the canvas with the sheets, whichever was asked for last keeping it', () => {
    const p = arched();
    GraduationPanel.seed(p);
    for (const plate of ['top', 'back'] as const) p.graduation![plate].points = gridPoints(p, 30, plate).map(pt => ({ ...pt, thickness: 3 }));
    const { panel, meshes, draws } = mounted(p);
    expect(draws).toHaveLength(1);
    panel.show('backPlate');
    const sheet = pathsOf(draws.at(-1)!);

    meshes!.step = 12;
    meshes!.preview('back');
    const mesh = pathsOf(draws.at(-1)!);
    expect(mesh).not.toEqual(sheet);
    // the shell redraws through the export panel, on a change of theme
    panel.drawCanvas();
    expect(pathsOf(draws.at(-1)!)).toEqual(mesh);

    // other options leave it there, through a redraw too, until a mesh is built with them
    meshes!.step = 14;
    meshes!.changeOptions();
    panel.drawCanvas();
    expect(pathsOf(draws.at(-1)!)).toEqual(mesh);
    meshes!.preview('back');
    expect(pathsOf(draws.at(-1)!)).not.toEqual(mesh);

    panel.show('backPlate');
    expect(meshes!.shown).toBeNull();
    expect(pathsOf(draws.at(-1)!)).toEqual(sheet);
  });
});
