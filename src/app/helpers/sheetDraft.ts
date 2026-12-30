import LOGO_SVG from '../../../public/CremonaCadLogoInitial.svg';
import { Circle, Pt } from '../models/types';
import { SHEET } from '../theme/palettes';
import { PAPER_FORMATS, PaperPage, SvgPathExport, SvgTextExport } from './fileExporter';
import { arcPathData, Matrix2D, pathFromCircle, pathFromLine, pathFromPolygon, pathsBounds, transformPath, translatePath } from './math/pathMath';
import { dist, pointOnCircle, TURN } from './math/simpleGeometry';

// The printed sheet's drawing office, knowing nothing of what is drawn. A page is described, not
// placed: a view is paths the app already has, with a short list of marks in world millimetres,
// and a table is rows of label and value. This file turns the description into the paths and texts
// a sheet is made of: it picks each view's scale, expands the marks into arrows, extension lines
// and text, rules the tables, and heads the page with its title block. Annotation is sized
// in millimetres on the paper and never scales with the view. Types, then the marks, the view, the
// frame, and the two pages: the schematic's and the scaled drawings'.

export type SheetInk = 'subject' | 'note';

// the instrument is the subject, heavy unless said; anything said about it is a note, light
// unless said
export interface SheetStroke {
  d: string;
  ink?: SheetInk;
  weight?: 'heavy' | 'light';
  dashed?: boolean;
}

// what a view carries, in the view's own world mm. Offsets and reaches are mm on the paper.
//   dimension  arrows from `from` to `to`, parked `offset` off the measurement along its left
//              normal, measured from `through` when given. With `along`, a unit direction, it
//              measures only that way: the arrows run square to each point's own extension line,
//              so two points off one plumb still get one level measure. Its text is the measured
//              length unless `text` says otherwise, and sits `textAt` of the way along
//   station    a dashed level across the view, labelled at its `from` end
//   callout    text beside a point, `dx`, `dy` off it, with a leader back unless `bare`
//   ordinates  heights standing on a baseline at each station along it, the value (or the
//              station's own `text`) written under the baseline or past the height's tip, the
//              station's position on the baseline's other side when asked for
//   angle      `turn` radians round `at` from the direction `base`, which is ruled out dashed, on an
//              arc `radius` world mm off it. The degrees stand past the arc's middle, or `dx`, `dy`
//              off it with a leader back
export type SheetMark =
  | { kind: 'dimension'; from: Pt; to: Pt; along?: Pt; through?: Pt; offset?: number; text?: string; textAt?: number }
  | { kind: 'station'; y: number; from: number; to: number; label?: string; sub?: string }
  | { kind: 'callout'; at: Pt; text: string; sub?: string; dx?: number; dy?: number; bare?: boolean; anchor?: 'start' | 'middle' | 'end' }
  | { kind: 'ordinates'; origin: Pt; axis: Pt; normal: Pt; length?: number; stations: { at: number; height: number; text?: string }[]; values: 'base' | 'tip' | 'none'; positions?: boolean }
  | { kind: 'angle'; at: Pt; base: number; turn: number; radius: number; dx?: number; dy?: number };

export interface SheetView {
  strokes: SheetStroke[];
  marks: SheetMark[];
}

// a view that spaces its parts by the paper is asked for again at each scale tried
export type SheetViewSource = SheetView | ((scale: number) => SheetView);

// a page is columns across its drawing area, `x` in from the area's left and `w` wide, each a
// stack of blocks from the top: a view, drawn as large as fits the column's width and `h` (only
// at `scales` when given, so views a page sets side by side can share one), or a table whose
// columns of rows stand side by side in one ruling, each `w` wide. A column with no rows is left out
export interface SheetRow { label: string; value: string }
export type SheetBlock = { view: SheetViewSource; h: number; scales?: readonly number[] } | { tables: SheetRow[][]; w: number };
export interface SheetColumn { x: number; w: number; blocks: SheetBlock[] }
export interface SheetPageSpec { columns: SheetColumn[] }

// what the title block says of the whole document: the source is where a named instrument was read
// from, the version the app's that drew it
export interface SheetHeading { title: string; description: string; source?: string; date: string; version: string }

// paths and texts on the paper, mm, y up
export interface SheetDrawing { paths: SvgPathExport[]; texts: SvgTextExport[] }

// the PDF writer's built-in Times, and what stands in for it on screen
export const SHEET_FONT = 'times';
export const SHEET_SCREEN_FONT = "'Times New Roman', Times, serif";
// a drawing's two text heights
export const DRAWING_TEXT = { label: 2.6, small: 2 } as const;
// a view is drawn 1 : n, the largest of these that fits its cell; past the last, 1:10 and 1:20
// keep an instrument larger than any here on the page
export const SCALE_LADDER = [1, 2, 2.5, 4, 5] as const;
export const SHEET_SCALES: readonly number[] = [...SCALE_LADDER, 10, 20];

const ARROW = { length: 2.2, half: 0.4, tail: 2.5 };
const EXTENSION = { gap: 0.6, overrun: 1.2 };
const TEXT_GAP = 0.6;
const TICK = { minor: 0.8, major: 1.8 };

// a page's margin and its text height
interface SheetFace { margin: number; text: number }
const SCHEMATIC_FACE: SheetFace = { margin: 10, text: 2.8 };
const DRAWING_FACE: SheetFace = { margin: 8, text: 3.5 };
const SCHEMATIC_PAPER = PAPER_FORMATS['A4'];

// Times-Roman's advance widths in thousandths of an em, for the characters a sheet prints; a
// character not here is taken as a digit's width
const TIMES_ADVANCES: [number, string][] = [
  [250, ' .,'], [278, '/:;ijlt'], [333, "-()fIr'"], [389, 'sJ'], [400, '°'], [444, 'acez'], [556, 'FPS'], [564, '×+=~'],
  [611, 'ELTZ'], [667, 'BCR'], [722, 'ADGHKNOQUVXYw'], [778, 'm&'], [889, 'M'], [944, 'W'],
];
const TIMES_ADVANCE = new Map(TIMES_ADVANCES.flatMap(([advance, chars]) => [...chars].map(ch => [ch, advance] as [string, number])));

export function timesWidth(text: string, size: number): number {
  let advance = 0;
  for (let ch of text) advance += TIMES_ADVANCE.get(ch) ?? 500;
  return advance * size / 1000;
}

// a length as a sheet prints it: to `places`, no trailing zeros
export function formatMm(v: number, places = 1): string {
  return String(+v.toFixed(places) || 0);
}

export function formatHeight(v: number): string {
  return (Math.round(v * 10) / 10 || 0).toFixed(1);
}

function inkStroke(d: string, ink: SheetInk, light: boolean, dashed = false): SvgPathExport {
  return { d, stroke: SHEET[ink], fill: 'none', strokeWidth: light ? SHEET.light : SHEET.heavy, ...(dashed ? { dash: SHEET.dash } : {}) };
}

function noteLine(a: Pt, b: Pt, dashed = false): SvgPathExport {
  return inkStroke(pathFromLine(a, b), 'note', true, dashed);
}

function noteText(text: string, at: Pt, size: number, face: Partial<SvgTextExport> = {}): SvgTextExport {
  return { text, x: at.x, y: at.y, fontSize: size, color: SHEET.note, font: SHEET_FONT, ...face };
}

function along(from: Pt, direction: Pt, by: number): Pt {
  return new Pt(from.x + direction.x * by, from.y + direction.y * by);
}

// a filled head with its tip on `tip`, pointing along `direction`
function arrowHead(tip: Pt, direction: Pt): SvgPathExport {
  let base = along(tip, direction, -ARROW.length);
  let across = new Pt(-direction.y, direction.x);
  return { d: pathFromPolygon([tip, along(base, across, ARROW.half), along(base, across, -ARROW.half)]), stroke: 'none', fill: SHEET.note, strokeWidth: 0 };
}

type Dimension = Extract<SheetMark, { kind: 'dimension' }>;
type Station = Extract<SheetMark, { kind: 'station' }>;
type Callout = Extract<SheetMark, { kind: 'callout' }>;
type Ordinates = Extract<SheetMark, { kind: 'ordinates' }>;
type Angle = Extract<SheetMark, { kind: 'angle' }>;

// the text reads left to right, bottom to top on an upright line, and stands over the line. A
// measure too short for its own arrows takes them outside, pointing in, the text past the far one
function drawDimension(out: SheetDrawing, mark: Dimension, k: number, gap: number): void {
  let a = new Pt(mark.from.x * k, mark.from.y * k), b = new Pt(mark.to.x * k, mark.to.y * k);
  let span = dist(a, b);
  if (span < 1e-9) return;
  let u = mark.along ?? new Pt((b.x - a.x) / span, (b.y - a.y) / span);
  if ((b.x - a.x) * u.x + (b.y - a.y) * u.y < 0) u = new Pt(-u.x, -u.y);
  let n = new Pt(-u.y, u.x);
  let off = (mark.offset ?? 0) + (mark.through ? (mark.through.x * k - a.x) * n.x + (mark.through.y * k - a.y) * n.y : 0);
  let offB = off + (a.x - b.x) * n.x + (a.y - b.y) * n.y;
  let A = along(a, n, off), B = along(b, n, offB);
  let length = dist(A, B);
  if (length < 1e-9) return;
  for (let [foot, reach, end] of [[a, off, A], [b, offB, B]] as const) {
    if (Math.abs(reach) <= 1e-6) continue;
    let side = Math.sign(reach);
    out.paths.push(noteLine(along(foot, n, side * gap), along(end, n, side * EXTENSION.overrun)));
  }
  let label = mark.text ?? formatMm(length / k);
  let reading = u.x < -1e-9 || (Math.abs(u.x) <= 1e-9 && u.y < 0) ? new Pt(-u.x, -u.y) : u;
  let rotationDeg = Math.atan2(reading.y, reading.x) * 180 / Math.PI;
  let size = DRAWING_TEXT.label;
  if (length >= 2 * ARROW.length + 0.2) {
    out.paths.push(noteLine(A, B), arrowHead(A, new Pt(-u.x, -u.y)), arrowHead(B, u));
    let on = along(A, u, length * (mark.textAt ?? 0.5));
    out.texts.push(noteText(label, along(on, new Pt(-reading.y, reading.x), TEXT_GAP + size / 2), size, { rotationDeg }));
  } else {
    let reach = ARROW.length + ARROW.tail;
    out.paths.push(noteLine(along(A, u, -reach), A), noteLine(B, along(B, u, reach)), arrowHead(A, u), arrowHead(B, new Pt(-u.x, -u.y)));
    out.texts.push(noteText(label, along(B, u, reach + 0.8 + timesWidth(label, size) / 2), size, { rotationDeg }));
  }
}

function drawStation(out: SheetDrawing, mark: Station, k: number): void {
  let y = mark.y * k;
  out.paths.push(noteLine(new Pt(mark.from * k, y), new Pt(mark.to * k, y), true));
  let x = mark.from * k - 1.2;
  if (mark.label) out.texts.push(noteText(mark.label, new Pt(x, y), DRAWING_TEXT.label, { anchor: 'end' }));
  if (mark.sub) out.texts.push(noteText(mark.sub, new Pt(x, y - (mark.label ? DRAWING_TEXT.label : 0)), DRAWING_TEXT.small, { anchor: 'end' }));
}

function drawCallout(out: SheetDrawing, mark: Callout, k: number): void {
  let at = new Pt(mark.at.x * k, mark.at.y * k);
  let dx = mark.dx ?? 0, dy = mark.dy ?? 0;
  let from = new Pt(at.x + dx, at.y + dy);
  let reach = Math.hypot(dx, dy);
  if (!mark.bare && reach > ARROW.length) {
    out.paths.push(noteLine(from, at), arrowHead(at, new Pt(-dx / reach, -dy / reach)));
  }
  let anchor = mark.anchor ?? (dx > 0 ? 'start' : dx < 0 ? 'end' : 'middle');
  let x = from.x + (anchor === 'start' ? 0.8 : anchor === 'end' ? -0.8 : 0);
  out.texts.push(noteText(mark.text, new Pt(x, from.y + (mark.sub ? 1.4 : 0)), DRAWING_TEXT.label, { anchor }));
  if (mark.sub) out.texts.push(noteText(mark.sub, new Pt(x, from.y - 1.4), DRAWING_TEXT.small, { anchor }));
}

// values under a level baseline step down over as many lines, up to three, as keeps each clear of the next on its own
function drawOrdinates(out: SheetDrawing, mark: Ordinates, k: number): void {
  let origin = new Pt(mark.origin.x * k, mark.origin.y * k);
  let { axis, normal, stations } = mark;
  if (!stations.length) return;
  let length = (mark.length ?? Math.max(...stations.map(st => st.at))) * k;
  out.paths.push(noteLine(origin, along(origin, axis, length)));
  let level = Math.abs(normal.y) >= Math.abs(normal.x);
  let size = DRAWING_TEXT.label;
  let widest = Math.max(...stations.map(st => timesWidth(st.text ?? formatHeight(st.height), size)));
  let pitch = Math.min(...stations.slice(1).map((st, i) => Math.abs(st.at - stations[i].at) * k));
  let lines = mark.values === 'base' && level && stations.length > 1 ? Math.min(3, Math.max(1, Math.ceil((widest + 1) / pitch))) : 1;
  // a height below the baseline pushes every value under the lowest, so they stay on one line
  let dip = Math.max(0, ...stations.map(st => -st.height * k));
  let outward: 'start' | 'end' = normal.x > 0 ? 'start' : 'end';
  let inward: 'start' | 'end' = normal.x > 0 ? 'end' : 'start';
  stations.forEach((st, i) => {
    let base = along(origin, axis, st.at * k);
    let rise = st.height * k;
    let tip = along(base, normal, rise);
    if (Math.abs(rise) > 0.05) out.paths.push(noteLine(base, tip));
    let value = st.text ?? formatHeight(st.height);
    if (mark.values === 'base') {
      let drop = TEXT_GAP + 0.5 + dip + (i % lines) * (size + 0.4);
      if (level) out.texts.push(noteText(value, along(base, normal, -(drop + size / 2)), size));
      else out.texts.push(noteText(value, along(base, normal, -drop), size, { anchor: inward }));
    }
    if (mark.values === 'tip') {
      let past = along(base, normal, Math.max(rise, 0) + TEXT_GAP + 0.4);
      if (level) out.texts.push(noteText(value, along(past, normal, size / 2), size));
      else out.texts.push(noteText(value, past, size, { anchor: outward }));
    }
    if (mark.positions) {
      out.paths.push(noteLine(base, along(base, normal, -TICK.minor)));
      let under = along(base, normal, -(TICK.minor + TEXT_GAP));
      if (level) out.texts.push(noteText(formatMm(st.at), along(under, normal, -DRAWING_TEXT.small / 2), DRAWING_TEXT.small));
      else out.texts.push(noteText(formatMm(st.at), under, DRAWING_TEXT.small, { anchor: inward }));
    }
  });
}

function drawAngle(out: SheetDrawing, mark: Angle, k: number): void {
  let hub = { x: mark.at.x * k, y: mark.at.y * k, r: mark.radius * k };
  let { base, turn } = mark;
  out.paths.push(noteLine(new Pt(hub.x, hub.y), pointOnCircle({ ...hub, r: hub.r + EXTENSION.overrun }, base), true));
  if (Math.abs(turn) > 1e-6) out.paths.push(inkStroke(arcPathData(hub, hub.r, Math.min(base, base + turn), Math.max(base, base + turn)), 'note', true));
  // an arc too short for a head at each end goes without
  if (hub.r * Math.abs(turn) >= 2 * ARROW.length + 0.2) {
    let heading = base + turn + Math.sign(turn) * TURN.quarter;
    let back = base - Math.sign(turn) * TURN.quarter;
    out.paths.push(arrowHead(pointOnCircle(hub, base + turn), new Pt(Math.cos(heading), Math.sin(heading))));
    out.paths.push(arrowHead(pointOnCircle(hub, base), new Pt(Math.cos(back), Math.sin(back))));
  }
  let middle = base + turn / 2;
  let text = `${formatMm(turn / TURN.degree, 2)}°`;
  if (mark.dx !== undefined || mark.dy !== undefined) {
    drawCallout(out, { kind: 'callout', at: pointOnCircle(hub, middle), dx: mark.dx, dy: mark.dy, text }, 1);
    return;
  }
  let past = pointOnCircle({ ...hub, r: hub.r + TEXT_GAP + DRAWING_TEXT.label / 2 }, middle);
  let across = Math.cos(middle);
  out.texts.push(noteText(text, past, DRAWING_TEXT.label, { anchor: across > 0.3 ? 'start' : across < -0.3 ? 'end' : 'middle' }));
}

// marks in world mm, drawn 1 : `scale` in mm on the paper about the world's own origin. `gap` is
// what an extension line leaves between itself and the point it rises from
export function expandMarks(marks: SheetMark[], scale: number, gap = EXTENSION.gap): SheetDrawing {
  let out: SheetDrawing = { paths: [], texts: [] };
  let k = 1 / scale;
  for (let mark of marks) {
    if (mark.kind === 'dimension') drawDimension(out, mark, k, gap);
    else if (mark.kind === 'station') drawStation(out, mark, k);
    else if (mark.kind === 'callout') drawCallout(out, mark, k);
    else if (mark.kind === 'ordinates') drawOrdinates(out, mark, k);
    else drawAngle(out, mark, k);
  }
  return out;
}

export function drawView(view: SheetView, scale: number): SheetDrawing {
  let shrink: Matrix2D = [1 / scale, 0, 0, 1 / scale, 0, 0];
  let strokes = view.strokes.filter(s => s.d.trim()).map(s => {
    let ink = s.ink ?? 'subject';
    return inkStroke(transformPath(s.d, shrink), ink, (s.weight ?? (ink === 'subject' ? 'heavy' : 'light')) === 'light', s.dashed);
  });
  let marks = expandMarks(view.marks, scale);
  return { paths: [...strokes, ...marks.paths], texts: marks.texts };
}

type Box = { minX: number; maxX: number; minY: number; maxY: number };

// a text's box from Times' own widths, turned with the text
function textBox(t: SvgTextExport): Box {
  let size = t.fontSize ?? DRAWING_TEXT.label;
  let w = timesWidth(t.text, size);
  let from = t.anchor === 'start' ? 0 : t.anchor === 'end' ? -w : -w / 2;
  let a = (t.rotationDeg ?? 0) * Math.PI / 180;
  let corners = [[from, -size / 2], [from + w, -size / 2], [from + w, size / 2], [from, size / 2]]
    .map(([x, y]) => new Pt(t.x + x * Math.cos(a) - y * Math.sin(a), t.y + x * Math.sin(a) + y * Math.cos(a)));
  return { minX: Math.min(...corners.map(c => c.x)), maxX: Math.max(...corners.map(c => c.x)), minY: Math.min(...corners.map(c => c.y)), maxY: Math.max(...corners.map(c => c.y)) };
}

export function calcDrawingBounds(drawing: SheetDrawing): Box {
  let b = pathsBounds(drawing.paths.map(path => path.d));
  let boxes = [...(drawing.paths.length ? [b] : []), ...drawing.texts.map(textBox)];
  if (!boxes.length) return { minX: 0, maxX: 0, minY: 0, maxY: 0 };
  return {
    minX: Math.min(...boxes.map(box => box.minX)), maxX: Math.max(...boxes.map(box => box.maxX)),
    minY: Math.min(...boxes.map(box => box.minY)), maxY: Math.max(...boxes.map(box => box.maxY)),
  };
}

// the view at the largest of `scales` whose drawing, marks and all, fits w by h; the smallest
// there is when none does
export function fitView(source: SheetViewSource, w: number, h: number, scales = SHEET_SCALES): { drawing: SheetDrawing; bounds: Box; scale: number } {
  let fitted!: { drawing: SheetDrawing; bounds: Box; scale: number };
  for (let scale of scales) {
    let drawing = drawView(typeof source === 'function' ? source(scale) : source, scale);
    let bounds = calcDrawingBounds(drawing);
    fitted = { drawing, bounds, scale };
    if (bounds.maxX - bounds.minX <= w + 1e-6 && bounds.maxY - bounds.minY <= h + 1e-6) break;
  }
  return fitted;
}

function moveDrawing(drawing: SheetDrawing, dx: number, dy: number): SheetDrawing {
  return {
    paths: drawing.paths.map(path => ({ ...path, d: translatePath(path.d, dx, dy) })),
    texts: drawing.texts.map(t => ({ ...t, x: t.x + dx, y: t.y + dy })),
  };
}

// the wordmark the top bar shows, read from its own file in the file's units, y down: the first
// group's construction lines, stroked, and the second's mark and letters, filled
interface Logo { x: number; y: number; w: number; h: number; lines: { d: string; dash?: number[] }[]; fills: string[] }
function readLogo(svg: string): Logo {
  let [x, y, w, h] = svg.match(/viewBox="([^"]+)"/)![1].trim().split(/\s+/).map(Number);
  let [lines, fills] = svg.split('<g').slice(1).map(group => [...group.matchAll(/<(path|circle)\s([^>]*)\/>/g)].map(([, tag, attrs]) => {
    let attr = (name: string) => attrs.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];
    let d = tag === 'path' ? attr('d')! : pathFromCircle(new Circle(Number(attr('cx')), Number(attr('cy')), Number(attr('r'))));
    return { d, dash: attr('stroke-dasharray')?.split(/[\s,]+/).map(Number) };
  }));
  return { x, y, w, h, lines, fills: fills.map(shape => shape.d) };
}
const LOGO = readLogo(LOGO_SVG);

// the title block across the head of every page, two rows of fields, each a small label over its
// value: the wordmark, the title and when it was drawn, then the description and how to read the
// page. One size on every paper, so the narrowest still takes it
const BLOCK = { row: 8.4, label: 1.7, value: 2.8, title: 3.6, pad: 1.4, logo: 5.6, logoPad: 1, gap: 8, slack: 0.6 };

interface SheetField { label: string; value: string; size?: number; fit?: boolean }

// a field's label and value, the value cut short with an ellipsis where the cell is too narrow
function drawField(out: SheetDrawing, field: SheetField, x0: number, x1: number, top: number): void {
  let size = field.size ?? BLOCK.value;
  let room = x1 - x0 - 2 * BLOCK.pad;
  let shown = field.value;
  if (timesWidth(shown, size) > room) {
    while (shown && timesWidth(`${shown}...`, size) > room) shown = shown.slice(0, -1);
    shown = `${shown.trimEnd()}...`;
  }
  out.texts.push(noteText(field.label, new Pt(x0 + BLOCK.pad, top - BLOCK.pad - BLOCK.label / 2), BLOCK.label, { anchor: 'start' }));
  if (field.value) out.texts.push(noteText(shown, new Pt(x0 + BLOCK.pad, top - BLOCK.row + BLOCK.pad + size / 2), size, { anchor: 'start' }));
}

// a row of fields from x0 to x1, ruled apart: a field that `fit`s is as wide as what it says, at
// most half the row, and the rest share what is left
function drawFieldRow(out: SheetDrawing, fields: SheetField[], x0: number, x1: number, top: number): void {
  let fitted = fields.map(f => f.fit
    ? Math.min((x1 - x0) / 2, Math.max(timesWidth(f.label, BLOCK.label), timesWidth(f.value, f.size ?? BLOCK.value)) + 2 * BLOCK.pad + BLOCK.slack)
    : 0);
  let share = (x1 - x0 - fitted.reduce((a, b) => a + b, 0)) / Math.max(1, fields.filter(f => !f.fit).length);
  let x = x0;
  fields.forEach((field, i) => {
    let w = field.fit ? fitted[i] : share;
    if (x > x0) out.paths.push(noteLine(new Pt(x, top - BLOCK.row), new Pt(x, top)));
    drawField(out, field, x, x + w, top);
    x += w;
  });
}

// the paper a page is, by name where it is a standard one
function nameOfPaper(width: number, height: number): string {
  let format = Object.values(PAPER_FORMATS).find(f => Math.abs(f.width - Math.min(width, height)) < 0.5 && Math.abs(f.height - Math.max(width, height)) < 0.5);
  return format?.name ?? `${formatMm(width, 0)} × ${formatMm(height, 0)} mm`;
}

// the title block, in the sheet's frame (centred on x = 0, y up from the page's foot), and where the
// drawing area under it starts and ends, down from the page's top. A page drawn at full size says
// so, and what paper it prints on
function drawFrame(width: number, height: number, face: SheetFace, heading: SheetHeading, fullSize: boolean): { drawing: SheetDrawing; top: number; bottom: number } {
  let { margin } = face;
  let { row } = BLOCK;
  let drawing: SheetDrawing = { paths: [], texts: [] };
  let left = margin - width / 2;
  let right = width / 2 - margin;
  let top = height - margin;
  let mid = top - row;
  let foot = top - 2 * row;
  let split = left + BLOCK.logo * LOGO.w / LOGO.h + 2 * BLOCK.logoPad;

  drawing.paths.push(inkStroke(pathFromPolygon([new Pt(left, foot), new Pt(right, foot), new Pt(right, top), new Pt(left, top)]), 'note', false));
  drawing.paths.push(noteLine(new Pt(left, mid), new Pt(right, mid)), noteLine(new Pt(split, mid), new Pt(split, top)));

  let s = BLOCK.logo / LOGO.h;
  let place: Matrix2D = [s, 0, 0, -s, left + BLOCK.logoPad - LOGO.x * s, (top + mid) / 2 + BLOCK.logo / 2 + LOGO.y * s];
  for (let line of LOGO.lines) drawing.paths.push({ ...inkStroke(transformPath(line.d, place), 'note', true), ...(line.dash ? { dash: line.dash.map(v => +(v * s).toFixed(3)).join(' ') } : {}) });
  for (let d of LOGO.fills) drawing.paths.push({ d: transformPath(d, place), stroke: 'none', fill: SHEET.note, fillRule: 'nonzero', strokeWidth: 0 });

  drawFieldRow(drawing, [
    { label: 'TITLE', value: heading.title, size: BLOCK.title },
    { label: 'DATE', value: heading.date, fit: true },
    { label: 'VERSION', value: heading.version, fit: true },
  ], split, right, top);
  drawFieldRow(drawing, [
    { label: 'DESCRIPTION', value: heading.description },
    ...(heading.source ? [{ label: 'SOURCE', value: heading.source, fit: true }] : []),
    ...(fullSize ? [{ label: 'SCALE', value: '1:1', fit: true }, { label: 'PRINT', value: `${nameOfPaper(width, height)} at 100%`, fit: true }] : []),
    { label: 'UNITS', value: 'mm', fit: true },
  ], left, right, mid);
  return { drawing, top: margin + 2 * row + BLOCK.gap, bottom: height - margin };
}

const SCHEMATIC_FRAME = drawFrame(SCHEMATIC_PAPER.width, SCHEMATIC_PAPER.height, SCHEMATIC_FACE, { title: '', description: '', date: '', version: '' }, false);
// the schematic's drawing area, which a page's cells and tables are placed in
export const SCHEMATIC_AREA = { width: SCHEMATIC_PAPER.width - 2 * SCHEMATIC_FACE.margin, height: SCHEMATIC_FRAME.bottom - SCHEMATIC_FRAME.top } as const;

export const BLOCK_GAP = 6;
const ROW_PITCH = 1.85;
const TABLE_PAD = 1.4;

// one table, its columns of rows side by side and ruled across as one, a shorter column's cells
// left empty
function drawTable(columns: SheetRow[][], w: number, face: SheetFace): SheetDrawing {
  let pitch = face.text * ROW_PITCH;
  let n = Math.max(0, ...columns.map(rows => rows.length));
  let width = columns.length * w;
  let drawing: SheetDrawing = { paths: [], texts: [] };
  for (let i = 0; i <= n; i++) drawing.paths.push(noteLine(new Pt(0, -i * pitch), new Pt(width, -i * pitch)));
  for (let j = 0; j <= columns.length; j++) drawing.paths.push(noteLine(new Pt(j * w, 0), new Pt(j * w, -n * pitch)));
  columns.forEach((rows, j) => rows.forEach((row, i) => {
    let y = -(i + 0.5) * pitch;
    drawing.texts.push(noteText(row.label, new Pt(j * w + TABLE_PAD, y), face.text, { anchor: 'start' }));
    drawing.texts.push(noteText(row.value, new Pt((j + 1) * w - TABLE_PAD, y), face.text, { anchor: 'end' }));
  }));
  return drawing;
}

// one page of the schematic, A4 upright: each column's blocks one under the last, a view at its
// scale against the top left of what the column has left
export function buildSchematicPage(spec: SheetPageSpec, heading: SheetHeading): PaperPage {
  let { width, height } = SCHEMATIC_PAPER;
  let frame = drawFrame(width, height, SCHEMATIC_FACE, heading, false);
  let left = SCHEMATIC_FACE.margin - width / 2;
  let top = height - frame.top;
  let parts = [frame.drawing];
  for (let column of spec.columns) {
    let y = 0;
    for (let block of column.blocks) {
      if ('view' in block) {
        let { drawing, bounds } = fitView(block.view, column.w, Math.min(block.h, SCHEMATIC_AREA.height - y), block.scales);
        parts.push(moveDrawing(drawing, left + column.x - bounds.minX, top - y - bounds.maxY));
        y += bounds.maxY - bounds.minY + BLOCK_GAP;
      } else {
        let columns = block.tables.filter(rows => rows.length);
        if (columns.length) parts.push(moveDrawing(drawTable(columns, block.w, SCHEMATIC_FACE), left + column.x, top - y));
        y += Math.max(0, ...columns.map(rows => rows.length)) * SCHEMATIC_FACE.text * ROW_PITCH + BLOCK_GAP;
      }
    }
  }
  return { width, height, paths: parts.flatMap(part => part.paths), texts: parts.flatMap(part => part.texts) };
}

// one page of the scaled drawings: a drawing at full size, in its own frame (centred on x = 0, y up from
// 0), set in the middle of what the title block and the two scales leave of the page. The
// scales run down the left edge and along the bottom only, a tick every 10 mm and a longer one
// numbered every 50, counted from the drawing's own origin. The drawing takes the sheet's inks
// here: red, light where it is etched rather than cut, and its labels the drawing's text
export function buildDrawingPage(
  content: { width: number; height: number; paths: SvgPathExport[]; texts?: SvgTextExport[]; centreline?: boolean },
  page: { width: number; height: number },
  heading: SheetHeading,
): PaperPage {
  let { width, height } = page;
  let frame = drawFrame(width, height, DRAWING_FACE, heading, true);
  let size = DRAWING_TEXT.label;
  let axisX = DRAWING_FACE.margin + TICK.major + 0.5 + 2 * size;
  let axisY = frame.bottom - (TICK.major + 0.5 + size + 0.3);
  let right = width - DRAWING_FACE.margin;
  let originX = (axisX + right) / 2;
  let originY = axisY - (axisY - frame.top - content.height) / 2;
  // from the page, down from its top left, into the sheet's frame
  let onSheet = (x: number, y: number) => new Pt(x - width / 2, height - y);
  let shift = onSheet(originX, originY);

  let paths: SvgPathExport[] = [];
  let texts: SvgTextExport[] = [];
  if (content.centreline) paths.push(noteLine(onSheet(originX, Math.min(axisY, originY + 5)), onSheet(originX, Math.max(frame.top, originY - content.height - 5)), true));
  for (let path of content.paths) {
    paths.push({ ...inkStroke(path.d, 'subject', path.laser === 'etch'), transform: `translate(${shift.x} ${shift.y}) ${path.transform ?? ''}`.trim() });
  }
  for (let t of content.texts ?? []) texts.push(noteText(t.text, new Pt(t.x + shift.x, t.y + shift.y), size, { rotationDeg: t.rotationDeg }));

  paths.push(noteLine(onSheet(axisX, frame.top), onSheet(axisX, axisY)), noteLine(onSheet(axisX, axisY), onSheet(right, axisY)));
  for (let mm = Math.ceil((originY - axisY) / 10) * 10; mm <= originY - frame.top; mm += 10) {
    let y = originY - mm;
    let major = mm % 50 === 0;
    paths.push(noteLine(onSheet(axisX, y), onSheet(axisX - (major ? TICK.major : TICK.minor), y)));
    if (major) texts.push(noteText(String(mm), onSheet(axisX - TICK.major - 0.5, y), size, { anchor: 'end' }));
  }
  for (let mm = Math.ceil((axisX - originX) / 10) * 10; mm <= right - originX; mm += 10) {
    let x = originX + mm;
    let major = mm % 50 === 0;
    paths.push(noteLine(onSheet(x, axisY), onSheet(x, axisY + (major ? TICK.major : TICK.minor))));
    if (major) texts.push(noteText(String(Math.abs(mm)), onSheet(x, axisY + TICK.major + 0.5 + size / 2), size));
  }
  return { width, height, paths: [...frame.drawing.paths, ...paths], texts: [...frame.drawing.texts, ...texts] };
}
