// The Export panel's sheets as SVG files, drawn and named as the panel draws and names them. One unit
// of a file is one millimetre of the design. Only the contours are offered so far: another sheet
// joins by its name in SHEETS.

import { CliError } from './design';
import { Output, writeOutput } from './output';
import { ViolinFamilyParams } from '../src/app/recipes/violin-family/violin-family-types';
import { buildMirroredSvg } from '../src/app/helpers/fileExporter';
import { pathsBounds } from '../src/app/helpers/math/pathMath';
import { exportReady, ExportSheet, exportSheet, ExportType } from '../src/app/recipes/violin-family/panels/export-panel/export-panel';

const CONTOURS = ['topPlate', 'backPlate', 'innerContour'] as const satisfies readonly ExportType[];
export const SHEETS: readonly ExportType[] = CONTOURS;
// a word that stands for several sheets
const SHEET_GROUPS: Record<string, readonly ExportType[]> = { contours: CONTOURS };

// a sheet named outright has to be drawn; one a group brings in is skipped where it can't be
export interface SheetChoice {
  named: ExportType[];
  grouped: ExportType[];
}

export function readSheets(words: string[]): SheetChoice {
  if (!words.length) throw new CliError('needsSheet');
  let named = new Set<ExportType>();
  let grouped = new Set<ExportType>();
  for (let word of words) {
    if (Object.hasOwn(SHEET_GROUPS, word)) SHEET_GROUPS[word].forEach(sheet => grouped.add(sheet));
    else if ((SHEETS as readonly string[]).includes(word)) named.add(word as ExportType);
    else throw new CliError('noSuchSheet', { sheet: word });
  }
  return { named: [...named], grouped: [...grouped].filter(sheet => !named.has(sheet)) };
}

// a sheet is centred on x = 0 and stands on y = 0, so the page reaches as far as the drawing does
function buildSheetSvg({ paths, texts }: ExportSheet): string {
  let b = pathsBounds(paths.map(path => path.d));
  return buildMirroredSvg(2 * Math.max(-b.minX, b.maxX), b.maxY, paths, texts);
}

// writes `<design>-<sheet>.svg` for each sheet, or `<name>-<sheet>.svg` where the caller gives a name, all of them drawn before any is written
export function writeSheets(p: ViolinFamilyParams, fileName: string, { named, grouped }: SheetChoice, out: Output) {
  let ready = exportReady(p);
  let drawn: { sheet: ExportType; svg: string }[] = [];
  let skipped: ExportType[] = [];
  for (let sheet of [...named, ...grouped]) {
    let built = ready.has(sheet) ? exportSheet(p, sheet) : null;
    if (built) drawn.push({ sheet, svg: buildSheetSvg(built) });
    else if (named.includes(sheet)) throw new CliError('sheetNotDrawn', { sheet });
    else skipped.push(sheet);
  }
  if (!drawn.length) throw new CliError('sheetNotDrawn', { sheet: skipped[0] });
  // a design's name is free text, and a slash in it would name a folder
  let name = out.name ?? (fileName.trim().replace(/[/\\]/g, '-') || 'violin-family');
  let written = writeOutput(out, drawn.map(({ sheet, svg }) => [`${name}-${sheet}.svg`, svg]));
  let files: Partial<Record<ExportType, string>> = Object.fromEntries(drawn.map(({ sheet }, i) => [sheet, written[i]]));
  return { files, skipped };
}
