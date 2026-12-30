import { Component, OnDestroy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { clamp, normalizeDegrees, smoothstep, TURN } from '../../../../helpers/math/simpleGeometry';
import {
  buildProjection, calcGraphSamples, calcHalfChord, isInsideCrossings, isOnOrInsideCrossings, makeMonotoneSpline, makeNaturalSpline, outlineCrossingsAtY,
  outlineDistanceAt, polylineCrossingsAtY, projectedBounds,
} from '../../../../helpers/math/vibeMath';
import {
  buildCrownProfile, calcChannelHalfWidth, calcChordTrust, calcCrownKnotHeight, calcCrownOffsetTrust, catenarySideZAt, channelProfileZAt,
  CrownEnd, CrownFrame, cycloidZAt, solveArchTakeoff,
} from '../../../../helpers/math/archMath';
import { pathFromPolygon, pathFromPolyline, projectedPath, samplePathToPolyline } from '../../../../helpers/math/pathMath';
import { buildContourRings, buildWireframe, buildWireframeStrip, RowSampledField, WireframeGeometry, WireframeStrip } from '../../../../helpers/math/pathVibes';
import {
  renderCircle, renderDashedLine, renderDragFrame, renderFilledPath, renderPath, renderPointHalo, renderSegment, renderSheetMarks, renderSolveFailures, renderTranslatedLayers,
} from '../../../../helpers/renderFuncs';
import { formatMm, SheetMark } from '../../../../helpers/sheetDraft';
import { DraftError, needFields, readFailure, reportFailures } from '../../../../helpers/validators';
import { readWorkingState, writeWorkingState } from '../../../../helpers/workingStorage';
import { TooltipDirective } from '../../../../docs/tooltips';
import { Circle, Pt, Pt3D } from '../../../../models/types';
import { warn } from '../../../../shared/message-emitter';
import { NumberStepperDirective } from '../../../../shared/number-stepper';
import { applyRowMove, RowMove, RowReorderDirective, rowsWithMarker } from '../../../../shared/row-reorder';
import { DASH, STROKE_WEIGHT } from '../../../../theme/palettes';
import { PanelPalette, ThemeService } from '../../../../theme/theme.service';
import {
  CrossArchParams,
  CrossShapeParams,
  CrossStationParams,
  RenderLayer,
  TakeoffParams,
  ViolinFamilyParams,
  ViolinFamilyToggleKey,
} from '../../violin-family-types';
import { PanelComponentBase } from '../panel-component-base';
import { updateSolved } from '../../violin-family-solved';
import { familyStandards } from '../../violin-family-seed';
import {
  ArchTakeoff,
  CrossArchingSolve,
  CrossArchKnot,
  CrossArchRow,
  CrossArchSection,
  LongArchingSolve,
  PlateContourSolve,
  Plate,
  PlateArchingSolve,
  PlateSurface,
  SurfaceGouge,
  SurfaceRow,
  ThicknessField,
} from '../../violin-family-solves';
import { calcTakeoffPoint, renderFluting, solvedFluting } from '../fluting-panel/fluting-panel';
import { definePurflingPath, renderPlateContour, solvedPlateContour, PLATE_LAYOUT_GAP } from '../plate-contour-panel/plate-contour-panel';
import { innerSurfaceZAt, isThicknessFieldHeld, solvedGraduation, solvedThicknessField } from '../graduation-panel/graduation-panel';
import { renderFholes } from '../fhole-contours-panel/fhole-contours-panel';
import { solveMainBouts } from '../main-bouts-panel/main-bouts-panel';
import { calcCornerPoints, solveCorners, solvedRibArcs } from '../corners-panel/corners-panel';
import {
  BACK_ARCH_INK, calcSideViewOffsetX, CHANNEL_INK, longArchHeightAt, renderBodySideProfile, ribHeightAt, solveLongArching, TOP_ARCH_INK,
} from '../long-arching-panel/long-arching-panel';
import { crossArchKink, drawFirst, needsValue, outOfRange, pointOnJoint, stationsOverlap, tooLarge, tooSmall } from '../../../../docs/messages';
import { IconDirective } from '../../../../icons/icon.directive';

// The crown across the plate, and the surface the whole arching comes to. The maker authors only
// the crown; where it stops, the run-out into the channel, is solved the way the long arch's ends
// are. A plate's crown is one shape everywhere unless stations are set, which it then ramps
// through. The surface is a height field z(x, y): the channel cut first at the gouge's own section,
// measured by true distance to its centreline so it is one gouge wide the whole way round, the
// arch inboard of where it lands. The wedge of land the channel leaves at each corner stays as cut,
// for the maker to take down by hand.
//
// Panel and solve, then the crown (knots, the ramp between stations, the section at a station),
// then the surface (rows, heights, sampling), then the renders.

// a range thumb's width in the px the browser draws it, so a tick sits over the value it names
const TICK_THUMB_PX = 14;
const PLATE_DEG_PER_PX = 0.4;
const VIEW_KEY = 'violinFamilyCrossArchingView';

export type OverlayMode = 'none' | 'contours' | 'wireframe';

// where the panel is looking: the station, which plate shows which overlay, and the overlay's
// rotation. The panel's own, kept for the session, never on the file
interface CrossArchingView {
  cursorY: number | null;
  overlay: Record<Plate, OverlayMode>;
  rotX: number;
  rotY: number;
  rotZ: number;
}

// a plate's inside at a station, measured from the plate's outer edge level as the outer surface is:
// where its glue flat ends, and the carved curve between, empty where the flat runs right across
export interface PlateInside { flatEnd: number; pts: Pt[] }
interface SlicedInside { surface: PlateSurface; field: ThicknessField; y: number; inside: PlateInside }
export interface ContourLevel { level: number; rings: Pt3D[][] }
export interface SurfaceContours { levels: ContourLevel[]; outline: Pt3D[] }

// what has been sampled off one plate's surface, kept while that surface object stands
interface Sampled {
  surface: PlateSurface;
  contours: SurfaceContours | null;
  wireframe: WireframeGeometry | null;
}

@Component({
  selector: 'app-vf-cross-arching-panel',
  imports: [FormsModule, IconDirective, NumberStepperDirective, RowReorderDirective, TooltipDirective],
  templateUrl: './cross-arching-panel.html',
  styleUrls: ['../../../../sidebar.css', '../../violin-family.css'],
})
export class CrossArchingPanel extends PanelComponentBase<{ plate: Plate; index: number }> implements OnDestroy {
  static readonly renderToggles: readonly ViolinFamilyToggleKey[] = ['showMeasurements', 'showModuleArcs', 'showPlateInside'];
  protected readonly pal = ThemeService.getPalette('iceAndFire');
  protected readonly plates: readonly Plate[] = ['top', 'back'];
  protected readonly rows = rowsWithMarker;

  // what the last draw solved; the template's readouts and reportSolveFailures() read it
  s!: CrossArchingSolve;
  section: Record<Plate, CrossArchSection | null> = { top: null, back: null };

  view: CrossArchingView = { cursorY: null, overlay: { top: 'none', back: 'none' }, rotX: -30, rotY: -10, rotZ: 0 };
  private sampled: Record<Plate, Sampled | null> = { top: null, back: null };
  // the rib outline the section's box is cut from, sampled once per plate contour solve
  private ribOutline: { for: PlateContourSolve; glueInset: number; poly: Pt[] | null; gluePoly: Pt[] | null } | null = null;
  // the plates' insides as last sliced. An edit that clears a thickness field is drawn at once with
  // the glue flats alone, and the fields (about 100ms) solve once the drawing settles
  private insides: Record<Plate, SlicedInside | null> = { top: null, back: null };
  private insideTimer: ReturnType<typeof setTimeout> | undefined;
  private insideDue = true;
  dragging = false;
  private dragLast = { x: 0, y: 0 };

  override ngOnInit(): void {
    try {
      this.view = { ...this.view, ...JSON.parse(readWorkingState(VIEW_KEY) ?? '{}') };
    } catch { /* a fresh tab */ }
    // first open sights the waist
    this.view.cursorY ??= Math.round(this.params.bouts!.C0Y);
    super.ngOnInit();
  }

  ngOnDestroy(): void {
    clearTimeout(this.insideTimer);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
  }

  reportSolveFailures(): void {
    reportFailures(this.s.failures, 'Cross arching');
    // under a title of its own, or it would take the place of the failures'
    if (this.s.kinks.length) warn(this.s.kinks.join('\n'), 'Cross arching kink');
  }

  protected buildCanvasLayers(): RenderLayer[] {
    let p = this.params;
    let pc = solvedPlateContour(p)!;
    let f = solvedFluting(p)!;
    let a = solveLongArching(p)!;
    let sideX = calcSideViewOffsetX(p);
    let s = this.s = solvedCrossArching(p)!;
    this.shownFailures = s.failures;
    let y = this.cursorY;
    for (let plate of this.plates) {
      let surface = s[plate];
      this.section[plate] = surface ? sectionAt(surface, y) : null;
      if (surface && this.sampled[plate]?.surface !== surface) this.sampled[plate] = { surface, contours: null, wireframe: null };
      if (!surface) this.sampled[plate] = null;
    }
    let glueInset = calcGlueInset(p);
    if (this.ribOutline?.for !== pc || this.ribOutline.glueInset !== glueInset) {
      let rib = solvedRibArcs(p);
      let path = rib ? definePurflingPath(p, rib, 0) : null;
      let gluePath = rib ? definePurflingPath(p, rib, -glueInset) : null;
      this.ribOutline = {
        for: pc, glueInset,
        poly: path ? samplePathToPolyline(path) : null,
        gluePoly: gluePath ? samplePathToPolyline(gluePath) : null,
      };
    }
    let dx = -p.body.width * PLATE_LAYOUT_GAP;
    let sideReach = sideX + Math.max(a.ribs?.zLower ?? 0, a.ribs?.zUpper ?? 0) + p.arching!.top.thickness + p.arching!.top.long.height + STATION_LINE_OVERRUN_MM;
    let stationLine = renderDashedLine(new Pt(dx - p.body.width / 2 - STATION_LINE_OVERRUN_MM, y), new Pt(sideReach, y), this.pal.neutral, DASH.guide, STROKE_WEIGHT.section, 0.7);
    let side = renderBodySideProfile(p, a, pc, this.pal, false, { ground: true, fluting: true });
    let shown = { top: this.shown('top'), back: this.shown('back') };
    let runs = { top: s.top ? calcSectionRuns(s.top, y) : [], back: s.back ? calcSectionRuns(s.back, y) : [] };
    let section = renderCrossSection(p, s, a, this.ribOutline.poly, this.ribOutline.gluePoly, y, this.pal, {
      highlight: this.highlightedPart?.key ?? null, showArcs: this.flags.showModuleArcs, measureScale: this.flags.showMeasurements ? this.bodyScale : null, shown, sections: this.section, runs,
      insides: this.flags.showPlateInside ? this.sliceInsides(s, y) : { top: null, back: null },
    });

    let layers = [
      renderPlateContour(p, pc, this.pal, this.flags, false),
      renderFluting(p, f, this.pal, false),
      renderFholes(p, this.pal),
      renderTranslatedLayers([side], sideX),
      stationLine,
      renderPlanArch(runs.top, 'top', 0, y, this.pal),
      renderPlanArch(runs.back, 'back', dx, y, this.pal),
      section,
    ];
    for (let plate of this.plates) {
      let mode = this.view.overlay[plate];
      let c = this.sampled[plate];
      if (mode === 'none' || !c) continue;
      let geometry = mode === 'contours' ? this.contoursOf(plate, c) : this.wireframeOf(c);
      layers.push(renderSurfaceOverlay(p, plate, c.surface, geometry, this.view, y, this.pal, this.dragging, this.onPointerDown));
    }
    layers.push(renderSolveFailures(s.failures, this.pal.alert));
    return layers;
  }

  private sliceInsides(s: CrossArchingSolve, y: number): Record<Plate, PlateInside | null> {
    let p = this.params;
    clearTimeout(this.insideTimer);
    if (!this.insideDue && !isThicknessFieldHeld(p)) {
      this.insideTimer = setTimeout(() => {
        this.insideDue = true;
        this.drawCanvas();
      }, INSIDE_SETTLE_MS);
      return { top: null, back: null };
    }
    this.insideDue = false;
    for (let plate of this.plates) {
      let surface = s[plate];
      let field = solvedThicknessField(p, plate);
      let held = this.insides[plate];
      if (!surface || !field) this.insides[plate] = null;
      else if (held?.surface !== surface || held.field !== field || held.y !== y) {
        this.insides[plate] = { surface, field, y, inside: calcPlateInside(p, plate, surface, field, y) };
      }
    }
    return { top: this.insides.top?.inside ?? null, back: this.insides.back?.inside ?? null };
  }

  // sampled once per surface and kept, which is what makes a rotation drag cheap
  private contoursOf(plate: Plate, c: Sampled): SurfaceContours {
    if (!c.contours) {
      let { stepMm, gridMm } = calcContourSampleSteps(this.params, this.params.arching![plate].long.height);
      c.contours = buildSurfaceContours(this.params, c.surface, stepMm, gridMm);
    }
    return c.contours;
  }

  private wireframeOf(c: Sampled): WireframeGeometry {
    if (!c.wireframe) {
      let { stationStepMm, sampleStepMm } = calcWireframeSampleSteps(this.params);
      c.wireframe = buildWireframe(buildSurfaceField(c.surface), this.params.body.height, stationStepMm, sampleStepMm);
    }
    return c.wireframe;
  }

  // the cursor runs the whole body, both ends included: there is no plate at either end, so those
  // two positions draw nothing rather than a section a millimetre wide
  get cursorY(): number {
    return clamp(this.view.cursorY ?? 0, 0, this.params.body.height);
  }

  // moving the cursor changes no params: the surfaces stand and only the section re-slices
  setCursor(mm: number): void {
    if (!Number.isFinite(mm)) return;
    this.view.cursorY = clamp(mm, 0, this.params.body.height);
    this.saveView();
    this.drawCanvas();
  }

  jumpTo(y: number): void {
    this.setCursor(Math.round(y));
  }

  // a station at the very ends would be outside the body's interior knots
  get stationable(): boolean {
    return this.cursorY >= STATION_MARGIN_MM && this.cursorY <= this.params.body.height - STATION_MARGIN_MM;
  }

  // the body's landmarks under the slider, the same five the sections are sighted against
  get landmarks(): { label: string; title: string; y: number; left: string }[] {
    return calcBodyLandmarks(this.params).map(m => ({ label: m.code, title: `${m.name}, ${m.y}mm`, y: m.y, left: this.trackOffset(m.y) }));
  }

  // the stations already set, a chevron per plate in that plate's ink, stacked where both plates
  // carry one at the same height
  get stationMarks(): { key: string; y: number; title: string; left: string; inks: string[] }[] {
    let byY = new Map<string, { y: number; names: string[]; inks: string[] }>();
    for (let plate of this.plates) {
      for (let st of this.params.arching![plate].cross.stations) {
        let key = st.y.toFixed(2);
        let entry = byY.get(key) ?? { y: st.y, names: [], inks: [] };
        entry.names.push(plate === 'top' ? 'Top Plate' : 'Back Plate');
        entry.inks.push(this.pal.ink(plate === 'top' ? TOP_ARCH_INK : BACK_ARCH_INK));
        byY.set(key, entry);
      }
    }
    return [...byY].sort((a, b) => a[1].y - b[1].y).map(([key, e]) => ({
      key, y: e.y, inks: e.inks, title: `${e.names.join(' + ')} station, ${+e.y.toFixed(1)}mm`, left: this.trackOffset(e.y),
    }));
  }

  // the thumb's centre never reaches either end of the track, so a plain percentage drifts at both
  private trackOffset(y: number): string {
    let t = clamp(y, 0, this.params.body.height) / this.params.body.height;
    return `calc(${TICK_THUMB_PX / 2}px + (100% - ${TICK_THUMB_PX}px) * ${t})`;
  }

  stationAt(plate: Plate): CrossStationParams | undefined {
    return this.params.arching![plate].cross.stations.find(st => Math.abs(st.y - this.cursorY) <= STATION_MERGE_EPS_MM);
  }

  // the shape the plate's fields edit: the station under the cursor, or the base shape while the
  // plate has none, which is then the shape everywhere. Between stations the fields are readouts
  // of the nearest shape until one is set here
  active(plate: Plate): CrossShapeParams | null {
    let cross = this.params.arching![plate].cross;
    return this.stationAt(plate) ?? (cross.stations.length ? null : cross);
  }

  shown(plate: Plate): CrossShapeParams {
    return this.active(plate) ?? calcNearestCrossArchShape(this.params.arching![plate].cross, this.cursorY, this.params.body.height);
  }

  shownLabel(plate: Plate): string {
    let y = (this.shown(plate) as CrossStationParams).y;
    return y === undefined ? 'the base shape' : `station ${y}mm`;
  }

  // where the shape on show sits in the params, as a failure's field names it
  shownPath(plate: Plate): string {
    let i = this.params.arching![plate].cross.stations.indexOf(this.shown(plate) as CrossStationParams);
    return `arching.${plate}.cross` + (i < 0 ? '' : `.stations[${i}]`);
  }

  // a station can fail while the fields show another
  isStationFailed(plate: Plate, index: number): boolean {
    return this.shownFailures.some(f => f.field?.startsWith(`arching.${plate}.cross.stations[${index}].`));
  }

  // pins the shape shown here as a station, so later edits to the base leave it alone
  setStation(plate: Plate): void {
    let cross = this.params.arching![plate].cross;
    let shape = this.shown(plate);
    cross.stations.push({ y: this.cursorY, d: shape.d, pct: shape.pct, peak: shape.peak, peakRow: shape.peakRow, points: shape.points.map(pt => ({ ...pt })) });
    cross.stations.sort((a, b) => a.y - b.y);
    this.recordEditAndRedraw();
  }

  removeStation(plate: Plate, index: number): void {
    this.params.arching![plate].cross.stations.splice(index, 1);
    this.recordEditAndRedraw();
  }

  // partway from the outermost point toward the channel, half its height, mirrored
  addPoint(plate: Plate): void {
    let shape = this.active(plate);
    if (!shape) return;
    let outermost = shape.points.reduce((m, pt) => Math.max(m, Math.abs(pt.x - 50)), 0);
    let outer = shape.points.find(pt => Math.abs(pt.x - 50) === outermost);
    let x = outermost > 0 ? (outermost + 50) / 2 : 25;
    shape.points.push({ x: +(50 + x).toFixed(0), z: +((outer?.z ?? 100) / 2).toFixed(0), mirror: true });
    this.recordEditAndRedraw();
  }

  // the crown keeps its place between the same points
  removePoint(plate: Plate, index: number): void {
    let shape = this.active(plate);
    if (!shape) return;
    if (index < (shape.peakRow ?? 0)) shape.peakRow!--;
    shape.points.splice(index, 1);
    this.recordEditAndRedraw();
  }

  // bass side first
  sortPoints(plate: Plate): void {
    let shape = this.active(plate);
    if (!shape) return;
    shape.points.sort((a, b) => a.x - b.x);
    shape.peakRow = shape.points.filter(pt => pt.x < shape.peak).length;
    this.recordEditAndRedraw();
  }

  moveRow(plate: Plate, move: RowMove): void {
    let shape = this.active(plate);
    if (!shape) return;
    shape.peakRow = applyRowMove(shape.points, shape.peakRow ?? 0, move);
    this.recordEditAndRedraw();
  }

  zFloor(plate: Plate): number {
    let pa = this.params.arching![plate];
    return calcCrownFloor(pa.thickness, pa.long.height);
  }

  pctMax(plate: Plate): number {
    return calcCycloidPctMax(this.params.arching![plate].thickness, this.params.arching![plate].long.height);
  }

  // one overlay at a time across both plates: the sampling is the costly part
  toggleOverlay(plate: Plate, mode: OverlayMode): void {
    let other: Plate = plate === 'top' ? 'back' : 'top';
    let next = this.view.overlay[plate] === mode ? 'none' : mode;
    this.view.overlay[plate] = next;
    if (next !== 'none') this.view.overlay[other] = 'none';
    this.saveView();
    this.drawCanvas();
  }

  highlightArchPoint(plate: Plate, index: number): void {
    this.highlightPart({ plate, index });
  }

  private saveView(): void {
    writeWorkingState(VIEW_KEY, JSON.stringify(this.view));
  }

  // the drag-to-rotate frame around an overlay: horizontal drag yaws, vertical pitches. The canvas
  // rebuilds the frame every tick, so the move and up listeners live on the window
  onPointerDown = (event: PointerEvent): void => {
    event.stopPropagation();
    event.preventDefault();
    this.dragging = true;
    this.dragLast = { x: event.clientX, y: event.clientY };
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
  };

  private onPointerMove = (event: PointerEvent): void => {
    let dx = event.clientX - this.dragLast.x, dy = event.clientY - this.dragLast.y;
    this.dragLast = { x: event.clientX, y: event.clientY };
    this.view.rotY = normalizeDegrees(this.view.rotY + dx * PLATE_DEG_PER_PX);
    this.view.rotX = clamp(this.view.rotX - dy * PLATE_DEG_PER_PX, -90, 90);
    this.drawCanvas();
  };

  private onPointerUp = (): void => {
    this.dragging = false;
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    this.saveView();
    this.drawCanvas();
  };
}

// both plates' surfaces from the params, calculated at every call (~3ms a plate, ~50 for an uneven
// spline, most of it the look for kinks) and never writing to them. Everything but a spec reads
// solvedCrossArching() rather than calling this
export function solveCrossArching(p: ViolinFamilyParams): CrossArchingSolve | null {
  if (!p.arching || !p.fluting) return null;
  let top = solvePlateArching(p, 'top');
  let back = solvePlateArching(p, 'back');
  return { top: top.surface, back: back.surface, kinks: [...top.kinks, ...back.kinks], failures: [...top.failures, ...back.failures] };
}

function solvePlateArching(p: ViolinFamilyParams, plate: Plate): PlateArchingSolve {
  let s: PlateArchingSolve = { surface: null, kinks: [], failures: [] };
  try { solvePlateSurface(p, plate, s); } catch (e) { s.failures.push(readFailure(e, plate === 'top' ? 'Top plate' : 'Back plate')); }
  return s;
}

// one plate's surface from the loops the earlier stages solved, the gouge and the crown; a plate
// whose crown fields don't make a shape has no surface and says why. A plate whose long arch
// failed still has its channel, cut before any arching exists
function solvePlateSurface(p: ViolinFamilyParams, plate: Plate, s: PlateArchingSolve): void {
  let { thickness, long, cross } = p.arching![plate];
  let label = plate === 'top' ? 'Top plate' : 'Back plate';
  let f = solvedFluting(p)!;
  let pc = solvedPlateContour(p)!;
  let channel = f[plate];
  let outline = plate === 'top' ? pc.top : pc.back;
  let outlinePieces = plate === 'top' ? pc.topPieces : pc.backPieces;
  if (!channel || !outline || !outlinePieces || !f.flutingEdgePieces) throw new DraftError(drawFirst(label, 'fluting'), 'fluting');
  if (!(thickness > 0 && long.height > 0)) throw new DraftError(drawFirst(label, 'long arch'), `arching.${plate}.long`);

  let zFloor = calcCrownFloor(thickness, long.height);
  let pctMax = calcCycloidPctMax(thickness, long.height);
  // the base shape, then each station's
  for (let [i, { d, pct, peak, points }] of [cross, ...cross.stations].entries()) {
    let path = `arching.${plate}.cross` + (i === 0 ? '' : `.stations[${i - 1}]`);
    // a cleared field reads as 0 against a range, so it is asked for first
    needFields(label, path, { d, pct, peak });
    for (let [j, { x, z }] of points.entries()) needFields(label, `${path}.points[${j}]`, { x, z });
    if (cross.type === 'cycloid') {
      if (!(d >= 0 && d <= 100)) throw new DraftError(outOfRange(label, 'curtate', 0, 100, '%'), `${path}.d`);
      if (!(pct >= 5 && pct <= pctMax)) throw new DraftError(outOfRange(label, 'roll', 5, pctMax, '%'), `${path}.pct`);
    }
    if (cross.type === 'spline') {
      if (!(peak >= 30 && peak <= 70)) throw new DraftError(outOfRange(label, 'peak', 30, 70, '%'), `${path}.peak`);
      for (let [j, { x, z }] of points.entries()) {
        if (!(x >= 0 && x <= 100)) throw new DraftError(outOfRange(label, "a point's position", 0, 100, '%'), `${path}.points[${j}].x`);
        if (Math.abs(x - 50) < 1) throw new DraftError(pointOnJoint(label), `${path}.points[${j}].x`);
        if (!(z <= 100)) throw new DraftError(tooLarge(label, "a point's height", 100, '%'), `${path}.points[${j}].z`);
        if (!(z >= zFloor)) throw new DraftError(tooSmall(label, "a point's height", zFloor, '%'), `${path}.points[${j}].z`);
      }
    }
  }
  let lastStationY = p.body.height - STATION_MARGIN_MM;
  for (let [i, { y }] of cross.stations.entries()) {
    let path = `arching.${plate}.cross.stations[${i}].y`;
    if (!Number.isFinite(y)) throw new DraftError(needsValue(label, "every station's position"), path);
    if (!(y >= STATION_MARGIN_MM && y <= lastStationY)) throw new DraftError(outOfRange(label, "a station's position", STATION_MARGIN_MM, lastStationY, 'mm'), path);
    if (cross.stations.some((other, j) => j !== i && Math.abs(other.y - y) <= STATION_MERGE_EPS_MM)) throw new DraftError(stationsOverlap(label, y), path);
  }

  let { width, depth, cBoutWidth } = p.fluting![plate];
  let surface = s.surface = {
    outline: samplePathToPolyline(outline),
    outlinePieces,
    flutingEdgePieces: f.flutingEdgePieces,
    centerPieces: channel.centerPieces,
    gouge: { width, depth, cBoutWidth, ...calcGougeEase(p, plate) },
    resolveCross: buildCrossArchResolver(cross, p.body.height),
    longArch: solveLongArching(p)![plate],
  };
  if (!surface.longArch) return;
  let { kink, y } = calcSharpestKink(surface, p.body.height);
  if (kink >= KINK_MIN) s.kinks.push(crossArchKink(label, cross.type, kink / TURN.degree, y));
}

// both plates' surfaces as held on the params, each solved first if an edit has cleared it. The
// plates are held apart, so an edit to one's arch leaves the other's surface standing
export function solvedCrossArching(p: ViolinFamilyParams): CrossArchingSolve | null {
  if (!p.arching || !p.fluting) return null;
  updateSolved(p);
  let top = p.solved!.crossArchingTop;
  let back = p.solved!.crossArchingBack;
  if (top.solve === undefined) top.solve = solvePlateArching(p, 'top');
  if (back.solve === undefined) back.solve = solvePlateArching(p, 'back');
  return { top: top.solve.surface, back: back.solve.surface, kinks: [...top.solve.kinks, ...back.solve.kinks], failures: [...top.solve.failures, ...back.solve.failures] };
}

// two stations closer than this are the same station; stations are held this far inside the ends
export const STATION_MERGE_EPS_MM = 0.5;
export const STATION_MARGIN_MM = 1;
const STATION_LINE_OVERRUN_MM = 10;

// the lowest a point may dip, % of the arch height: the plate's thickness
export function calcCrownFloor(thickness: number, archHeight: number): number {
  return -100 * thickness / Math.max(archHeight, thickness);
}

// past 1 the window runs beyond the cusp, so the ends curl under the takeoff; 1.5 dips a full rise
export const CYCLOID_MAX_PCT = 1.5;

// past 100% the ends dip by tan²(q·π/2) of the rise for q = pct - 1; held where that dip reaches the
// plate's thickness, like a point's height floor
export function calcCycloidPctMax(thickness: number, archHeight: number): number {
  let dip = thickness / Math.max(archHeight, thickness);
  return Math.round(100 * Math.min(1 + (2 / Math.PI) * Math.atan(Math.sqrt(dip)), CYCLOID_MAX_PCT));
}

// a named position along the body a maker sights a section against: the two widest points, the
// two corners and the waist, all already in the recipe rather than read back off the outline.
// One outside the body is dropped, not clamped
export interface BodyLandmark { code: 'LB' | 'LC' | 'C' | 'UC' | 'UB'; name: string; y: number }

export function calcBodyLandmarks(p: ViolinFamilyParams): BodyLandmark[] {
  let m = solveMainBouts(p);
  let ends = calcCornerPoints(p);
  let cornerless = p.corners?.cornerless;
  let marks: { code: BodyLandmark['code']; name: string; y: number | undefined }[] = [
    { code: 'LB', name: 'Widest point of the lower bout', y: m?.L1?.y },
    { code: 'LC', name: cornerless ? 'Lower end of the center bout' : 'Lower corner', y: ends?.lower.y },
    { code: 'C', name: 'Narrowest point of the center bout', y: solveCorners(p)?.C0?.y ?? p.bouts?.C0Y },
    { code: 'UC', name: cornerless ? 'Upper end of the center bout' : 'Upper corner', y: ends?.upper.y },
    { code: 'UB', name: 'Widest point of the upper bout', y: m?.U1?.y },
  ];
  let lo = 1, hi = p.body.height - 1;
  if (hi <= lo) return [];
  return marks
    .filter((k): k is BodyLandmark => Number.isFinite(k.y) && k.y! > lo && k.y! < hi)
    .map(k => ({ code: k.code, name: k.name, y: Math.round(k.y) }));
}

// a crown shape in the solver's terms: fractions, a point's x signed by the side it sits on
export type CrossArchShape =
  | { type: 'catenary'; y?: number }
  | { type: 'cycloid'; d: number; pct: number; y?: number }
  | { type: 'spline'; points: { x: number; z: number; mirror: boolean }[]; peak: number; y?: number };

export function calcCrossArchShape(c: CrossShapeParams, type: CrossArchParams['type'], y?: number): CrossArchShape {
  switch (type) {
    case 'catenary': return { type, y };
    case 'cycloid': return { type, d: c.d / 100, pct: c.pct / 100, y };
    case 'spline': return { type, peak: c.peak / 100, points: c.points.map(pt => ({ x: (pt.x - 50) / 50, z: pt.z / 100, mirror: pt.mirror })), y };
  }
}

// how many knots a cycloid crown is sampled into; the last sits at N/(N+1) of the way to the
// takeoff, leaving the final stretch into the channel to the solve
const CYCLOID_CROWN_KNOTS = 24;

// a shape's knots on one side, unsigned and sorted outward. Fractions of the station's own half
// width and arch height, so the shape means the same wherever it is carried; two at one position
// collapse to the first
export function calcCrossArchKnots(shape: CrossArchShape, side: 1 | -1): CrossArchKnot[] {
  if (shape.type === 'cycloid') return calcCycloidCrownKnots(shape.d, shape.pct);
  if (shape.type === 'catenary') return [];
  let out: CrossArchKnot[] = [];
  for (let pt of shape.points) {
    if (Math.sign(pt.x) !== side && !pt.mirror) continue;
    let x = Math.abs(pt.x);
    if (x <= 1e-6) continue;
    out.push({ x, z: pt.z });
  }
  out.sort((a, b) => a.x - b.x);
  return out.filter((k, i) => i === 0 || k.x - out[i - 1].x > 1e-6);
}

// half a cycloid sampled into the knots an authored crown carries, crown outward, so everything
// downstream works from one knot list whatever curve made it. The spline through these cannot
// overshoot, where a true d = 1 cusp has an infinite edge slope for the solve to run into
function calcCycloidCrownKnots(d: number, pct: number): CrossArchKnot[] {
  let n = CYCLOID_CROWN_KNOTS;
  let out: CrossArchKnot[] = [];
  for (let i = 1; i <= n; i++) {
    let x = i / (n + 1);
    out.push({ x, z: clamp(cycloidZAt(1, 1, d, 0.5 * (1 - x), pct), -1, 1) });
  }
  return out;
}

// the shape nearest a body position: the base, which anchors both ends, or the closest station.
// For the panel's readout between stations; the surface there is a ramp of its neighbours
export function calcNearestCrossArchShape(cross: CrossArchParams, y: number, bodyHeight: number): CrossShapeParams {
  let best: CrossShapeParams = cross;
  let bestDist = Math.min(y, bodyHeight - y);
  for (let st of cross.stations) {
    let d = Math.abs(st.y - y);
    if (d < bestDist) { bestDist = d; best = st; }
  }
  return best;
}

// a shape's height fraction as a function of position fraction, anchored at the crown (0, 1) and
// at the channel's inner edge (1, 0): descending toward the channel past its outermost knot, which
// is what the shape does out there, rather than holding flat and inventing a plateau
function buildKnotCurve(knots: CrossArchKnot[]): (x: number) => number {
  let f = makeMonotoneSpline([0, ...knots.map(k => k.x), 1], [1, ...knots.map(k => k.z), 0]);
  return x => f(clamp(x, 0, 1));
}

interface CrownTracks { xs: number[]; tracks: ((y: number) => number)[] }

// one side's knot heights along the body. Two stations can carry different knot lists, so the
// union of their positions gives the correspondence: each shape contributes its own curve's value
// at a column it has no knot at. The base anchors both ends
function buildCrownSideTracks(shapes: CrossArchShape[], stations: CrossStationParams[], bodyHeight: number, side: 1 | -1): CrownTracks {
  let perShape = shapes.map(sh => calcCrossArchKnots(sh, side));
  let xs = [...new Set(perShape.flat().map(k => +k.x.toFixed(4)))].sort((a, b) => a - b);
  if (!stations.length || bodyHeight <= 0) {
    let base = buildKnotCurve(perShape[0]);
    return { xs, tracks: xs.map(x => { let v = base(x); return () => v; }) };
  }
  let ys = [0, ...stations.map(st => st.y), bodyHeight];
  let fns = perShape.map(buildKnotCurve);
  return { xs, tracks: xs.map(x => { let baseZ = fns[0](x); return makeMonotoneSpline(ys, [baseZ, ...fns.slice(1).map(f => f(x)), baseZ]); }) };
}

function crownKnotsAt(tracks: CrownTracks, y: number): CrossArchKnot[] {
  return tracks.xs.map((x, i) => ({ x, z: Math.min(tracks.tracks[i](y), 1) }));
}

function calcCrownPeak(shape: CrossArchShape): number {
  return shape.type === 'spline' ? shape.peak : 0.5;
}

// ramps a plate's crown along the body: the knots each side through their tracks, and the crown
// position alongside as a scalar, it being the origin the fractions are measured from
export function buildCrossArchResolver(cross: CrossArchParams, bodyHeight: number): (y: number) => CrossArchRow {
  if (cross.type === 'catenary') return () => ({ kind: 'catenary' });
  let stations = [...cross.stations].sort((a, b) => a.y - b.y);
  let shapes = [calcCrossArchShape(cross, cross.type), ...stations.map(st => calcCrossArchShape(st, cross.type, st.y))];
  let right = buildCrownSideTracks(shapes, stations, bodyHeight, 1);
  let left = buildCrownSideTracks(shapes, stations, bodyHeight, -1);
  let peakTrack = stations.length && bodyHeight > 0
    ? makeMonotoneSpline([0, ...stations.map(st => st.y), bodyHeight], [calcCrownPeak(shapes[0]), ...shapes.slice(1).map(calcCrownPeak), calcCrownPeak(shapes[0])])
    : () => calcCrownPeak(shapes[0]);
  let fromTakeoff = cross.type === 'cycloid';
  return (y: number) => ({ kind: 'knots', left: crownKnotsAt(left, y), right: crownKnotsAt(right, y), peak: peakTrack(y), fromTakeoff });
}

// where along the body the channel changes width: across each corner over one channel width, or the
// length of a cornerless body's taper, from the bout's takeoff to the C bout's
function calcGougeEase(p: ViolinFamilyParams, plate: Plate): Pick<SurfaceGouge, 'lowerEase' | 'upperEase'> {
  let { width, depth, cBoutWidth } = p.fluting![plate];
  if (p.corners!.cornerless) {
    let rib = solvedRibArcs(p)!;
    let yAt = (key: keyof TakeoffParams) => calcTakeoffPoint(p, rib, key)!.y;
    return { lowerEase: [yAt('lowerBout'), yAt('lowerCBout')], upperEase: [yAt('upperCBout'), yAt('upperBout')] };
  }
  let { UCr, LCr } = p.corners!;
  let [lo, hi] = [Math.min(LCr.y, UCr.y), Math.max(LCr.y, UCr.y)];
  let band = Math.max(calcChannelHalfWidth(width, depth), calcChannelHalfWidth(cBoutWidth, depth));
  return { lowerEase: [lo - band, lo + band], upperEase: [hi - band, hi + band] };
}

// which channel is cut at a station: the C bout's between the corners, else the bouts', eased
// from one to the other (calcGougeEase). A hard switch would be a step in width at an
// arbitrary station, a seam in the surface exactly at the corner
export function gougeAtY(g: SurfaceGouge, y: number): { width: number; halfWidth: number } {
  let wC = smoothstep(y, ...g.lowerEase) * (1 - smoothstep(y, ...g.upperEase));
  let width = g.width + wC * (g.cBoutWidth - g.width);
  return { width, halfWidth: calcChannelHalfWidth(width, g.depth) };
}

// where a point fraction lands across the plate, measured from the joint rather than the crown so
// moving the crown doesn't drag the points along. The one place the fraction becomes a position
export function crossArchKnotX(section: CrossArchSection, side: 1 | -1, frac: number): number {
  return side * frac * section.innerEdge;
}

// how far above plate level the crown must climb, in gouge depths, before the ridge may sit fully
// where it was asked to: below that the section is mostly channel with a rumour of arch on top
const PEAK_TAPER_DEPTHS = 2;

function calcCrownEndAt(centerHalf: number, width: number, depth: number, s: number): CrownEnd {
  return { xEnd: centerHalf - s, zEnd: channelProfileZAt(s, width, depth) };
}

// the slope the crown arrives with on one side if it lands at contactS up that side's flank,
// takeoffDepth deep there. The landing fixes the profile: this side's end is the trial landing,
// the other side's is wherever it last landed (or the same landing, for a symmetric crown), and the
// crown sits at its typed height between them, so the whole spline is known and its slope read a
// hair in from the end, measured inward to match the channel's own slope convention
function calcCrownArrivalSlope(
  archH: number, xPeak: number, frame: CrownFrame, row: CrossArchRow, centerHalf: number, side: 1 | -1,
  endL: CrownEnd, endR: CrownEnd, symmetric: boolean, takeoffDepth: number, contactS: number,
): number {
  let mine: CrownEnd = { xEnd: centerHalf - contactS, zEnd: -takeoffDepth };
  if (mine.xEnd <= 1e-3) return 0;
  let eps = Math.max(mine.xEnd * 1e-4, 1e-6);
  if (row.kind === 'catenary') return (catenarySideZAt(archH, mine.zEnd, mine.xEnd, side * (mine.xEnd - eps)) - mine.zEnd) / eps;
  let f = symmetric ? buildCrownProfile(archH, xPeak, frame, row.left, row.right, mine, mine)
    : side === 1 ? buildCrownProfile(archH, xPeak, frame, row.left, row.right, endL, mine)
    : buildCrownProfile(archH, xPeak, frame, row.left, row.right, mine, endR);
  return (f(side * (mine.xEnd - eps)) - mine.zEnd) / eps;
}

// where one side of the crown lands tangent on the channel, the other side held where it is
function solveCrownSideTakeoff(
  archH: number, xPeak: number, frame: CrownFrame, row: CrossArchRow, centerHalf: number, width: number, depth: number, side: 1 | -1,
  endL: CrownEnd, endR: CrownEnd, symmetric: boolean,
): ArchTakeoff | null {
  // a cycloid crown is one shape stretched to its landing, so its end slope is found once and stretched
  // with it, rather than its spline rebuilt at every landing tried
  if (row.kind === 'knots' && row.fromTakeoff && symmetric) {
    let eps = 1e-4;
    let unitEnd: CrownEnd = { xEnd: 1, zEnd: 0 };
    let unitSlope = buildCrownProfile(1, 0, frame, row.left, row.right, unitEnd, unitEnd)(1 - eps) / eps;
    return solveArchTakeoff(width, depth, (takeoffDepth, contactS) => unitSlope * (archH + takeoffDepth) / (centerHalf - contactS));
  }
  return solveArchTakeoff(width, depth, (takeoffDepth, contactS) =>
    calcCrownArrivalSlope(archH, xPeak, frame, row, centerHalf, side, endL, endR, symmetric, takeoffDepth, contactS));
}

// solves a station: the crown runs out from the peak until it meets the channel tangentially, once
// on each side, the same landing solve the long arch uses. The two sides are coupled, since both
// sit on one spline through the crown, so a centred crown on mirrored points is solved once for
// both sides and any other by alternating right and left until neither contact moves. The crown may
// sit below plate level (the recurve bands near the caps) and even below the trough, where both
// sides meet the outer flank. Its offset is tapered by how much crown there is and by how much the
// chord describes, smoothstepped so the ridge line carries no kink
export function solveCrossArchSection(archH: number, centerHalf: number, width: number, depth: number, row: CrossArchRow, chordFrac = 1): CrossArchSection | null {
  let halfWidth = calcChannelHalfWidth(width, depth);
  if (halfWidth <= 0 || centerHalf <= halfWidth) return null;
  let isCatenary = row.kind === 'catenary';

  let t = clamp(archH / (PEAK_TAPER_DEPTHS * depth), 0, 1);
  let lift = t * t * (3 - 2 * t);
  let taper = lift * calcCrownOffsetTrust(chordFrac);
  let frame: CrownFrame = { innerEdge: centerHalf - halfWidth, lift, trough: -depth, fromTakeoff: row.kind === 'knots' ? row.fromTakeoff : true };
  // the crown stays a strictly interior knot, well inside the innermost a takeoff can land
  let peakLimit = 0.9 * Math.max(centerHalf - halfWidth, 0);
  let peak = row.kind === 'knots' ? row.peak : 0.5;
  let xPeak = clamp((peak - 0.5) * 2 * centerHalf * taper, -peakLimit, peakLimit);

  // the seed the sweeps start from; overwritten on the first pass in every case that draws
  let endL = calcCrownEndAt(centerHalf, width, depth, halfWidth * (1 - 1e-3));
  let endR = endL;
  let takeL: ArchTakeoff | null = null;
  let takeR: ArchTakeoff | null = null;

  // a centred crown on mirrored points lands alike on both sides: one solve, both ends together
  let symmetric = Math.abs(xPeak) < 1e-9 && (row.kind === 'catenary' || (row.left.length === row.right.length
    && row.left.every((k, i) => k.x === row.right[i].x && k.z === row.right[i].z)));

  // each landing nudges the other side's arrival slope; the coupling decays along the knots, so a
  // few rounds settle it
  if (symmetric) {
    takeR = takeL = solveCrownSideTakeoff(archH, xPeak, frame, row, centerHalf, width, depth, 1, endL, endR, true);
    if (takeR) endR = endL = calcCrownEndAt(centerHalf, width, depth, takeR.contactS);
  } else for (let i = 0; i < 4; i++) {
    let before = [takeR?.contactS, takeL?.contactS];
    takeR = solveCrownSideTakeoff(archH, xPeak, frame, row, centerHalf, width, depth, 1, endL, endR, false);
    if (takeR) endR = calcCrownEndAt(centerHalf, width, depth, takeR.contactS);
    takeL = solveCrownSideTakeoff(archH, xPeak, frame, row, centerHalf, width, depth, -1, endL, endR, false);
    if (takeL) endL = calcCrownEndAt(centerHalf, width, depth, takeL.contactS);
    if (before[0] === takeR?.contactS && before[1] === takeL?.contactS) break;
  }

  let profile = row.kind === 'knots' ? buildCrownProfile(archH, xPeak, frame, row.left, row.right, endL, endR) : null;
  let zAt = (x: number): number => {
    if (x >= -endL.xEnd && x <= endR.xEnd) {
      return isCatenary ? catenarySideZAt(archH, x < 0 ? endL.zEnd : endR.zEnd, x < 0 ? endL.xEnd : endR.xEnd, x) : profile!(x);
    }
    // past the arch's reach the channel is the surface, and past that the flat land
    return channelProfileZAt(centerHalf - Math.abs(x), width, depth);
  };

  return {
    centerHalf, halfWidth, width, archH, xPeak,
    left: takeL && calcLandingAsDrawn(takeL, zAt, endL.xEnd, -1), right: takeR && calcLandingAsDrawn(takeR, zAt, endR.xEnd, 1),
    xEndLeft: endL.xEnd, xEndRight: endR.xEnd,
    innerEdge: frame.innerEdge,
    datumLeft: calcCrownKnotHeight(archH, frame, endL, 0), datumRight: calcCrownKnotHeight(archH, frame, endR, 0),
    zAt,
  };
}

// a turn smaller than this is the slope's own rounding
const TANGENT_TOLERANCE = 0.1 * TURN.degree;

// a landing with its kink read off the finished section. An uneven spline can change over between its
// smooth and its monotone profile as the landing slides, and its slope jumps there: the search takes
// that jump for a tangent meeting
function calcLandingAsDrawn(takeoff: ArchTakeoff, zAt: (x: number) => number, xEnd: number, side: 1 | -1): ArchTakeoff {
  let eps = Math.max(xEnd * 1e-4, 1e-6);
  let kink = Math.abs(Math.atan((zAt(side * (xEnd - eps)) - zAt(side * xEnd)) / eps) - Math.atan(takeoff.slope));
  let tangent = kink < TANGENT_TOLERANCE;
  return { ...takeoff, tangent, kink: tangent ? 0 : kink };
}

// the module guide for a station's crown: what it was built from rather than what it came out as.
// Authored points are marked where they land on the fixed frame; a cycloid draws its generating
// circle instead; every type gets the datums, the takeoffs and the crown
export interface CrossArchGuide {
  knots: { x: number; z: number; base: number }[];
  circles: { centerZ: number; radius: number }[];
  baselines: { fromX: number; toX: number; z: number }[];
  takeoffs: Pt[];
  peakZ: number;
}

export function buildCrossArchGuide(shape: CrossArchShape, section: CrossArchSection): CrossArchGuide {
  let out: CrossArchGuide = { knots: [], circles: [], baselines: [], takeoffs: [], peakZ: section.archH };
  for (let side of [-1, 1] as const) {
    let xEnd = side < 0 ? section.xEndLeft : section.xEndRight;
    let base = side < 0 ? section.datumLeft : section.datumRight;
    let hEff = section.archH - base;
    let frameEnd = shape.type === 'spline' ? section.innerEdge : xEnd;
    out.baselines.push({ fromX: side * frameEnd, toX: section.xPeak, z: base });
    out.takeoffs.push(new Pt(side * xEnd, section.zAt(side * xEnd)));
    if (shape.type === 'cycloid') {
      // a cycloid of rise hEff and factor d is traced by a circle of radius hEff/(2d) rolling at
      // half that rise; under 0.01 it has flattened to a raised cosine and the circle runs off
      if (shape.d > 0.01) out.circles.push({ centerZ: base + hEff / 2, radius: hEff / (2 * shape.d) });
    } else if (shape.type === 'spline') {
      for (let k of calcCrossArchKnots(shape, side)) out.knots.push({ x: crossArchKnotX(section, side, k.x), z: base + k.z * hEff, base });
    }
  }
  return out;
}

// outermost |x| where a station line crosses a sampled loop; asked of the graduation's ground, a
// channel loop inset far enough that it is a single span at every station
export function loopHalfChordAtY(poly: Pt[], y: number): number | null {
  let xs = polylineCrossingsAtY(poly, y);
  return xs.length ? Math.max(...xs.map(Math.abs)) : null;
}

// the solved transverse section at a station, or null where the plate has no channel to land on
export function sectionAt(surface: PlateSurface, y: number): CrossArchSection | null {
  let centerCrossings = outlineCrossingsAtY(surface.centerPieces, y);
  if (!centerCrossings.length) return null;
  let centerHalf = Math.max(...centerCrossings.map(Math.abs));
  let { width } = gougeAtY(surface.gouge, y);
  // measured at the joint, where the sign-of-x ambiguity lives: the half chord through the body,
  // falling away as the channel wraps round each cap
  let chordFrac = centerHalf > 1e-9 ? outlineDistanceAt(surface.centerPieces, new Pt(0, y)) / centerHalf : 1;
  // the crown the cross shape hangs from: the long arch's height, or the channel's depth past it
  let archH = surface.longArch ? longArchHeightAt(surface.longArch, y) : 0;
  return solveCrossArchSection(archH, centerHalf, width, surface.gouge.depth, surface.resolveCross(y), chordFrac);
}

// a kink gentler than this is gone with a pass of the scraper; near the caps whether an arch lands
// tangent can come down to the last digits
const KINK_MIN = TURN.degree;
const KINK_STEP_MM = 5;

// the sharpest turn the arch makes landing on the channel, and the station it makes it at
function calcSharpestKink(surface: PlateSurface, bodyHeight: number): { y: number; kink: number } {
  let sharpest = { y: 0, kink: 0 };
  for (let y = KINK_STEP_MM; y < bodyHeight; y += KINK_STEP_MM) {
    let section = sectionAt(surface, y);
    let kink = Math.max(section?.left?.kink ?? 0, section?.right?.kink ?? 0);
    if (kink > sharpest.kink) sharpest = { y, kink };
  }
  return sharpest;
}

// half width of the run of plate the centreline sits in at a station
export function plateHalfChordAtY(poly: Pt[], y: number): number | null {
  return calcHalfChord(polylineCrossingsAtY(poly, y));
}

// what one station row shares between every sample on it: the chords, and the section, which
// runs a root-find per side
export function rowAt(surface: PlateSurface, y: number): SurfaceRow {
  let outerCrossings = outlineCrossingsAtY(surface.outlinePieces, y);
  return {
    outerCrossings,
    outerHalf: calcHalfChord(outerCrossings),
    landCrossings: outlineCrossingsAtY(surface.flutingEdgePieces, y),
    section: sectionAt(surface, y),
    centerCrossings: outlineCrossingsAtY(surface.centerPieces, y),
  };
}

// signed distance from the channel centreline, the s the channel section reads, positive toward
// the plate's centre. By true distance, so a station cutting the channel obliquely still reads it
// one gouge wide
function channelDistanceAt(surface: PlateSurface, row: SurfaceRow, x: number, y: number): number {
  let d = outlineDistanceAt(surface.centerPieces, new Pt(x, y));
  return isInsideCrossings(x, row.centerCrossings) ? d : -d;
}

// the s the arch landed at on this side of the joint
function archContactDistanceAt(section: CrossArchSection, x: number): number {
  return (x < 0 ? section.left : section.right)?.contactS ?? section.halfWidth;
}

// the height at (x, y) relative to the plate's outer surface, null off the plate. The channel goes
// by true distance to the centreline, the arch by station chord, blended across the handover: by
// distance the handover is exact, but a distance field carries a medial axis that would stamp
// creases into the dome, so it is chord by a third of the way in. Scheduled on the distance, since
// near the caps the handover happens at the joint where the chord reads all the way in; the crown
// is centred wherever this leans on distance, so the sign of x picking a flank is harmless there
export function surfaceZAt(surface: PlateSurface, x: number, y: number, row = rowAt(surface, y)): number | null {
  if (!isOnOrInsideCrossings(x, row.outerCrossings)) return null;
  let s = channelDistanceAt(surface, row, x, y);
  let section = row.section;
  if (section) {
    let contact = archContactDistanceAt(section, x);
    if (s >= contact) {
      let xEnd = x < 0 ? section.xEndLeft : section.xEndRight;
      let span = section.centerHalf - contact;
      let tDist = span > 1e-9 ? clamp((s - contact) / span, 0, 1) : 1;
      let tChord = xEnd > 1e-9 ? clamp(1 - Math.abs(x) / xEnd, 0, 1) : 1;
      let w = calcChordTrust(tDist);
      let t = (1 - w) * tDist + w * tChord;
      return section.zAt((x < 0 ? -1 : 1) * xEnd * (1 - t));
    }
    return channelProfileZAt(s, section.width, surface.gouge.depth);
  }
  // past the long arch's reach there is no crown, but the channel still runs through the caps
  return channelProfileZAt(s, gougeAtY(surface.gouge, y).width, surface.gouge.depth);
}

export type SurfacePart = 'arch' | 'channel' | 'land';
export interface SectionRun { part: SurfacePart; pts: Pt[] }

// what carved the surface at x on a station row
function sectionPartAt(surface: PlateSurface, row: SurfaceRow, x: number, y: number): SurfacePart {
  if (!isInsideCrossings(x, row.landCrossings)) return 'land';
  return row.section && channelDistanceAt(surface, row, x, y) >= archContactDistanceAt(row.section, x) ? 'arch' : 'channel';
}

// a section is drawn to a fiftieth of a millimetre, well inside a pencil line or a laser's kerf.
// The parts are found on a millimetre scan, a channel being several wide, then halved down to where
// they meet
const SECTION_TOLERANCE_MM = 0.02;
const SECTION_MAX_STEP_MM = 10;
const SECTION_SCAN_MM = 1;

// the surface at a station edge to edge, split into runs by what carved each: the same height
// field the overlays slice, so the section can't disagree with them at the corners
export function calcSectionRuns(surface: PlateSurface, y: number, tolMm = SECTION_TOLERANCE_MM): SectionRun[] {
  let row = rowAt(surface, y);
  let half = row.outerHalf;
  if (half === null) return [];
  let n = Math.max(8, Math.ceil((2 * half) / SECTION_SCAN_MM));
  let joins: { x: number; part: SurfacePart }[] = [{ x: -half, part: sectionPartAt(surface, row, -half, y) }];
  let lastX = -half;
  for (let i = 1; i <= n; i++) {
    let x = -half + (2 * half * i) / n;
    let part = sectionPartAt(surface, row, x, y);
    let lastPart = joins[joins.length - 1].part;
    if (part !== lastPart) {
      let lo = lastX, hi = x;
      while (hi - lo > 1e-4) {
        let mid = (lo + hi) / 2;
        if (sectionPartAt(surface, row, mid, y) === lastPart) lo = mid; else hi = mid;
      }
      joins.push({ x: hi, part });
    }
    lastX = x;
  }
  return joins.map((join, i) => {
    let end = joins[i + 1]?.x ?? half;
    return { part: join.part, pts: calcGraphSamples(x => surfaceZAt(surface, x, y, row)!, join.x, end, tolMm, SECTION_MAX_STEP_MM) };
  });
}

// the surface as the samplers read it, one row's crossings and section shared down the row
export function buildSurfaceField(surface: PlateSurface): RowSampledField<SurfaceRow> {
  return {
    rowAt: y => rowAt(surface, y),
    halfAt: row => row.outerHalf,
    zAt: (x, y, row) => surfaceZAt(surface, x, y, row),
  };
}

// sampling steps scaled against a standard violin so the rendered density holds across the size
// range. The contour grid is held against the level spacing: finer costs time without changing
// the map
const REFERENCE_BODY_HEIGHT = 350;
const REFERENCE_BODY_WIDTH = 200;
const REFERENCE_ARCH_HEIGHT = 15;

export function calcWireframeSampleSteps(p: ViolinFamilyParams): { stationStepMm: number; sampleStepMm: number } {
  return {
    stationStepMm: clamp(4 * (p.body.height / REFERENCE_BODY_HEIGHT), 2, 15),
    sampleStepMm: clamp(1.5 * (p.body.width / REFERENCE_BODY_WIDTH), 0.75, 5),
  };
}

export function calcContourSampleSteps(p: ViolinFamilyParams, archHeight: number): { stepMm: number; gridMm: number } {
  let areaScale = Math.sqrt((p.body.width * p.body.height) / (REFERENCE_BODY_WIDTH * REFERENCE_BODY_HEIGHT));
  return { stepMm: clamp(archHeight / REFERENCE_ARCH_HEIGHT, 0.5, 6), gridMm: clamp(2 * areaScale, 0.75, 4) };
}

// the contour map over the whole plate, both halves evaluated since the outline is symmetric but
// the surface need not be, each ring lifted to its level for the projection
export function buildSurfaceContours(p: ViolinFamilyParams, surface: PlateSurface, stepMm: number, gridMm: number): SurfaceContours {
  let box = { xMax: p.body.width / 2 + p.body.overhang + p.body.rib + 2, yMin: -1, yMax: p.body.height + 1 };
  let levels = buildContourRings(buildSurfaceField(surface), surface.outline, box, stepMm, gridMm)
    .map(({ level, rings }) => ({ level, rings: rings.map(ring => ring.map(([x, ry]) => new Pt3D(x, ry, level))) }));
  return { levels, outline: surface.outline.map(pt => new Pt3D(pt.x, pt.y, 0)) };
}

export function wireframeStripAt(surface: PlateSurface, y: number, sampleStep: number): WireframeStrip | null {
  return buildWireframeStrip(buildSurfaceField(surface), y, rowAt(surface, y), sampleStep);
}

// the surface above the body, as a contour map or a wireframe, the cursor's station drawn across
// it; projected on every draw from geometry sampled once. The back's height field folds downward
export const renderSurfaceOverlay = (
  p: ViolinFamilyParams, plate: Plate, surface: PlateSurface, geometry: SurfaceContours | WireframeGeometry,
  view: { rotX: number; rotY: number; rotZ: number }, y: number, pal: PanelPalette, dragging: boolean, onPointerDown: (event: PointerEvent) => void,
) => (g: any, ui: any): void => {
  // above the plan, over the plate it is the surface of
  let yOffset = p.body.height + 40;
  let xOffset = plate === 'top' ? 0 : -p.body.width * PLATE_LAYOUT_GAP;
  let proj = buildProjection(yOffset, p.body.height / 2, view.rotX, view.rotY, view.rotZ, plate === 'top' ? 1 : -1, xOffset);
  let color = pal.ink(plate === 'top' ? TOP_ARCH_INK : BACK_ARCH_INK);
  let { sampleStepMm } = calcWireframeSampleSteps(p);
  let bounds;

  if ('levels' in geometry) {
    let { levels, outline } = geometry;
    renderPath(projectedPath(proj, outline, true), pal.neutral, STROKE_WEIGHT.guide, 0.6)(g, ui);
    for (let { level, rings } of levels) {
      let d = rings.map(ring => projectedPath(proj, ring, true)).join(' ');
      renderPath(d, level <= 0 ? pal.ink(CHANNEL_INK) : color, STROKE_WEIGHT.guide, level <= 0 ? 0.9 : 0.7)(g, ui);
    }
    bounds = projectedBounds(proj, levels.flatMap(l => l.rings.flat()));
  } else {
    let { strips, ribs } = geometry;
    for (let rib of ribs) renderPath(projectedPath(proj, rib), pal.neutral, STROKE_WEIGHT.guide * 0.6, 0.45)(g, ui);
    for (let strip of strips) {
      let channel = strip.maxZ < -0.01;
      renderPath(projectedPath(proj, strip.pts), channel ? pal.ink(CHANNEL_INK) : color, STROKE_WEIGHT.guide * 0.75, channel ? 0.5 : 0.65)(g, ui);
    }
    bounds = projectedBounds(proj, [...strips.flatMap(st => st.pts), ...ribs.flat()]);
  }

  let cursor = wireframeStripAt(surface, y, sampleStepMm);
  if (cursor) renderPath(projectedPath(proj, cursor.pts), pal.neutral, STROKE_WEIGHT.section)(g, ui);
  renderDragFrame(bounds, 4, pal.neutral, dragging, onPointerDown)(g);
};

// how far past the linings the plate's inside is left flat for gluing, until the maker sets it
export const DEFAULT_EDGE_INSET = 2;

// how far in from the rib line the plate's inside is left flat to be glued
function calcGlueInset(p: ViolinFamilyParams): number {
  if (p.graduation) return p.graduation.lining + p.graduation.edgeInset;
  return familyStandards(p.body.height).lining + DEFAULT_EDGE_INSET;
}

// how long the thickness fields wait after the last edit that cleared them
const INSIDE_SETTLE_MS = 400;
// readings of the inside across a full body width, each a search of its own; the spline through
// them is what gets drawn
const INSIDE_READINGS = 50;
const INSIDE_POINTS_PER_READING = 4;

export function calcPlateInside(p: ViolinFamilyParams, plate: Plate, surface: PlateSurface, field: ThicknessField, y: number): PlateInside {
  let ground = solvedGraduation(p)?.ground;
  let flatEnd = ground ? loopHalfChordAtY(ground.loop, y) : null;
  if (flatEnd === null) return { flatEnd: 0, pts: [] };
  let flatZ = -p.arching![plate].thickness;
  let n = Math.max(4, Math.ceil(2 * flatEnd * INSIDE_READINGS / p.body.width));
  // it leaves the flat at the flat's own level
  let xs = [-flatEnd], zs = [flatZ];
  for (let i = 1; i < n; i++) {
    let x = -flatEnd + 2 * flatEnd * i / n;
    let z = innerSurfaceZAt(surface, field, x, y);
    if (z === null) continue;
    xs.push(x);
    zs.push(z);
  }
  xs.push(flatEnd);
  zs.push(flatZ);
  let zAt = makeNaturalSpline(xs, zs);
  let steps = n * INSIDE_POINTS_PER_READING;
  let pts = Array.from({ length: steps + 1 }, (_, i) => -flatEnd + 2 * flatEnd * i / steps).map(x => new Pt(x, zAt(x)));
  return { flatEnd, pts };
}

export interface CrossSectionOpts {
  highlight: { plate: Plate; index: number } | null;
  // the circle that rolls a cycloid crown out
  showArcs: boolean;
  // the paper scale the crown's heights are marked at, or null for none
  measureScale: number | null;
  shown: Record<Plate, CrossShapeParams>;
  sections: Record<Plate, CrossArchSection | null>;
  runs: Record<Plate, SectionRun[]>;
  insides: Record<Plate, PlateInside | null>;
}

// the crown's heights over plate level, `zBase`: its peak's, and on a spline each point's over the
// level its percentages count from, ruled in from the plate's edge
function buildCrownMeasures(guide: CrossArchGuide, xPeak: number, half: number, zBase: number, sign: 1 | -1): SheetMark[] {
  let normal = new Pt(0, sign);
  let marks: SheetMark[] = [{ kind: 'ordinates', origin: new Pt(xPeak, zBase), axis: new Pt(1, 0), normal, stations: [{ at: 0, height: guide.peakZ, text: formatMm(guide.peakZ) }], values: 'tip' }];
  for (let b of guide.baselines) {
    let side = Math.sign(b.fromX);
    let stations = guide.knots.filter(k => Math.sign(k.x) === side).map(k => ({ at: half - Math.abs(k.x), height: k.z - k.base, text: formatMm(k.z - k.base) }));
    marks.push({ kind: 'ordinates', origin: new Pt(side * half, zBase + sign * b.z), axis: new Pt(-side, 0), normal, length: half, stations, values: 'tip' });
  }
  return marks;
}

// the station's arch laid flat on the plate's own plan, the station line standing for the plate's
// outer surface. The back falls below it, as it does in the section
export const renderPlanArch = (runs: SectionRun[], plate: Plate, xOffset: number, y: number, pal: PanelPalette) => (g: any, ui: any): void => {
  let sign = plate === 'top' ? 1 : -1;
  let color = pal.ink(plate === 'top' ? TOP_ARCH_INK : BACK_ARCH_INK);
  for (let run of runs) {
    if (run.part !== 'arch') continue;
    let d = run.pts.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x + xOffset} ${y + sign * pt.y}`).join(' ');
    renderPath(d, color, STROKE_WEIGHT.section)(g, ui);
  }
};

// the transverse section at the cursor, both plates on the one pair of ribs, drawn under the top
// plate. Widths come off each plate's whole edge, its corners' flats and the back's button with
// the arcs. Split by what carved each
// run: the land neutral, the channel in the channel's ink, the arch in the plate's own. One
// continuous surface; the pen changes at the contact. Of the inside only the flat glued to the ribs
// and linings is drawn, unless the plate's graduated inside is given; the flat runs right across
// past either end of the glue line
export const renderCrossSection = (
  p: ViolinFamilyParams, s: CrossArchingSolve, a: LongArchingSolve, ribPoly: Pt[] | null, gluePoly: Pt[] | null, y: number, pal: PanelPalette, opts: CrossSectionOpts,
) => (g: any, ui: any): void => {
  let arching = p.arching!;
  let ribs = a.ribs;
  let ribHalf = ribPoly ? plateHalfChordAtY(ribPoly, y) : null;
  let glueHalf = (gluePoly ? plateHalfChordAtY(gluePoly, y) : null) ?? 0;
  let halves = { top: s.top ? calcHalfChord(outlineCrossingsAtY(s.top.outlinePieces, y)) : null, back: s.back ? calcHalfChord(outlineCrossingsAtY(s.back.outlinePieces, y)) : null };
  if (!ribs || (halves.top === null && halves.back === null)) return;
  let ribZ = ribHeightAt(p, y, ribs);
  // held still as the cursor scrubs, its top clearing the plate by the tallest the section can stand
  let dy = -(Math.max(ribs.zLower, ribs.zUpper) + arching.top.thickness + arching.top.long.height + 20);

  let parts: RenderLayer[] = [];
  if (ribHalf !== null) {
    // the rib line is the inner face, the wood stands outside it. The walls alone: a closed box
    // would rule a line across the inside of each plate
    for (let sx of [-1, 1]) {
      parts.push(renderSegment(new Pt(sx * ribHalf, 0), new Pt(sx * ribHalf, ribZ), pal.neutral, STROKE_WEIGHT.guide));
      parts.push(renderSegment(new Pt(sx * (ribHalf + p.body.rib), 0), new Pt(sx * (ribHalf + p.body.rib), ribZ), pal.neutral, STROKE_WEIGHT.guide));
    }
  }
  for (let plate of ['top', 'back'] as const) {
    let half = halves[plate];
    let surface = s[plate];
    if (half === null || !surface) continue;
    let isTop = plate === 'top';
    let sign: 1 | -1 = isTop ? 1 : -1;
    let innerZ = isTop ? ribZ : 0;
    let zBase = innerZ + sign * arching[plate].thickness;
    let color = pal.ink(isTop ? TOP_ARCH_INK : BACK_ARCH_INK);
    let inside = opts.insides[plate];
    let flatEnd = inside ? inside.flatEnd : glueHalf;
    if (inside) {
      let across = inside.pts.map(pt => new Pt(pt.x, zBase + sign * pt.y));
      let outer = opts.runs[plate].flatMap(run => run.pts).map(pt => new Pt(pt.x, zBase + sign * pt.y));
      let wood = [...outer, new Pt(half, innerZ), ...[...across].reverse(), new Pt(-half, innerZ)];
      parts.push(renderFilledPath(pathFromPolygon(wood), color, 0.15));
      if (across.length) parts.push(renderPath(pathFromPolyline(across), color, STROKE_WEIGHT.section));
    }
    for (let side of [1, -1]) {
      parts.push(renderSegment(new Pt(side * half, innerZ), new Pt(side * flatEnd, innerZ), pal.neutral, STROKE_WEIGHT.guide));
      parts.push(renderSegment(new Pt(side * half, innerZ), new Pt(side * half, zBase), pal.neutral, STROKE_WEIGHT.guide));
    }

    for (let run of opts.runs[plate]) {
      let d = run.pts.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x} ${zBase + sign * pt.y}`).join(' ');
      if (run.part === 'land') parts.push(renderPath(d, pal.neutral, STROKE_WEIGHT.guide));
      else if (run.part === 'channel') parts.push(renderPath(d, pal.ink(CHANNEL_INK), STROKE_WEIGHT.section));
      else parts.push(renderPath(d, color, STROKE_WEIGHT.section));
    }
    let section = opts.sections[plate];
    if (!section) continue;

    let shape = opts.shown[plate];
    let type = arching[plate].cross.type;
    if (opts.highlight?.plate === plate && type === 'spline') {
      let pt = shape.points[opts.highlight.index];
      if (pt) {
        let side: 1 | -1 = pt.x < 50 ? -1 : 1;
        let xs = pt.mirror ? [1, -1] as const : [side];
        for (let sd of xs) {
          let x = crossArchKnotX(section, sd, Math.abs(pt.x - 50) / 50);
          parts.push(renderPointHalo(new Pt(x, zBase + sign * section.zAt(x)), color));
        }
      }
    }
    let guide = buildCrossArchGuide(calcCrossArchShape(shape, type), section);
    if (opts.showArcs) {
      for (let circle of guide.circles) parts.push(renderCircle(new Circle(0, zBase + sign * circle.centerZ, circle.radius), color));
    }
    if (opts.measureScale) {
      parts.push(renderSheetMarks(buildCrownMeasures(guide, section.xPeak, half, zBase, sign), color, opts.measureScale));
      // where the crown lands on the channel
      for (let t of guide.takeoffs) parts.push(renderCircle(new Circle(t.x, zBase + sign * t.y, 0.6), color));
    }
  }
  renderTranslatedLayers(parts, 0, dy)(g, ui);
};
