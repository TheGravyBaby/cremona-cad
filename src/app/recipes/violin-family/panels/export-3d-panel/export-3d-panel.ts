import { Component, Input, OnDestroy, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { addMidsides, buildCalculixDeck, buildEdgeBand, buildTriangleMesh, isShellFolded, saveDeckFile, FemMaterial, FemOrientation, FemShellSet, FemSolidSet, TriangleMesh } from '../../../../helpers/femExporter';
import { angleFromCenter, closestPointOnSegment, cross3, dist, dot, lerpVec, normalizeRadians, perp, pointAtDistanceToward, pointInPolygon, pointOnCircle, scaleVec, signedArcSweep, signedPolygonArea, stepAlong, stepAlong3, subVec, subVec3, TURN, unitVec, unitVec3, vecAtAngle } from '../../../../helpers/math/simpleGeometry';
import { distPointToPolyline, makeMonotoneSpline, pointAtPolylineLength, polylineCumulativeLengths, polylineSlice, projectOntoPolyline } from '../../../../helpers/math/vibeMath';
import { applyMatrix, pathFromPolyline } from '../../../../helpers/math/pathMath';
import { flattenPath, heightFieldNormalAt } from '../../../../helpers/math/pathVibes';
import { renderCircle, renderFilledPath, renderPath, renderSolveFailures, renderTranslatedLayers } from '../../../../helpers/renderFuncs';
import { DraftError, needFields, readFailure, reportFailures } from '../../../../helpers/validators';
import { buildHeightFieldStl, downloadStlFile } from '../../../../helpers/stlExporter';
import { isLocalHost } from '../../../../helpers/debugDump';
import { EXPORT_DESCRIPTIONS } from '../../../../docs/export-descriptions';
import { NumberStepperDirective } from '../../../../shared/number-stepper';
import { STROKE_WEIGHT } from '../../../../theme/palettes';
import { PanelPalette, ThemeService } from '../../../../theme/theme.service';
import { Circle, Pt, Pt3D, Vec3 } from '../../../../models/types';
import { RenderLayer, ViolinFamilyParams, ViolinFamilyToggleKey, WoodPart } from '../../violin-family-types';
import { FemSolve, GarlandFemSolve, GarlandRun, InstrumentFemSolve, NeckFemSolve, NeckSolve, Plate, PlateSurface, ScrollSolve, StringSetupSolve, SurfaceRow, WoodConstants, WoodVolumes } from '../../violin-family-solves';
import { calcWood } from '../material-properties-panel/material-properties-panel';
import { PanelComponentBase } from '../panel-component-base';
import { updateSolved } from '../../violin-family-solved';
import { rowAt, solvedCrossArching, surfaceZAt } from '../cross-arching-panel/cross-arching-panel';
import { CONTOUR_INTERVAL, innerSurfaceZAt, rampFill, renderBackPlate, renderGarland, solvedGraduation, solvedThicknessField } from '../graduation-panel/graduation-panel';
import { calcBassBarContact, solveBassBar } from '../bassbar-panel/bassbar-panel';
import { definePurflingPath, PLATE_LAYOUT_GAP, renderPlateContour, solvedPlateContour } from '../plate-contour-panel/plate-contour-panel';
import { renderFholes } from '../fhole-contours-panel/fhole-contours-panel';
import { solvedRibArcs } from '../corners-panel/corners-panel';
import { calcTopPlatePlacement, placeOnTopPlate, ribHeightAt, solveRibTaper } from '../long-arching-panel/long-arching-panel';
import { calcScrollOnNeck, neckHalfWidthAt, renderNeckViews, solveNeck } from '../neck-panel/neck-panel';
import { defineSideScrollPath, solveScroll } from '../pegbox-panel/pegbox-panel';
import { calcPegboxCavity, calcScrollPathWidths, calcScrollWidthStations, pegboxBackWidthAt, pegboxWidthAt, ScrollPathWidths, ScrollStation } from '../scroll-widths-panel/scroll-widths-panel';
import { defineFingerboardInPlan, fingerboardRadiusAt, isBoardCrowned, solveStringSetup } from '../string-setup-panel/string-setup-panel';
import { fingerboardSurfaceZAt, solveScoop } from '../dev-fingerboard-panel/dev-fingerboard-panel';
import { plateZAt } from '../export-panel/export-panel';
import { blockOffRibs, drawFirst, elementFolded, fillEveryField, garlandOpen, graduateFirst, leftOutOfMesh, liningOffBlock, needsAboveZero, outOfRange, tooLarge, tooSmall } from '../../../../docs/messages';

// The instrument as files in three dimensions: solids for a CNC or a printer, and, on localhost once
// the plates are graduated, meshes for finite element analysis, each with a CalculiX deck asking for
// its free modes in the woods Material Properties gives its parts. A plate is shell elements drawn in
// the thickness each carries, the top's bar a web hanging from it; the rib garland is ribs as shells,
// linings and blocks as solids; the neck, head and fingerboard are solids; the instrument is all of them
// glued up. Panel, then the solids, then the plate's mesh and deck, the garland's, the neck's and the
// instrument's, then the wood in every part, for its weight, read without a mesh, and the renders.
// The run's own options are blamed as `mesh.step` and `mesh.modes`, though they are no params.

const BAR_INK = 0;
const RIB_INK = 1;
const BLOCK_INK = 2;
const POST_INK = 3;
// a violin's plate meshes well at 6 mm; the bigger instruments scale from it
const SEED_STEP_SHARE = 6 / 356;
// under this share of the body an element is finer than a plate's modes need and the mesh too big to draw
const MIN_STEP_SHARE = 1.5 / 356;
// the holes' outlines turn tighter than the plate's, so they are stepped off this much closer
const HOLE_STEP_SHARE = 0.5;
// how far either side the outside is read for its slope
const NORMAL_STEP = 0.25;
// a stretch of the bar shallower than this carries no web
const MIN_WEB = 0.2;
// a free plate's first six modes are it moving whole, at no frequency
const RIGID_MODES = 6;
// how finely the rib line is read before it is stepped off
const RIB_READ = 0.25;
// a block's corner node this close to the rib line stands on it, and a midside node within this
// share of the element size, being halfway along a chord of it
const ON_RIB = 0.1;
const MIDSIDE_ON_RIB = 0.15;
// the rib line turning more than this at one node is two ribs meeting, not one bending
const RIB_JOINT_TURN = Math.PI / 3;
// a brick of lining whose inner edge runs on less than this share of its rib's has doubled back on the block it ends at
const MIN_LINING_RUN = 0.2;
// how finely the neck's side view is read before it is stepped off, and how many chords the heel's
// cove is read as
const SIDE_READ = 0.25;
const HEEL_CHORDS = 16;
// nothing drafted says how the neck's back is rounded. It is taken as a half round across the neck's
// width at the fingerboard, stretched to the depth the side view gives it. Each node of the side
// view is stood straight across, so the back keeps a hairline this share of the neck's half width:
// with none at all the elements along it would have none either. Over the button the back is the
// button's own width instead, closing with its cap to the tip, and the heel's sides run straight
// down onto it; behind the pegbox, the pegbox's back, closing with the duck tail's round
const NECK_SPINE_SHARE = 0.05;
// a curve across the neck is read off at the depths the side's triangles put their nodes, so lines
// are laid along the back at these shares of its depth for every station to be read alike: every
// fifteen degrees round the half round. They run round the heel's cove and the nape too, or a
// station read off between them shows as a crease
const NECK_ROWS = [0.26, 0.5, 0.71, 0.87, 0.97];
// a line's node stays this share of the element size clear of the outline away from the back, and
// a line fanning out round a cove stops before its nodes stand further apart than this share
const NECK_ROW_CLEARANCE = 0.5;
const NECK_ROW_SPREAD = 1.25;
// the back the lines follow is stepped off with a step's length and its turn sharing one budget,
// the element size or this much turn, and ends where the head's back turns more than
// BACK_CORNER_TURN at one point
const NECK_ROW_TURN = TURN.full / 16;
const BACK_CORNER_TURN = Math.PI / 6;
// how far outside a turn of the volute its wall stands, as a share of the element size
const VOLUTE_WALL_SHARE = 0.25;
// a point of the side view this close to an edge of the volute, mm, stands on it
const ON_VOLUTE_EDGE = 0.01;
// how far round the eye below the poll the volute's cheek runs on down into the pegbox's
const VOLUTE_BLEND = TURN.full / 12;
// the sound post is meshed six-sided: a hexagon this much wider than the post has its section's area
const POST_HEXAGON = Math.sqrt(TURN.full / (3 * Math.sqrt(3)));
// how far the heel's flat end may stand off the neck block's curved face, and its foot out past the
// back's edge, and still be glued to them, as a share of the body
const HEEL_GAP_SHARE = 3 / 356;
// ribs whose grain runs within half of this of one another share an orientation, degrees
const GRAIN_STEP = 10;
// a plate's wood is read on a lattice this share of the body apart, the bar's along it this finely
const VOLUME_STEP_SHARE = 8 / 356;
const BAR_VOLUME_STEP_SHARE = 6 / 356;

export interface FemMeshOptions {
  plate: Plate;
  // the element size, mm
  step: number;
  // whether the top carries its bar
  bar: boolean;
}

// the bar as the top's mesh takes it: the line its foot stands on, lower end first, and its underside
// by the distance up that line
interface BarLine { foot: [Pt, Pt]; bottomZAt: (station: number) => number }

// the meshes offered, each with the parts it is built of
type MeshId = 'instrument' | 'top' | 'back' | 'garland' | 'neck';
type SolidId = 'top' | 'back' | 'fingerboard';

const MESH_PARTS: Record<MeshId, WoodPart[]> = {
  instrument: ['top', 'bassBar', 'back', 'ribs', 'linings', 'blocks', 'neck', 'fingerboard', 'soundPost'],
  top: ['top', 'bassBar'],
  back: ['back'],
  garland: ['ribs', 'linings', 'blocks'],
  neck: ['neck', 'fingerboard'],
};

// what a part is called where a mesh names its woods
const PART_ROLES: Record<WoodPart, string> = {
  top: 'top', bassBar: 'bar', back: 'back', ribs: 'ribs', linings: 'linings', blocks: 'blocks', neck: 'neck', fingerboard: 'board', soundPost: 'post',
};

@Component({
  selector: 'app-vf-export-3d-panel',
  imports: [FormsModule, NumberStepperDirective],
  templateUrl: './export-3d-panel.html',
  styleUrls: ['../../../../sidebar.css', '../../violin-family.css'],
})
export class Export3dPanel extends PanelComponentBase implements OnInit, OnDestroy {
  static readonly renderToggles: readonly ViolinFamilyToggleKey[] = [];
  protected readonly pal = ThemeService.getPalette('lamplight');
  @Input() fileName = '';

  protected readonly solids: { id: SolidId; name: string; description: string }[] = [
    { id: 'top', name: 'Top Plate', description: EXPORT_DESCRIPTIONS['stlTop'] },
    { id: 'back', name: 'Back Plate', description: EXPORT_DESCRIPTIONS['stlBack'] },
    { id: 'fingerboard', name: 'Fingerboard', description: EXPORT_DESCRIPTIONS['stlFingerboard'] },
  ];
  protected readonly meshes: { id: MeshId; name: string }[] = [
    { id: 'instrument', name: 'Whole Instrument' }, { id: 'top', name: 'Top Plate' }, { id: 'back', name: 'Back Plate' },
    { id: 'garland', name: 'Ribs, Linings and Blocks' }, { id: 'neck', name: 'Neck and Fingerboard' },
  ];

  // what is exported and how finely: choices about the run, not the instrument, so not in the file
  step = 6;
  modes = 12;
  bar = true;
  post = true;
  // the mesh drawn on the canvas, or null for the instrument as drafted
  shown: MeshId | null = null;
  // what can be exported, read when the canvas is drawn
  solidsReady = new Set<SolidId>();
  meshesReady = new Set<MeshId>();
  // the parts' volumes, read once the panel has drawn, since they take about half a second
  readonly volumes = signal<WoodVolumes | null>(null);
  private volumesTimer: ReturnType<typeof setTimeout> | undefined;

  override ngOnInit(): void {
    this.step = calcSeedStep(this.params);
    super.ngOnInit();
    this.volumesTimer = setTimeout(() => this.volumes.set(solvedWoodVolumes(this.params)));
  }

  ngOnDestroy(): void {
    clearTimeout(this.volumesTimer);
  }

  get hasBar(): boolean {
    return !!this.params.bassBar;
  }

  get hasPost(): boolean {
    return !!this.params.stringSetup;
  }

  private baseName(): string {
    return this.fileName.trim() || 'violin-family';
  }

  downloadStl(id: SolidId): void {
    let p = this.params;
    if (id === 'fingerboard') {
      let solid = fingerboardStl(p);
      if (solid) downloadStlFile(`${this.baseName()}-fingerboard.stl`, solid);
      return;
    }
    let surface = p.arching ? solvedCrossArching(p)?.[id] : null;
    if (surface) downloadStlFile(`${this.baseName()}-${id}-plate.stl`, plateStl(p, surface, id));
  }

  // the bar and the post go in only where they are drafted and toggled on
  private partsIn(id: MeshId): WoodPart[] {
    let bar = this.bar && this.hasBar, post = this.post && this.hasPost;
    return MESH_PARTS[id].filter(part => (part !== 'bassBar' || bar) && (part !== 'soundPost' || post));
  }

  // each wood named once with the parts cut from it, and what they weigh once every one is read
  describeMesh(id: MeshId): string {
    let p = this.params, parts = this.partsIn(id);
    let byWood = new Map<string, string[]>();
    for (let part of parts) {
      let name = calcWood(p, part).name;
      byWood.set(name, [...(byWood.get(name) ?? []), PART_ROLES[part]]);
    }
    let woods = [...byWood].map(([name, roles]) => `${name} ${roles.length < 3 ? roles.join(' and ') : `${roles.slice(0, -1).join(', ')} and ${roles[roles.length - 1]}`}`).join('; ');
    let volumes = this.volumes();
    let weighed = volumes && parts.every(part => volumes[part] !== null);
    let grams = weighed ? parts.reduce((sum, part) => sum + volumes[part]! * calcWood(p, part).density * 1e-6, 0) : null;
    return grams === null ? `${woods}.` : `${woods}. ${grams.toFixed(1)} g.`;
  }

  private plateOptions(plate: Plate): FemMeshOptions {
    return { plate, step: this.step, bar: plate === 'top' && this.bar && this.hasBar };
  }

  isBuilt(id: MeshId): boolean {
    let p = this.params;
    if (id === 'top' || id === 'back') return isFemBuilt(p, this.plateOptions(id));
    if (id === 'garland') return isFemGarlandBuilt(p, this.step);
    if (id === 'neck') return isFemNeckBuilt(p, this.step);
    return isFemInstrumentBuilt(p, this.step, this.bar && this.hasBar, this.post && this.hasPost);
  }

  // the mesh as held, built first if it isn't, which takes seconds
  private buildMesh(id: MeshId): FemSolve | GarlandFemSolve | NeckFemSolve | InstrumentFemSolve | null {
    let p = this.params;
    if (id === 'top' || id === 'back') return solvedFem(p, this.plateOptions(id));
    if (id === 'garland') return solvedFemGarland(p, this.step);
    if (id === 'neck') return solvedFemNeck(p, this.step);
    return solvedFemInstrument(p, this.step, this.bar && this.hasBar, this.post && this.hasPost);
  }

  describeBuilt(id: MeshId): string {
    if (!this.isBuilt(id)) return 'Mesh not built yet. Takes a few seconds.';
    let m = this.buildMesh(id)!;
    if (!m.nodes.length) return '';
    let elements = calcFemElements(id, m);
    return `${m.nodes.length.toLocaleString('en-US')} nodes, ${elements.toLocaleString('en-US')} elements.${this.shown === id ? ' On the canvas now.' : ''}`;
  }

  preview(id: MeshId): void {
    this.buildMesh(id);
    this.shown = id;
    this.drawCanvas();
    this.reportSolveFailures();
  }

  reportSolveFailures(): void {
    reportFailures(this.shownFailures, '3D Export');
  }

  saveDeck(id: MeshId): void {
    let built = this.buildMesh(id);
    if (!built) return;
    this.shownFailures = built.failures;
    if (!this.shownFailures.length && !(this.modes > 0)) {
      this.shownFailures = [readFailure(new DraftError(needsAboveZero('CalculiX deck', 'modes'), 'mesh.modes'), 'CalculiX deck')];
    }
    if (this.shownFailures.length) {
      this.reportSolveFailures();
      return;
    }
    let p = this.params, name = this.baseName();
    if (id === 'garland') saveDeckFile(`${name}-garland.inp`, buildGarlandDeck(p, built as GarlandFemSolve, this.modes, name));
    else if (id === 'neck') saveDeckFile(`${name}-neck.inp`, buildNeckDeck(p, built as NeckFemSolve, this.modes, name));
    else if (id === 'instrument') saveDeckFile(`${name}-instrument.inp`, buildInstrumentDeck(p, built as InstrumentFemSolve, this.modes, name));
    else saveDeckFile(`${name}-${id}.inp`, buildFemDeck(p, built as FemSolve, this.modes, name));
  }

  // the element size, the modes or a toggle has moved: a mesh built with other options comes off the
  // canvas, and what failed with the old ones is no longer red
  changeOptions(): void {
    this.drawCanvas();
  }

  protected buildCanvasLayers(): RenderLayer[] {
    let p = this.params;
    let arched = p.arching ? solvedCrossArching(p) : null;
    this.solidsReady = new Set(this.solids.map(s => s.id).filter(id => id === 'fingerboard' ? !!solvedFingerboard(p) : !!arched?.[id]));
    let meshing = isLocalHost() && !!p.graduation;
    let neckDrafted = !!(p.neck && p.scroll && p.stringSetup);
    this.meshesReady = new Set(!meshing ? [] : this.meshes.map(m => m.id).filter(id => (id !== 'neck' && id !== 'instrument') || neckDrafted));
    if (this.shown && (!this.meshesReady.has(this.shown) || !this.isBuilt(this.shown))) this.shown = null;
    this.shownFailures = this.shown ? this.buildMesh(this.shown)!.failures : [];

    let pc = solvedPlateContour(p)!;
    let n = p.neck ? solveNeck(p) : null;
    let views = !!n?.neckTop;
    let g = p.graduation ? solvedGraduation(p) : null;
    // the instrument as the neck panel shows it once there is a neck, the garland under the top
    // and the board over it; the plates alone before that
    let front: RenderLayer[] = [...(g ? [renderGarland(g, this.pal)] : []), ...(p.stringSetup ? [renderBoardInPlan(p, this.pal)] : [])];
    if (this.shown === 'instrument') {
      // everything as it was drafted, the post under the top while it is in, and the whole mesh over it all
      let whole = solvedFemInstrument(p, this.step, this.bar && this.hasBar, this.post && this.hasPost)!;
      let post = this.post && p.stringSetup ? solveStringSetup(p)?.soundPost : null;
      if (post) front.push(renderCircle(post, this.pal.ink(POST_INK), false, '2 2'));
      front.push(renderFemInstrument(whole, this.pal), renderSolveFailures(whole.failures, this.pal.alert));
    } else if (this.shown === 'neck') {
      // the board over the neck in plan as it was drafted, and the mesh over the neck's side
      let neck = solvedFemNeck(p, this.step)!;
      let side = [renderFemNeck(neck, this.pal), renderSolveFailures(neck.failures, this.pal.alert)];
      return views ? renderNeckViews(p, n!, pc, this.pal, { ground: true, front: [renderBoardInPlan(p, this.pal)], side }) : side;
    } else if (this.shown === 'garland') {
      let mesh = solvedFemGarland(p, this.step)!;
      return [renderGarland(g!, this.pal), renderFemGarland(mesh, this.pal), renderSolveFailures(mesh.failures, this.pal.alert)];
    } else if (this.shown === 'top' || this.shown === 'back') {
      // a plate alone: the top with its holes, or the back where the plate contour lays it, to the top's left
      let back = this.shown === 'back';
      let s = solvedFem(p, this.plateOptions(this.shown))!;
      let outline = back ? [renderBackPlate(p, pc, this.pal, solvedRibArcs(p))] : [renderPlateContour(p, pc, this.pal, this.flags, false, false), renderFholes(p, this.pal)];
      return [
        ...outline,
        renderTranslatedLayers([renderFemMesh(s, this.pal), renderSolveFailures(s.failures, this.pal.alert)], back ? -p.body.width * PLATE_LAYOUT_GAP : 0),
      ];
    }
    return views ? renderNeckViews(p, n!, pc, this.pal, { ground: true, front }) : [renderPlateContour(p, pc, this.pal, this.flags, false), renderFholes(p, this.pal), ...front];
  }
}

// a built mesh's elements, of every kind it holds
function calcFemElements(id: MeshId, m: FemSolve | GarlandFemSolve | NeckFemSolve | InstrumentFemSolve): number {
  if (id === 'top' || id === 'back') {
    let s = m as FemSolve;
    return s.triangles.length + s.web.length;
  }
  if (id === 'neck') {
    let s = m as NeckFemSolve;
    return s.wedges.length + s.bricks.length;
  }
  if (id === 'garland') {
    let s = m as GarlandFemSolve;
    return s.runs.reduce((sum, run) => sum + run.ribs.length + run.linings.length, s.wedges.length);
  }
  let v = m as InstrumentFemSolve;
  return v.top.length + v.back.length + v.web.length + v.blocks.length + v.neck.length + v.board.length + v.post.length
    + v.runs.reduce((sum, run) => sum + run.ribs.length + run.linings.length, 0);
}

// the string setup with its board and scoop standing, or null
function solvedFingerboard(p: ViolinFamilyParams): StringSetupSolve | null {
  let s = p.stringSetup && p.neck ? solveStringSetup(p) : null;
  if (!s || !isBoardCrowned(p, s) || solveScoop(p, s).failures.length) return null;
  return s;
}

// the fingerboard as a solid for the CNC, in its own frame: the gluing face flat on z = 0, the nut
// end on y = 0 and the board running up +y, which puts the bass edge at +x in a right-handed frame,
// the mirror of the front view's. The top is the conical crown standing on the chord between the
// two scooped edges at each station, that station's radius. The outline is sampled a grid step
// apart all round so the end walls follow the crown and the long walls the scoop. Null while the
// board or the scoop doesn't solve
export function fingerboardStl(p: ViolinFamilyParams, gridMm = 0.5): ArrayBuffer | null {
  let s = solvedFingerboard(p);
  if (!s) return null;
  let neckTop = s.neck.neckTop!, end = s.fingerboardEnd!;
  let length = dist(neckTop, end);
  let halfAt = (d: number) => neckHalfWidthAt(p, s.neck, pointAtDistanceToward(neckTop, end, d).y);
  let topZ = (x: number, d: number) => fingerboardSurfaceZAt(p, s, -x, d);
  let outline: [number, number][] = [];
  let topHalf = halfAt(0), endHalf = halfAt(length);
  let corners: [number, number][] = [[-topHalf, 0], [topHalf, 0], [endHalf, length], [-endHalf, length]];
  for (let k = 0; k < 4; k++) {
    let from = corners[k], to = corners[(k + 1) % 4];
    let steps = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / gridMm));
    for (let i = 0; i < steps; i++) outline.push([from[0] + (to[0] - from[0]) * i / steps, from[1] + (to[1] - from[1]) * i / steps]);
  }
  let widest = Math.max(topHalf, endHalf);
  return buildHeightFieldStl((x, y) => (y < 0 || y > length || Math.abs(x) > halfAt(y)) ? null : topZ(x, y), {
    xMin: -widest - 1, xMax: widest + 1, yMin: -1, yMax: length + 1, gridMm, baseZ: 0,
    outline,
    outlineTopZ: (x, y) => topZ(x, Math.max(0, Math.min(length, y))),
  });
}

// a plate as a solid for the CNC: the carved surface over a flat base the plate's thickness down,
// walled at the plate's own outline rather than the grid's staircase. The grid reaches the
// outline's own bounds, so the back's button, past the body's end, is solid: flat land there, so
// the edge thickness
export function plateStl(p: ViolinFamilyParams, surface: PlateSurface, plate: Plate, gridMm = 0.5): ArrayBuffer {
  let thickness = p.arching![plate].thickness;
  let xMax = p.body.width / 2 + p.body.overhang + p.body.rib + 2;
  let yMax = Math.max(p.body.height, ...surface.outline.map(pt => pt.y)) + 1;
  let zAt = plateZAt(surface);
  return buildHeightFieldStl((x, y) => { let z = zAt(x, y); return z === null ? null : thickness + z; }, {
    xMin: -xMax, xMax, yMin: -1, yMax, gridMm, baseZ: 0,
    outline: surface.outline.map(pt => [pt.x, pt.y] as [number, number]),
    outlineTopZ: thickness,
  });
}

// whether the mesh held on the params is of these options: built, and nothing it was built from
// moved since. No wood field is among what clears it
export function isFemBuilt(p: ViolinFamilyParams, options: FemMeshOptions): boolean {
  updateSolved(p);
  return p.solved!.femMesh.solve?.options === JSON.stringify(options);
}

// the mesh as held on the params, with the wood checked against it. It is built first if an edit
// has cleared it or it was built with other options, which takes seconds: the panel asks only once
// isFemBuilt() says it stands, or the button has been pressed
export function solvedFem(p: ViolinFamilyParams, options: FemMeshOptions): FemSolve | null {
  if (!p.graduation) return null;
  updateSolved(p);
  let held = p.solved!.femMesh;
  let built = JSON.stringify(options);
  if (held.solve?.options !== built) held.solve = { options: built, mesh: solveFemMesh(p, options) };
  let s: FemSolve = { ...held.solve.mesh, failures: [...held.solve.mesh.failures] };

  try { needWoods(p, options.plate === 'top' && s.web.length ? ['top', 'bassBar'] : [options.plate]); } catch (e) { s.failures.push(readFailure(e, 'Wood')); }
  return s;
}

// `garland` is given when the plate is to be glued to one: its mesh then stands on the garland's,
// and has a seat for the sound post where `post` stands, as the top's plan has it
function solveFemMesh(p: ViolinFamilyParams, options: FemMeshOptions, garland: GarlandFemSolve | null = null, post: Circle | null = null): FemSolve {
  let s: FemSolve = {
    plate: options.plate, seat: [], post: [], plan: [], nodes: [], normals: [], thickness: [], corners: 0, triangles: [], web: [],
    webVolume: 0, plateVolume: 0, barVolume: 0, minAngle: 0, failures: [],
  };
  let bar: BarLine | null = null;
  if (options.bar && options.plate === 'top' && p.bassBar) try { bar = calcBarLine(p); } catch (e) { s.failures.push(readFailure(e, 'Bass bar')); }
  try { solvePlateMesh(p, options, bar, garland, post, s); } catch (e) { s.failures.push(readFailure(e, 'Mesh')); }
  return s;
}

function calcBarLine(p: ViolinFamilyParams): BarLine {
  let b = solveBassBar(p, 1)!;
  if (b.failures.length || b.knots.length < 2) throw new DraftError(leftOutOfMesh('Bass bar', 'bass bar'), 'bassBar');
  let lower = lerpVec(b.lowerLeft!, b.lowerRight!, 0.5);
  let upper = lerpVec(b.upperLeft!, b.upperRight!, 0.5);
  return { foot: [lower, upper], bottomZAt: makeMonotoneSpline(b.knots.map(k => k.bottom.y), b.knots.map(k => k.bottom.x)) };
}

// a mesh with an element lost or folded is kept beside its failure, so the panel can draw where
function solvePlateMesh(p: ViolinFamilyParams, options: FemMeshOptions, bar: BarLine | null, garland: GarlandFemSolve | null, post: Circle | null, s: FemSolve): void {
  let { plate, step } = options;
  needStep(p, step);
  let surface = solvedCrossArching(p)?.[plate];
  let field = solvedThicknessField(p, plate);
  if (!surface || !field) throw new DraftError(graduateFirst(plate), `graduation.${plate}`);
  let holes = plate === 'top' ? solvedGraduation(p)?.holes ?? [] : [];
  // the back is turned over, so the post's corners run round it the other way and still pair off with the top's
  let side = plate === 'back' ? -1 : 1;
  let hexagon = post ? Array.from({ length: 6 }, (_, k) => new Pt(side * (post.x + post.r * POST_HEXAGON * Math.cos(k * TURN.full / 6)), post.y + post.r * POST_HEXAGON * Math.sin(k * TURN.full / 6))) : null;
  let glued = garland ? buildGluedPlateMesh(surface.outline, holes, bar ? [bar.foot] : [], step, step * HOLE_STEP_SHARE, garland, plate === 'back', hexagon) : null;
  if (garland && !glued) throw new DraftError(garlandOpen(), 'graduation');
  let mesh = glued?.mesh ?? buildTriangleMesh(surface.outline, holes, bar ? [bar.foot] : [], step, step * HOLE_STEP_SHARE);
  s.seat = glued?.seat ?? [];
  s.post = glued?.post ?? [];

  // a row is the slow part of a surface read; the lattice shares its rows
  let rows = new Map<number, SurfaceRow>();
  let zAt = (x: number, y: number): number | null => {
    let row = rows.get(y) ?? rows.set(y, rowAt(surface, y)).get(y)!;
    return surfaceZAt(surface, x, y, row);
  };
  let edge = p.arching![plate].thickness;
  let isPlumb = (n: number): boolean => s.seat[n] < -1 || s.seat[n] >= 0;
  mesh.nodes.forEach((q, n) => {
    // a node on the outline can read as just off the plate, where the land is level
    let z = zAt(q.x, q.y) ?? 0;
    s.plan.push(q);
    if (isPlumb(n)) {
      // out at the edge the inside is the flat gluing face, an edge thickness under the outside's
      // edge, whatever the channel does above: the node stays plumb, over its seat if it has one
      s.normals.push({ x: 0, y: 0, z: 1 });
      s.thickness.push(z + edge);
      s.nodes.push(new Pt3D(q.x, q.y, (z - edge) / 2));
      return;
    }
    let normal = heightFieldNormalAt(zAt, q.x, q.y, z, NORMAL_STEP);
    let thickness = field.at(q.x, q.y);
    s.normals.push(normal);
    s.thickness.push(thickness);
    s.nodes.push(stepAlong3(new Pt3D(q.x, q.y, z), normal, -thickness / 2));
  });
  // the channel's wall is narrower than an element, so a midside node can stand on it with both its
  // edge's ends on the level, and leaning in alone it would fold the element. It slides along the
  // plate's slope to halfway between the ends, and leans as they do between them
  let slid = new Set<number>();
  for (let tri of mesh.triangles) {
    for (let k = 0; k < 3; k++) {
      let mid = tri[3 + k], a = tri[k], b = tri[(k + 1) % 3];
      if (isPlumb(mid) || slid.has(mid)) continue;
      slid.add(mid);
      let from = s.nodes[mid], slope = s.normals[mid];
      let x = (s.nodes[a].x + s.nodes[b].x) / 2, y = (s.nodes[a].y + s.nodes[b].y) / 2;
      s.nodes[mid] = new Pt3D(x, y, from.z + (slope.x * (from.x - x) + slope.y * (from.y - y)) / slope.z);
      s.normals[mid] = unitVec3({ x: s.normals[a].x + s.normals[b].x, y: s.normals[a].y + s.normals[b].y, z: s.normals[a].z + s.normals[b].z });
    }
  }
  s.corners = mesh.corners;
  s.triangles = mesh.triangles;
  s.minAngle = mesh.minAngle;
  for (let [a, c, e] of mesh.triangles) {
    let area = cross3(subVec3(s.nodes[c], s.nodes[a]), subVec3(s.nodes[e], s.nodes[a]));
    s.plateVolume += Math.hypot(area.x, area.y, area.z) / 2 * (s.thickness[a] + s.thickness[c] + s.thickness[e]) / 3;
  }

  if (bar && mesh.lineNodes[0]?.length) pushBarWeb(s, mesh.lineNodes[0], bar.foot[0], p.bassBar!.width, bar.bottomZAt);

  if (mesh.lost.length) throw new DraftError(tooLarge('Mesh', 'element size'), 'mesh.step', [], mesh.lost);
  let folded = mesh.triangles.filter(tri => isShellFolded(tri, s.nodes, s.normals, s.thickness));
  if (folded.length) {
    let edges = folded.flatMap(([a, b, c]) => [[a, b], [b, c], [c, a]].map(([u, v]): [Pt, Pt] => [s.plan[u], s.plan[v]]));
    throw new DraftError(elementFolded(s.plan[folded[0][0]]), 'mesh.step', [], edges);
  }
}

// a plate's plan mesh made to stand on a garland's: the garland's own blocks and lining tops in
// plan, the band out to the plate's edge zipped onto the rib line, and the open plate within the
// linings and blocks meshed as a plate alone is, from their inner edge. `seat` names the
// garland's plan node under each node; where there is none it is -2 for a node over the edge's
// flat underside, the glued ground and the overhang past it, and -1 for one over the open plate. `turned` is the back, which is
// drawn from outside and so lies on the garland mirrored. `hexagon` is where a sound post's end
// stands: the open plate is meshed round it as round a hole, and the hole filled with six
// triangles about its centre; `post` names their nodes as a FemSolve does. Null where the glued
// ground's inner edge is not one loop
function buildGluedPlateMesh(outline: Pt[], holes: Pt[][], lines: Pt[][], step: number, holeStep: number, g: GarlandFemSolve, turned: boolean, hexagon: Pt[] | null): { mesh: TriangleMesh; seat: number[]; post: number[] } | null {
  let at = g.plan.map(q => new Pt(turned ? -q.x : q.x, q.y));
  let count = g.plan.length;
  // an edge of the ground that only one block or lining has, and no rib stands on, is its inner edge
  let ribbed = new Set<number>();
  for (let k = 0; k < g.ribLine.length; k += 2) {
    let a = g.ribLine[k], b = g.ribLine[(k + 2) % g.ribLine.length];
    ribbed.add(Math.min(a, b) * count + Math.max(a, b));
  }
  let cells = [...g.triangles, ...g.linings];
  let shared = new Map<number, number>();
  for (let cell of cells) {
    for (let k = 0; k < cell.length; k++) {
      let a = cell[k], b = cell[(k + 1) % cell.length];
      let key = Math.min(a, b) * count + Math.max(a, b);
      shared.set(key, (shared.get(key) ?? 0) + 1);
    }
  }
  let beside = new Map<number, number[]>();
  let inner = 0;
  for (let [key, uses] of shared) {
    if (uses !== 1 || ribbed.has(key)) continue;
    let a = Math.floor(key / count), b = key % count;
    beside.set(a, [...(beside.get(a) ?? []), b]);
    beside.set(b, [...(beside.get(b) ?? []), a]);
    inner++;
  }
  if (!inner || [...beside.values()].some(pair => pair.length !== 2)) return null;
  let loop = [beside.keys().next().value!];
  for (let before = -1; loop.length <= inner;) {
    let here = loop[loop.length - 1];
    let next = beside.get(here)!.find(n => n !== before)!;
    if (next === loop[0]) break;
    before = here;
    loop.push(next);
  }
  if (loop.length !== inner) return null;

  let edge = loop.map(n => at[n]);
  let open = buildTriangleMesh(edge, holes, lines, step, holeStep, edge, [], hexagon ? [hexagon] : []);
  let onLoop = new Map(loop.map(n => [`${at[n].x.toFixed(6)} ${at[n].y.toFixed(6)}`, n]));
  let corners: Pt[] = [];
  let seat: number[] = [];
  let cornerOf = new Map<number, number>();
  let openCorner: number[] = [];
  for (let k = 0; k < open.corners; k++) {
    let n = onLoop.get(`${open.nodes[k].x.toFixed(6)} ${open.nodes[k].y.toFixed(6)}`);
    if (n !== undefined) cornerOf.set(n, corners.length);
    openCorner.push(corners.length);
    corners.push(n !== undefined ? at[n] : open.nodes[k]);
    seat.push(n ?? -1);
  }
  for (let n of cells.flat()) {
    if (cornerOf.has(n)) continue;
    cornerOf.set(n, corners.length);
    corners.push(at[n]);
    seat.push(n);
  }
  let triples = open.triangles.map(tri => tri.slice(0, 3).map(k => openCorner[k]));
  // the post's six corners are found among the open plate's nodes; a corner the mesh didn't keep leaves the post off
  let rim = (hexagon ?? []).map(q => openCorner[open.nodes.findIndex((node, k) => k < open.corners && dist(node, q) < 1e-6)]);
  let centre = corners.length;
  if (hexagon && rim.every(n => n !== undefined)) {
    corners.push(new Pt(hexagon.reduce((sum, q) => sum + q.x, 0) / 6, hexagon.reduce((sum, q) => sum + q.y, 0) / 6));
    seat.push(-1);
    for (let k = 0; k < 6; k++) triples.push([centre, rim[k], rim[(k + 1) % 6]]);
  } else {
    rim = [];
  }
  let openCount = triples.length;
  for (let tri of g.triangles) triples.push(tri.map(n => cornerOf.get(n)!));
  for (let [a, b, c, d] of g.linings.map(quad => quad.map(n => cornerOf.get(n)!))) triples.push([a, b, c], [a, c, d]);

  let chain = g.ribLine.filter((_, k) => k % 2 === 0);
  let band = buildEdgeBand(chain.map(n => at[n]), outline, step);
  let outerFrom = corners.length;
  for (let q of band.outer) {
    corners.push(q);
    seat.push(-1);
  }
  for (let tri of band.triangles) triples.push(tri.map(k => k < chain.length ? cornerOf.get(chain[k])! : outerFrom + k - chain.length));

  let nodes = [...corners];
  let { triangles, midsides } = addMidsides(nodes, triples.map(([a, b, c]) => {
    let turn = (nodes[b].x - nodes[a].x) * (nodes[c].y - nodes[a].y) - (nodes[c].x - nodes[a].x) * (nodes[b].y - nodes[a].y);
    return turn > 0 ? [a, b, c] : [a, c, b];
  }));
  while (seat.length < nodes.length) seat.push(-1);
  // a garland edge's midside node may stand off the chord, on the curve; the plate's goes there
  for (let [a, mid, b] of g.edges) {
    let u = cornerOf.get(a), v = cornerOf.get(b);
    let shares = u === undefined || v === undefined ? undefined : midsides.get(Math.min(u, v) * corners.length + Math.max(u, v));
    if (shares === undefined) continue;
    nodes[shares] = at[mid];
    seat[shares] = mid;
  }
  // every other node outside the open plate is over the flat of the edge all the same
  for (let tri of triangles.slice(openCount)) {
    for (let n of tri) {
      if (seat[n] === -1) seat[n] = -2;
    }
  }
  let lineNodes = open.lineNodes.map(line => line.map((k, i) => {
    if (i % 2 === 0) return openCorner[k];
    let u = openCorner[line[i - 1]], v = openCorner[line[i + 1]];
    return midsides.get(Math.min(u, v) * corners.length + Math.max(u, v))!;
  }));
  let post = rim.length ? [
    centre, ...rim,
    ...rim.map(n => midsides.get(Math.min(centre, n) * corners.length + Math.max(centre, n))!),
    ...rim.map((n, k) => midsides.get(Math.min(n, rim[(k + 1) % 6]) * corners.length + Math.max(n, rim[(k + 1) % 6]))!),
  ] : [];
  return { mesh: { nodes, corners: corners.length, triangles, lineNodes, loopNodes: [], lost: open.lost, minAngle: open.minAngle }, seat, post };
}

// the bar as a web: under each node along its foot a node on its underside, and between each pair
// of corners a quadrilateral, its upper edge the plate's own. The web hangs from the plate's
// mid-surface, half a plate above the bar's glued face, so its volume is kept beside the bar's own
function pushBarWeb(s: FemSolve, along: number[], lowerEnd: Pt, width: number, bottomZAt: (station: number) => number): void {
  let under: number[] = [];
  let depth: number[] = [];
  for (let n of along) {
    let top = s.nodes[n];
    let z = bottomZAt(Math.hypot(s.plan[n].x - lowerEnd.x, s.plan[n].y - lowerEnd.y));
    under.push(s.nodes.length);
    depth.push(top.z - z);
    s.nodes.push(new Pt3D(top.x, top.y, z));
    s.plan.push(s.plan[n]);
    s.normals.push(s.normals[n]);
    s.thickness.push(width);
  }
  let middles = new Map<number, number>();
  for (let k = 0; k + 2 < along.length; k += 2) {
    if (depth[k] < MIN_WEB || depth[k + 2] < MIN_WEB) continue;
    for (let end of [k, k + 2]) {
      if (middles.has(end)) continue;
      let top = s.nodes[along[end]], bottom = s.nodes[under[end]];
      middles.set(end, s.nodes.length);
      s.nodes.push(new Pt3D((top.x + bottom.x) / 2, (top.y + bottom.y) / 2, (top.z + bottom.z) / 2));
      s.plan.push(s.plan[along[end]]);
      s.normals.push(s.normals[along[end]]);
      s.thickness.push(width);
    }
    s.web.push([under[k], under[k + 2], along[k + 2], along[k], under[k + 1], middles.get(k + 2)!, along[k + 1], middles.get(k)!]);
    let run = Math.hypot(s.plan[along[k + 2]].x - s.plan[along[k]].x, s.plan[along[k + 2]].y - s.plan[along[k]].y);
    let carved = [k, k + 2].map(end => Math.max(0, depth[end] - s.thickness[along[end]] * s.normals[along[end]].z / 2));
    s.webVolume += width * run * (depth[k] + depth[k + 2]) / 2;
    s.barVolume += width * run * (carved[0] + carved[1]) / 2;
  }
}

// a wood's nine constants in the deck's units, in axes that run 1 along the grain, 2 as `second`
// says and 3 the way that is left: across the rings (R) or along them (T). Taken the other way
// round, the across–through Poisson ratio is the through–across one, nuRT × ET / ER
export function calcWoodMaterial(name: string, wood: WoodConstants, second: 'R' | 'T', densityShare = 1): FemMaterial {
  let [EL, ER, ET] = wood.stiffness.map(e => e * 1000);
  let [GLR, GLT, GRT] = wood.shear.map(g => g * 1000);
  let [nuLR, nuLT, nuRT] = wood.poisson;
  let density = wood.density * 1e-12 * densityShare;
  return second === 'R'
    ? { name, density, E1: EL, E2: ER, E3: ET, nu12: nuLR, nu13: nuLT, nu23: nuRT, G12: GLR, G13: GLT, G23: GRT }
    : { name, density, E1: EL, E2: ET, E3: ER, nu12: nuLT, nu13: nuLR, nu23: nuRT * ET / ER, G12: GLT, G13: GLR, G23: GRT };
}

// the deck for a free plate: no supports, so the first six modes are the plate moving whole and
// that many more are asked for. A carved plate's grain runs straight up the body whatever the arch
// does, so one orientation serves every element, the rings standing across the plate. The bar's
// grain follows the bar, its rings upright
export function buildFemDeck(p: ViolinFamilyParams, s: FemSolve, modes: number, name: string): string {
  let plateName = s.plate.toUpperCase();
  let heading = [`${name}, ${s.plate} plate, free`];
  let materials = [calcWoodMaterial(`${plateName}_WOOD`, calcWood(p, s.plate), 'R')];
  let orientations = [{ name: 'PLATE_GRAIN', x: { x: 0, y: 1, z: 0 }, xy: { x: -1, y: 0, z: 0 } }];
  let sets: FemShellSet[] = [{ name: plateName, type: 'S6', elements: s.triangles, material: `${plateName}_WOOD`, orientation: 'PLATE_GRAIN', thickness: null, normals: s.normals }];
  if (s.web.length) {
    let along: Vec3 = { ...vecAtAngle(p.bassBar!.angle * TURN.degree), z: 0 };
    // the web's upper half-plate of wood is the plate's already, so the bar's weight is spread over the web
    let share = s.barVolume / s.webVolume;
    heading.push(`** bass bar: density scaled by ${share.toFixed(3)}, the web hanging from the plate's mid-surface`);
    materials.push(calcWoodMaterial('BAR_WOOD', calcWood(p, 'bassBar'), 'T', share));
    orientations.push({ name: 'BAR_GRAIN', x: along, xy: { x: 0, y: 0, z: 1 } });
    sets.push({ name: 'BASS_BAR', type: 'S8R', elements: s.web, material: 'BAR_WOOD', orientation: 'BAR_GRAIN', thickness: p.bassBar!.width, normals: null });
  }
  return buildCalculixDeck({ heading, nodes: s.nodes, thickness: s.thickness, sets, solids: [], ties: [], materials, orientations, modes: modes + RIGID_MODES });
}

export function isFemGarlandBuilt(p: ViolinFamilyParams, step: number): boolean {
  updateSolved(p);
  return p.solved!.femGarland.solve?.step === step;
}

// the garland as held on the params, with the wood checked against it; built first, as the
// plate's mesh is, if an edit has cleared it or it was built at another element size
export function solvedFemGarland(p: ViolinFamilyParams, step: number): GarlandFemSolve | null {
  if (!p.graduation) return null;
  updateSolved(p);
  let held = p.solved!.femGarland;
  if (held.solve?.step !== step) held.solve = { step, mesh: solveFemGarland(p, step) };
  let s: GarlandFemSolve = { ...held.solve.mesh, failures: [...held.solve.mesh.failures] };
  try { needWoods(p, ['ribs', 'linings', 'blocks']); } catch (e) { s.failures.push(readFailure(e, 'Wood')); }
  return s;
}

function solveFemGarland(p: ViolinFamilyParams, step: number): GarlandFemSolve {
  let s: GarlandFemSolve = { plan: [], triangles: [], ribLine: [], lined: [], edges: [], linings: [], tops: [], feet: [], nodes: [], normals: [], runs: [], wedges: [], ribVolume: 0, liningVolume: 0, blockVolume: 0, failures: [] };

  try { solveGarlandMesh(p, step, s); } catch (e) { s.failures.push(readFailure(e, 'Mesh')); }
  return s;
}

// the blocks are meshed first, each in plan, and the rib line stepped off between them, so a rib
// glued over a block stands on the block's own nodes. Every plan node is then a column, the rows
// the same height all round: the lower linings, the open rib, the upper linings. A lining is a
// row of bricks behind the rib, sharing the rib's nodes on its glued face and a block's where it
// butts against one. A rib stands square to
// the back, and the taper only shortens it toward the neck
function solveGarlandMesh(p: ViolinFamilyParams, step: number, s: GarlandFemSolve): void {
  needStep(p, step);
  let gr = p.graduation!;
  let rib = solvedRibArcs(p), g = solvedGraduation(p);
  let ribPath = rib ? definePurflingPath(p, rib, 0) : null;
  if (!ribPath || !g?.blocks || !g.lining) throw new DraftError(drawFirst('Graduation', 'blocks and linings'), 'graduation');
  let taper = p.arching ? solveRibTaper(p) : null;
  if (!taper) throw new DraftError(drawFirst('Long Arching', 'ribs'), 'arching');
  let liningHeight = gr.liningHeight;
  let ribHeight = Math.min(taper.zLower, taper.zUpper);
  if (!(liningHeight > 0 && 2 * liningHeight < ribHeight)) throw new DraftError(outOfRange('Graduation', 'lining height', 0, ribHeight / 2, 'mm'), 'graduation.liningHeight');

  // the rib line counterclockwise from its widest point on the right, which no block reaches
  let read = flattenPath(ribPath, RIB_READ)[0];
  if (signedPolygonArea(read) < 0) read.reverse();
  let widest = read.reduce((best, q, i) => q.x > read[best].x ? i : best, 0);
  let once = [...read.slice(widest), ...read.slice(0, widest), read[widest]];
  let onceCum = polylineCumulativeLengths(once);
  let around = onceCum[onceCum.length - 1];
  // twice round, so the last stretch can run on past where the loop was opened
  let twice = [...once, ...once.slice(1)];
  let twiceCum = polylineCumulativeLengths(twice);

  let mouldBlocks = [
    { path: g.blocks.neck, name: 'neck block', field: 'mould.neckBlock.width' },
    { path: g.blocks.end, name: 'end block', field: 'mould.endBlock.width' },
    ...g.blocks.corners.map((path, i) => i < 2
      ? { path, name: 'upper corner block', field: 'mould.upperCornerBlock.width' }
      : { path, name: 'lower corner block', field: 'mould.lowerCornerBlock.width' }),
  ];
  let faces: { nodes: number[]; from: number; to: number; block: { name: string; field: string } }[] = [];
  // where a lining butts against a block: the rib node at the block's edge, and the block's own
  // nodes halfway through the lining and on its inner edge
  let butts: { rib: number; halfway: number; inner: number }[] = [];
  let wedgePlans: number[][] = [];
  for (let block of mouldBlocks) {
    // the block's edge gets a node where it leaves the ribs and another a lining's thickness in,
    // so the stretch between is one element's edge: the face the lining's end is glued to
    let edge = flattenPath(block.path, 0.5)[0];
    let off = edge.map(q => projectOntoPolyline(q, once, onceCum).dist);
    let keep: Pt[] = [];
    let added: { after: number; at: Pt }[] = [];
    // a block's square corner can stand on that stretch, the ribs leaving by one side of it and the
    // lining by the other; the lining is cut straight across it
    let cutOff = new Set<number>();
    for (let way of [1, -1]) {
      let leaves = edge.findIndex((_, i) => off[i] < ON_RIB && off[(i + way + edge.length) % edge.length] >= ON_RIB);
      for (let i = leaves, walked = 0; leaves >= 0 && walked < edge.length; walked++) {
        let next = (i + way + edge.length) % edge.length;
        if (off[next] < ON_RIB) break;
        if (off[next] >= gr.lining) {
          let t = (gr.lining - off[i]) / (off[next] - off[i]);
          let meet = new Pt(edge[i].x + (edge[next].x - edge[i].x) * t, edge[i].y + (edge[next].y - edge[i].y) * t);
          // a corner block is trimmed from this very point, so its edge may hold it already
          let held = [edge[i], edge[next]].find(q => dist(q, meet) < ON_RIB);
          keep.push(edge[leaves], held ?? meet);
          if (!held) added.push({ after: way > 0 ? i : next, at: meet });
          for (let k = (leaves + way + edge.length) % edge.length; k !== next; k = (k + way + edge.length) % edge.length) {
            if (edge[k] !== held) cutOff.add(k);
          }
          break;
        }
        i = next;
      }
    }
    let mesh = buildTriangleMesh(edge.flatMap((q, i) => [...(cutOff.has(i) ? [] : [q]), ...added.filter(a => a.after === i).map(a => a.at)]), [], [], step, step, keep);
    let ring = mesh.loopNodes[0];
    if (mesh.lost.length || !ring.length) throw new DraftError(tooLarge('Mesh', 'element size'), 'mesh.step', [], mesh.lost);
    let base = s.plan.length;
    s.plan.push(...mesh.nodes);
    for (let tri of mesh.triangles) wedgePlans.push(tri.map(n => n + base));

    // the block's outer face: the one stretch of its edge that runs along the rib line
    let on = ring.map(n => projectOntoPolyline(mesh.nodes[n], once, onceCum));
    let count = ring.length / 2;
    let glued = Array.from({ length: count }, (_, k) => on[2 * k].dist < ON_RIB && on[2 * k + 1].dist < MIDSIDE_ON_RIB * step && on[(2 * k + 2) % ring.length].dist < ON_RIB);
    let first = glued.findIndex((is, k) => is && !glued[(k + count - 1) % count]);
    let face = first < 0 ? [] : [ring[2 * first]];
    let last = first;
    for (; first >= 0 && glued[last % count]; last++) face.push(ring[(2 * last + 1) % ring.length], ring[(2 * last + 2) % ring.length]);
    if (first < 0 || last - first !== glued.filter(is => is).length) throw new DraftError(blockOffRibs(), 'mould', [], [], mesh.nodes.slice(0, 1));
    for (let [end, way] of [[2 * first, -1], [2 * last, 1]]) {
      let [rib, halfway, inner] = [0, way, 2 * way].map(k => ring[(end + k + ring.length) % ring.length]);
      if (!keep.some(q => dist(q, mesh.nodes[inner]) < 1e-6)) throw new DraftError(liningOffBlock(block.name), block.field, [], [], [mesh.nodes[rib]]);
      butts.push({ rib: rib + base, halfway: halfway + base, inner: inner + base });
    }
    let from = on[2 * first].s, to = on[(2 * last) % ring.length].s;
    if (from > to) { face.reverse(); [from, to] = [to, from]; }
    faces.push({ nodes: face.map(n => n + base), from, to, block });
  }

  faces.sort((u, v) => u.from - v.from);
  faces.forEach((face, i) => {
    s.ribLine.push(...face.nodes);
    for (let k = 0; k + 2 < face.nodes.length; k += 2) s.lined.push(false);
    let next = faces[(i + 1) % faces.length];
    let free = polylineSlice(twice, twiceCum, face.to, i + 1 < faces.length ? next.from : next.from + around);
    let freeCum = polylineCumulativeLengths(free);
    let length = freeCum[freeCum.length - 1];
    let count = Math.max(1, Math.round(length / step));
    for (let k = 1; k < 2 * count; k++) {
      s.ribLine.push(s.plan.length);
      s.plan.push(pointAtPolylineLength(free, freeCum, k * length / (2 * count)));
    }
    for (let k = 0; k < count; k++) s.lined.push(true);
  });

  // square to the rib line through a node's two neighbours on it, so the ribs turn smoothly. A
  // corner's tip gets none: its two ribs keep their own and meet there as a joint
  let outward = new Map<number, Vec3>();
  s.ribLine.forEach((n, k) => {
    let before = s.plan[s.ribLine[(k + s.ribLine.length - 1) % s.ribLine.length]], at = s.plan[n], after = s.plan[s.ribLine[(k + 1) % s.ribLine.length]];
    let turn = Math.abs(Math.atan2(
      (at.x - before.x) * (after.y - at.y) - (at.y - before.y) * (after.x - at.x),
      (at.x - before.x) * (after.x - at.x) + (at.y - before.y) * (after.y - at.y),
    ));
    let run = dist(before, after);
    if (turn < RIB_JOINT_TURN) outward.set(n, { x: (after.y - before.y) / run, y: (before.x - after.x) / run, z: 0 });
  });

  // behind every node of a lined stretch, a node on the lining's inner edge, and behind a corner
  // one halfway through the lining as well. They stand only as high as the linings do. A lining's
  // end takes the block's nodes instead, so its end face is the block's side
  let corner = new Set([...wedgePlans.flatMap(tri => tri.slice(0, 3)), ...s.ribLine.filter((_, k) => k % 2 === 0)]);
  let ribPlan = s.plan.length;
  let inner = new Map<number, number>();
  let halfway = new Map<number, number>();
  // the rib node each of them stands behind, whose height it takes
  let ribOf = new Map<number, number>();
  for (let butt of butts) {
    inner.set(butt.rib, butt.inner);
    halfway.set(butt.rib, butt.halfway);
  }
  s.lined.forEach((lined, e) => {
    if (!lined) return;
    let a = s.ribLine[2 * e], b = s.ribLine[(2 * e + 2) % s.ribLine.length];
    let chord = dist(s.plan[a], s.plan[b]);
    let square = { x: (s.plan[b].y - s.plan[a].y) / chord, y: (s.plan[a].x - s.plan[b].x) / chord };
    for (let n of [a, s.ribLine[2 * e + 1], b]) {
      if (inner.has(n)) continue;
      let out = outward.get(n) ?? square;
      inner.set(n, s.plan.length);
      ribOf.set(s.plan.length, n);
      s.plan.push(new Pt(s.plan[n].x - out.x * gr.lining, s.plan[n].y - out.y * gr.lining));
      if (!corner.has(n)) continue;
      corner.add(inner.get(n)!);
      halfway.set(n, s.plan.length);
      ribOf.set(s.plan.length, n);
      s.plan.push(new Pt(s.plan[n].x - out.x * gr.lining / 2, s.plan[n].y - out.y * gr.lining / 2));
    }
  });

  // where the ribs leave a block at a shallow angle its face is long, and the lining's next node can
  // stand behind the end of it
  for (let face of faces) {
    let start = s.ribLine.indexOf(face.nodes[0]), end = s.ribLine.indexOf(face.nodes[face.nodes.length - 1]);
    for (let [from, way] of [[start, -2], [end, 2]]) {
      let a = s.ribLine[from], b = s.ribLine[(from + way + s.ribLine.length) % s.ribLine.length];
      let rib = subVec(s.plan[b], s.plan[a]), lining = subVec(s.plan[inner.get(b)!], s.plan[inner.get(a)!]);
      if (dot(rib, lining) < MIN_LINING_RUN * dot(rib, rib)) throw new DraftError(liningOffBlock(face.block.name), face.block.field, [], [[s.plan[inner.get(a)!], s.plan[inner.get(b)!]]]);
    }
  }

  let liningRows = Math.max(1, Math.round(liningHeight / step));
  let openRows = Math.max(1, Math.round((ribHeight - 2 * liningHeight) / step));
  let rows = 2 * liningRows + openRows;
  // a corner of an element stands at every half row, a midside node at the whole rows alone
  let columns = s.plan.map((q, n) => {
    let height = ribHeightAt(p, s.plan[ribOf.get(n) ?? n].y, taper);
    let column: number[] = [];
    for (let half = 0; half <= 2 * rows; half += corner.has(n) ? 1 : 2) {
      let row = half / 2;
      if (n >= ribPlan && row > liningRows && row < rows - liningRows) continue;
      let z = row <= liningRows ? liningHeight * row / liningRows
        : row <= liningRows + openRows ? liningHeight + (height - 2 * liningHeight) * (row - liningRows) / openRows
        : height - liningHeight * (rows - row) / liningRows;
      column[half] = s.nodes.length;
      s.nodes.push(new Pt3D(q.x, q.y, z));
      s.normals.push(outward.get(n) ?? { x: 0, y: 0, z: 0 });
    }
    return column;
  });

  s.tops = columns.map(column => column[2 * rows]);
  s.feet = columns.map(column => column[0]);

  let runs = new Map<number, GarlandRun>();
  for (let e = 0; 2 * e < s.ribLine.length; e++) {
    let a = s.ribLine[2 * e], mid = s.ribLine[2 * e + 1], b = s.ribLine[(2 * e + 2) % s.ribLine.length];
    s.edges.push([a, mid, b]);
    if (s.lined[e]) {
      s.linings.push([a, b, inner.get(b)!, inner.get(a)!]);
      s.edges.push([inner.get(a)!, inner.get(mid)!, inner.get(b)!], [a, halfway.get(a)!, inner.get(a)!], [b, halfway.get(b)!, inner.get(b)!]);
    }
    let length = dist(s.plan[a], s.plan[b]);
    let turn = Math.atan2(s.plan[b].y - s.plan[a].y, s.plan[b].x - s.plan[a].x) / TURN.degree;
    // grain has no sense, so a rib and its mirror across the body may share a run
    let angle = ((Math.round(turn / GRAIN_STEP) * GRAIN_STEP) % 180 + 180) % 180;
    let run = runs.get(angle) ?? runs.set(angle, { angle, ribs: [], linings: [] }).get(angle)!;
    for (let row = 0; row < rows; row++) {
      let low = 2 * row, half = low + 1, high = low + 2;
      let quad = [columns[a][low], columns[b][low], columns[b][high], columns[a][high], columns[mid][low], columns[b][half], columns[mid][high], columns[a][half]];
      let rise = (s.nodes[quad[3]].z - s.nodes[quad[0]].z + s.nodes[quad[2]].z - s.nodes[quad[1]].z) / 2;
      run.ribs.push(quad);
      s.ribVolume += length * rise * p.body.rib;
      if (!s.lined[e] || (row >= liningRows && row < rows - liningRows)) continue;
      let [ia, im, ib] = [a, mid, b].map(n => columns[inner.get(n)!]);
      let [ha, hb] = [a, b].map(n => columns[halfway.get(n)!]);
      run.linings.push([
        ia[low], ib[low], ib[high], ia[high], ...quad.slice(0, 4),
        im[low], ib[half], im[high], ia[half], ...quad.slice(4),
        ha[low], hb[low], hb[high], ha[high],
      ]);
      s.liningVolume += length * rise * gr.lining;
    }
  }
  s.runs = [...runs.values()].sort((u, v) => u.angle - v.angle);

  for (let tri of wedgePlans) {
    let corners = tri.slice(0, 3), mids = tri.slice(3);
    let [a, b, c] = corners.map(n => s.plan[n]);
    let area = ((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
    s.triangles.push(corners);
    s.edges.push([tri[0], tri[3], tri[1]], [tri[1], tri[4], tri[2]], [tri[2], tri[5], tri[0]]);
    s.blockVolume += area * corners.reduce((sum, n) => sum + s.nodes[columns[n][2 * rows]].z, 0) / 3;
    for (let row = 0; row < rows; row++) {
      let low = 2 * row, half = low + 1, high = low + 2;
      s.wedges.push([
        ...corners.map(n => columns[n][low]), ...corners.map(n => columns[n][high]),
        ...mids.map(n => columns[n][low]), ...mids.map(n => columns[n][high]),
        ...corners.map(n => columns[n][half]),
      ]);
    }
  }
}

// the deck for the garland alone, free as a plate's is. The ribs' nodes stand on their inner face,
// so a rib is drawn half its own thickness inside where it is. Rib and lining are on the quarter,
// the grain along the rib and the rings across its height; a block's grain stands upright, its
// rings taken to run across the body, which only the corner blocks would notice
export function buildGarlandDeck(p: ViolinFamilyParams, s: GarlandFemSolve, modes: number, name: string): string {
  let materials = [calcWoodMaterial('RIB_WOOD', calcWood(p, 'ribs'), 'R'), calcWoodMaterial('LINING_WOOD', calcWood(p, 'linings'), 'R'), calcWoodMaterial('BLOCK_WOOD', calcWood(p, 'blocks'), 'R')];
  let orientations: FemOrientation[] = [{ name: 'BLOCK_GRAIN', x: { x: 0, y: 0, z: 1 }, xy: { x: 0, y: 1, z: 0 } }];
  let sets: FemShellSet[] = [];
  let solids: FemSolidSet[] = [{ name: 'BLOCKS', type: 'C3D15', elements: s.wedges, material: 'BLOCK_WOOD', orientation: 'BLOCK_GRAIN' }];
  for (let run of s.runs) {
    let grain = `GRAIN_${run.angle}`;
    orientations.push({ name: grain, x: { ...vecAtAngle(run.angle * TURN.degree), z: 0 }, xy: { x: 0, y: 0, z: 1 } });
    sets.push({ name: `RIBS_${run.angle}`, type: 'S8R', elements: run.ribs, material: 'RIB_WOOD', orientation: grain, thickness: p.body.rib, normals: s.normals });
    if (run.linings.length) solids.push({ name: `LININGS_${run.angle}`, type: 'C3D20', elements: run.linings, material: 'LINING_WOOD', orientation: grain });
  }
  return buildCalculixDeck({ heading: [`${name}, rib garland, free`], nodes: s.nodes, thickness: [], sets, solids, ties: [], materials, orientations, modes: modes + RIGID_MODES });
}

export function isFemNeckBuilt(p: ViolinFamilyParams, step: number): boolean {
  updateSolved(p);
  return p.solved!.femNeck.solve?.step === step;
}

// the neck as held on the params, with the wood checked against it; built first, as the plate's
// mesh is, if an edit has cleared it or it was built at another element size
export function solvedFemNeck(p: ViolinFamilyParams, step: number): NeckFemSolve | null {
  if (!p.graduation) return null;
  updateSolved(p);
  let held = p.solved!.femNeck;
  if (held.solve?.step !== step) held.solve = { step, mesh: solveFemNeck(p, step) };
  let s: NeckFemSolve = { ...held.solve.mesh, failures: [...held.solve.mesh.failures] };
  try { needWoods(p, ['neck', 'fingerboard']); } catch (e) { s.failures.push(readFailure(e, 'Wood')); }
  return s;
}

// half the wood's width at a point of the neck's side view: the section at the station square to the
// fingerboard through the point, from its half width at the front to the back's. At the front it is
// the neck's below the nut, and above it the pegbox's, read by height and never under its throat's.
// At the back it is the spine's; over the button the button's own half width where the station
// meets the back's face; and from the duck tail up the pegbox's back, by height. The section is the
// half round up the neck and along the nape, turning to straight sides up the duck tail's round, so
// the pegbox's back dives into the neck's round there, and up the heel's cove from the button's tip,
// so the heel's sides run down onto the button's outline. It is as deep as the point's distance
// from the side's front and on to its back, the heel's cove and foot and the button's face carried
// on past the root: the foot runs square to the neck, so a depth taken along the station would jump
// across it. On the volute it is the turn's own, femVoluteHalfWidthAt(), running down into the
// pegbox's below the poll
export function femNeckHalfWidthAt(p: ViolinFamilyParams, n: NeckSolve, scroll: ScrollSolve, side: FemNeckSide, at: Pt): number {
  let widths = p.scroll!.widths;
  let angle = p.neck!.angle * TURN.degree;
  let up = vecAtAngle(angle + TURN.quarter);
  let off = subVec(at, n.neckTop!);
  let x = dot(off, vecAtAngle(angle)), y = dot(off, up);
  let volute = y > 0 ? femVoluteHalfWidthAt(side.path, scroll.eye!, new Pt(x, y)) : null;
  if (volute?.share === 1) return volute.half;

  let half = y <= 0 ? neckHalfWidthAt(p, n, stepAlong(n.neckTop!, up, y).y) : Math.max(pegboxWidthAt(p, scroll, y), widths.throat) / 2;
  let back = NECK_SPINE_SHARE * half;
  // how far the section has turned from the half round to straight sides: the pegbox's, from the
  // duck tail up its round, and the heel's, from the button's tip up the cove. A viol's back has no
  // button
  let straight = 0;
  let duckTail = side.stations.find(st => st.key === 'duckTail')!;
  let duckTailRadius = duckTail.width / 2;
  if (y >= duckTail.at.y - duckTailRadius) {
    back = Math.max(pegboxBackWidthAt(p, side.stations, y) / 2, back);
    straight = Math.min((y - duckTail.at.y + duckTailRadius) / duckTailRadius, 1);
  } else if (side.cap) {
    // where the station meets the back's face, and where the cove leaves the neck's back, each
    // from the cap's centre, so the tip is a radius on
    let cap = side.cap;
    let onFace = at.y - at.x * Math.tan(angle) - cap.y;
    let coveStart = pointOnCircle(n.heel!, n.heel!.start);
    let cove = coveStart.y - coveStart.x * Math.tan(angle) - cap.y;
    if (onFace <= cap.r) back = Math.min(Math.max(onFace > 0 ? Math.sqrt(cap.r ** 2 - onFace ** 2) : cap.r, back), half);
    straight = onFace <= cap.r ? 1 : onFace < cove ? (cove - onFace) / (cove - cap.r) : 0;
  }
  let t = femNeckDepthShareAt(side, at);
  let round = Math.sqrt(Math.max(half ** 2 - (half ** 2 - back ** 2) * t * t, 0));
  let pegbox = round + (half + (back - half) * t - round) * straight;
  return volute ? pegbox + (volute.half - pegbox) * volute.share : pegbox;
}

// how far a point of the neck's side view stands from its front, as a share of the way on to its back
function femNeckDepthShareAt(side: FemNeckSide, at: Pt): number {
  let depth = projectOntoPolyline(at, side.front, side.frontLengths).dist;
  let through = depth + projectOntoPolyline(at, side.behind, side.behindLengths).dist;
  return through > 1e-9 ? Math.min(depth / through, 1) : 0;
}

// half the volute's width at a point of the scroll's side view, or null off it. A line from the eye
// out through the point finds its turn: the point stands on the turn whose edge the line next
// crosses on its way out, as wide as the path is there, so each turn stands out past the one round
// it as far as its widths say, stepping out at its edge. The eye stands out round as wide as the
// last turn, and so does what lies inside the last coil, where the line crosses no edge further out.
// Where the next edge out is the back below the poll the point is the pegbox's, all of it once the
// line has turned VOLUTE_BLEND past the poll, and `share` says how much is the volute's before that:
// with no blend the step between them would zigzag across the elements
function femVoluteHalfWidthAt(path: ScrollPathWidths, eye: Circle, at: Pt): { half: number; share: number } | null {
  let { pts, widths } = path;
  let last = pts.length - 1;
  let r = dist(at, eye);
  if (r <= eye.r) return { half: widths[last] / 2, share: 1 };
  let u = new Pt((at.x - eye.x) / r, (at.y - eye.y) / r);
  let nearest = Infinity, edge = -1, width = 0;
  for (let i = 0; i < last; i++) {
    let a = subVec(pts[i], eye), e = subVec(pts[i + 1], pts[i]);
    let det = u.x * e.y - u.y * e.x;
    if (Math.abs(det) < 1e-12) continue;
    let t = (a.x * e.y - a.y * e.x) / det;
    let v = (a.x * u.y - a.y * u.x) / det;
    // a point on an edge is that turn's, the outline's chords and the path's crossing a hair apart
    if (v < 0 || v > 1 || t < r - ON_VOLUTE_EDGE || t >= nearest) continue;
    nearest = t;
    edge = i;
    width = widths[i] + (widths[i + 1] - widths[i]) * v;
  }
  if (edge < 0) return r <= dist(pts[last], eye) ? { half: widths[last] / 2, share: 1 } : null;
  if (edge >= path.volute) return { half: width / 2, share: 1 };
  // the path runs clockwise round the eye, so below the poll is counterclockwise of it
  let past = normalizeRadians(angleFromCenter(eye, at) - angleFromCenter(eye, pts[path.volute]));
  return past < VOLUTE_BLEND ? { half: width / 2, share: 1 - past / VOLUTE_BLEND } : null;
}

// the neck's side view as its widths are read off it: `front` the neck's front from the root up to
// the head's front, `behind` its back from the head down the heel and on along the button's face,
// each open and with its lengths along it, the button's cap where the back has one, the scroll's
// width stations, and its path with the widths along it, in the scroll's frame
interface FemNeckSide {
  front: Pt[];
  frontLengths: number[];
  behind: Pt[];
  behindLengths: number[];
  cap: Circle | null;
  stations: ScrollStation[];
  path: ScrollPathWidths;
}

// where the wood stands across the neck at a half width: its two faces, the two faces of the
// middle layer, a pegbox wall in from them, and the points halfway
function calcNeckRow(half: number, wall: number): number[] {
  let inner = Math.max(half - wall, half / 3);
  return [-half, -(half + inner) / 2, -inner, 0, inner, (half + inner) / 2, half];
}

function solveFemNeck(p: ViolinFamilyParams, step: number): NeckFemSolve {
  let s: NeckFemSolve = { side: [], triangles: [], board: [], seat: [], foot: [], nodes: [], wedges: [], bricks: [], neckVolume: 0, boardVolume: 0, failures: [] };

  try { solveNeckMesh(p, step, s); } catch (e) { s.failures.push(readFailure(e, 'Mesh')); }
  return s;
}

// the side view is one outline: up the neck's front from its root, round the head, down the back
// and the heel's cove to the button and along the heel's foot. The root is the face the ribs were
// glued over, the neck block's outer face: the tenon let in past it is left to the block, which
// is meshed whole. It is meshed in triangles
// and each stood across the neck as three wedges. The fingerboard is a run of bricks on the neck's
// front edge, crowned across, and on past the root over the body
function solveNeckMesh(p: ViolinFamilyParams, step: number, s: NeckFemSolve): void {
  needStep(p, step);
  if (!p.neck || !p.scroll || !p.stringSetup) throw new DraftError(drawFirst('Mesh', 'neck, scroll and string setup'), 'neck');
  let setup = solveStringSetup(p)!;
  let n = setup.neck;
  let scroll = solveScroll(p);
  let boardEnd = setup.fingerboardEnd;
  if (!n.neckTop || !n.bottomFront || !n.heel || !n.tip || !scroll?.spiral || !scroll.B0 || !scroll.B6 || !scroll.F3 || !boardEnd || !isBoardCrowned(p, setup)) {
    throw new DraftError(drawFirst('Mesh', 'neck, scroll and fingerboard'), 'neck');
  }
  let ss = p.stringSetup;
  let angle = p.neck.angle * TURN.degree;
  let normal = vecAtAngle(angle);

  // the scroll's side path is its back, eye outward to the nape, then the four pieces of its
  // front. Of the back only what lies outside the front's end is the head's edge
  let pieces = flattenPath(defineSideScrollPath(p, scroll), SIDE_READ, true);
  let front = pieces.slice(-4).flat(), back = pieces.slice(0, -4).flat();
  let backCum = polylineCumulativeLengths(back);
  let meets = projectOntoPolyline(front[front.length - 1], back, backCum).s;
  let onNeck = calcScrollOnNeck(p, n);
  let headBack = polylineSlice(back, backCum, meets, backCum[backCum.length - 1]).slice(1).map(q => applyMatrix(onNeck, q));
  let headFront = front.map(q => applyMatrix(onNeck, q));
  let sweep = signedArcSweep(n.heel);
  let heel = Array.from({ length: HEEL_CHORDS + 1 }, (_, k) => pointOnCircle(n.heel!, n.heel!.start + sweep * k / HEEL_CHORDS));
  let rootY = p.body.height - p.body.overhang - p.body.rib;
  let rootShare = (rootY - n.bottomFront.y) / (n.neckTop.y - n.bottomFront.y);
  let root = new Pt(n.bottomFront.x + (n.neckTop.x - n.bottomFront.x) * rootShare, rootY);
  // a board that stops short of the root still gets a node to end on
  let boardFoot = boardEnd.y > root.y ? boardEnd : root;
  let up = vecAtAngle(angle + TURN.quarter);
  let sideFront = [root, n.neckTop, ...headFront];
  let sideBehind = [...headBack, ...heel, n.tip, new Pt(0, rootY - p.body.height)];
  let path = calcScrollPathWidths(p, scroll, SIDE_READ);
  let side: FemNeckSide = {
    front: sideFront,
    frontLengths: polylineCumulativeLengths(sideFront),
    behind: sideBehind,
    behindLengths: polylineCumulativeLengths(sideBehind),
    cap: solvedPlateContour(p)?.button?.cap ?? null,
    stations: calcScrollWidthStations(p, scroll),
    path,
  };

  // the rows follow the back where its section is the half round: from the head's back below the
  // duck tail's round, or from its last corner, down round the nape, the neck's back and the heel's
  // cove to the foot. That stretch is stepped off and kept node for node, and each row has a node
  // on every step's line in from the back, where femNeckDepthShareAt() reads the row's share: rows
  // stepped alike lie in a strip of near rectangles, which the triangulation keeps however close
  // they lie. A line in from a cove fans out, so no two cross
  let duckTail = side.stations.find(st => st.key === 'duckTail')!;
  let roundTo = duckTail.at.y - duckTail.width / 2;
  let from = headBack.length - 1;
  while (from > 0) {
    let [a, b, c] = [headBack[from - 1], headBack[from], headBack[from + 1] ?? heel[0]];
    let u = subVec(b, a), v = subVec(c, b);
    if (dot(subVec(a, n.neckTop), up) >= roundTo - 1e-6 || Math.abs(Math.atan2(u.x * v.y - u.y * v.x, dot(u, v))) > BACK_CORNER_TURN) break;
    from--;
  }
  let span = [...headBack.slice(from), ...heel].filter((q, k, all) => !k || dist(q, all[k - 1]) > 1e-9);
  let spanLengths = polylineCumulativeLengths(span);
  let spanLength = spanLengths.at(-1)!;
  // stepped off by length and turn together, so a cove has nodes enough to read round
  let cost = [0];
  for (let i = 1; i < span.length; i++) {
    let u = subVec(span[i], span[i - 1]), v = i + 1 < span.length ? subVec(span[i + 1], span[i]) : u;
    cost.push(cost[i - 1] + (spanLengths[i] - spanLengths[i - 1]) / step + Math.abs(Math.atan2(u.x * v.y - u.y * v.x, dot(u, v))) / NECK_ROW_TURN);
  }
  let count = Math.max(1, Math.round(cost[span.length - 1]));
  let ats = Array.from({ length: count + 1 }, (_, k) => {
    let c = cost[span.length - 1] * k / count;
    let i = Math.max(1, cost.findIndex(x => x >= c - 1e-12));
    return spanLengths[i - 1] + (c - cost[i - 1]) / (cost[i] - cost[i - 1]) * (spanLengths[i] - spanLengths[i - 1]);
  });
  let backNodes = ats.map(at => pointAtPolylineLength(span, spanLengths, at));
  let outline = [n.neckTop, ...headFront, ...headBack.slice(0, from), ...backNodes, n.tip, new Pt(0, rootY), root, boardFoot]
    .filter((q, k, all) => dist(q, all[(k + all.length - 1) % all.length]) > 1e-6);
  let keep = [n.neckTop, root, boardFoot, ...backNodes];

  // the pegbox's hollow: down from the nut's top, along the floor and out to the throat, each end
  // on the front, which is its mouth between the cheeks. Its walls and floor are a line, so the
  // middle layer stops on element edges; each stretch is stepped off on its own, so the floor's
  // corners stay nodes. Where an end misses the front, the hollow closes straight across instead
  let cavity = calcPegboxCavity(p, scroll)?.map(q => applyMatrix(onNeck, q)) ?? null;
  let [nutAt, throatAt] = cavity ? [cavity[0], cavity.at(-1)!].map(c => headFront.findIndex(q => dist(q, c) < 1e-6)) : [-1, -1];
  let mouthed = !!cavity && nutAt >= 0 && throatAt > nutAt;
  let hollow = mouthed ? [headFront[nutAt], ...cavity!.slice(1, -1), headFront[throatAt]] : cavity;
  let hollowLine = !mouthed ? [] : [hollow!.slice(0, 2), hollow!.slice(1, -1), hollow!.slice(-2)].flatMap((stretch, k) => {
    let lengths = polylineCumulativeLengths(stretch);
    let count = Math.max(1, Math.round(lengths.at(-1)! / step));
    return Array.from({ length: count + 1 }, (_, i) => pointAtPolylineLength(stretch, lengths, lengths.at(-1)! * i / count)).slice(k ? 1 : 0);
  });
  if (mouthed) {
    keep.push(headFront[nutAt], headFront[throatAt]);
    hollow = [...hollow!, ...headFront.slice(nutAt + 1, throatAt).reverse()];
  }
  let rest = [backNodes[count], n.tip, new Pt(0, rootY), root, boardFoot, n.neckTop, ...headFront, ...headBack.slice(0, from + 1)];
  let inward = Math.sign(signedPolygonArea(outline));
  let guides: Pt[][] = [], runs: Pt[][] = NECK_ROWS.map(() => []);
  backNodes.forEach((b, k) => {
    let at = ats[k];
    let tangent = unitVec(subVec(
      pointAtPolylineLength(span, spanLengths, Math.min(at + step / 2, spanLength)),
      pointAtPolylineLength(span, spanLengths, Math.max(at - step / 2, 0)),
    ));
    let into = scaleVec(perp(tangent), inward);
    // in from the back by quarter steps until past the shallowest share or out of the wood, then
    // onto each share passed by false position: over a quarter step the share runs near straight
    let found: (Pt | null)[] = NECK_ROWS.map(() => null);
    for (let s = step / 4, last = 0, lastShare = 1; ; last = s, s += step / 4) {
      let q = stepAlong(b, into, s);
      if (!pointInPolygon(q, outline)) break;
      let share = femNeckDepthShareAt(side, q);
      NECK_ROWS.forEach((row, j) => {
        if (found[j] || share > row) return;
        let [lo, hi, loShare, hiShare] = [last, s, lastShare, share];
        let at = hi;
        for (let i = 0; i < 4 && loShare - hiShare > 1e-12; i++) {
          at = lo + (hi - lo) * (loShare - row) / (loShare - hiShare);
          let atShare = femNeckDepthShareAt(side, stepAlong(b, into, at));
          if (atShare > row) [lo, loShare] = [at, atShare];
          else [hi, hiShare] = [at, atShare];
        }
        found[j] = stepAlong(b, into, at);
      });
      if (share <= NECK_ROWS[0]) break;
      lastShare = share;
    }
    found.forEach((q, j) => {
      let spread = q && runs[j].length ? dist(q, runs[j].at(-1)!) : 0;
      let clear = q && Math.min(distPointToPolyline(q, rest), hollowLine.length ? distPointToPolyline(q, hollowLine) : Infinity) >= NECK_ROW_CLEARANCE * step;
      if (clear && spread <= NECK_ROW_SPREAD * step) runs[j].push(q!);
      else {
        if (runs[j].length > 1) guides.push(runs[j]);
        runs[j] = [];
      }
    });
  });
  guides.push(...runs.filter(run => run.length > 1));

  // the volute's edges inside the outline are lines too, the path in from where the front meets
  // it, each with a wall just outside it where the turn round it stands narrower: with no node
  // between them the step would spread over the whole turn. They stop where the coils close in
  // tighter than the step, and start clear of the outline. A wall is stepped off node for node
  // with its edge, or the two would drift apart round the turns, and by its own length: running
  // round outside the edge it is the longer, and a chord longer than the step can be lost
  let pathLengths = polylineCumulativeLengths(path.pts);
  let inFrom = projectOntoPolyline(front[front.length - 1], path.pts, pathLengths).s;
  let eye = scroll.eye!;
  let edgeLine: Pt[] = [], wallLine: Pt[] = [];
  for (let i = 1; i < path.pts.length - 1; i++) {
    let q = path.pts[i];
    if (pathLengths[i] < inFrom) continue;
    if (dist(q, eye) < step) break;
    let out = unitVec(perp(subVec(path.pts[i + 1], path.pts[i - 1])));
    if (dot(out, subVec(q, eye)) < 0) out = scaleVec(out, -1);
    let edge = applyMatrix(onNeck, q), wall = applyMatrix(onNeck, stepAlong(q, out, VOLUTE_WALL_SHARE * step));
    if (!edgeLine.length && (distPointToPolyline(edge, outline) < step || distPointToPolyline(wall, outline) < step || !pointInPolygon(wall, outline))) continue;
    edgeLine.push(edge);
    wallLine.push(wall);
  }
  let volute: Pt[][] = [];
  let wallLengths = polylineCumulativeLengths(wallLine);
  let wallLength = wallLengths.at(-1) ?? 0;
  if (wallLength > step) {
    let count = Math.round(wallLength / step);
    let edges: Pt[] = [], walls: Pt[] = [];
    for (let k = 0, j = 0; k <= count; k++) {
      let at = wallLength * k / count;
      while (j < wallLine.length - 2 && wallLengths[j + 1] < at) j++;
      let t = Math.min((at - wallLengths[j]) / (wallLengths[j + 1] - wallLengths[j]), 1);
      edges.push(lerpVec(edgeLine[j], edgeLine[j + 1], t));
      walls.push(lerpVec(wallLine[j], wallLine[j + 1], t));
    }
    volute = [edges, walls];
  }
  // where the triangulation drops a line all the same, the neck is meshed without the rows, then
  // without the volute's lines, then without either, and last of all without the hollow's
  let mesh!: TriangleMesh;
  let cuts = hollowLine.length ? [[hollowLine], []] : [[]];
  let tries = cuts.flatMap(cut => [[guides, volute], [[], volute], [guides, []], [[], []]].map(([rows, edges]) => [...rows, ...edges, ...cut]));
  for (let lines of tries) {
    mesh = buildTriangleMesh(outline, [], [], step, step, keep, lines);
    if (!mesh.lost.length) break;
  }
  let ring = mesh.loopNodes[0];
  if (mesh.lost.length || !ring.length) throw new DraftError(tooLarge('Mesh', 'element size'), 'mesh.step', [], mesh.lost);
  // a midside node between two of the back's nodes goes onto the back: halfway along a chord of a
  // cove it stands a hair off the wood, where the round's steep side reads it far wider than the back
  ring.forEach((mid, i) => {
    if (i % 2 === 0) return;
    let [a, b] = [ring[i - 1], ring[(i + 1) % ring.length]].map(c => backNodes.findIndex(q => dist(q, mesh.nodes[c]) < 1e-9));
    if (a >= 0 && b >= 0 && Math.abs(a - b) === 1) mesh.nodes[mid] = pointAtPolylineLength(span, spanLengths, (ats[a] + ats[b]) / 2);
  });
  s.side = mesh.nodes;

  // every side node as a row across the neck: a corner at each half layer, a midside node at the
  // layers' faces alone
  let wall = p.scroll.wall;
  let rows = mesh.nodes.map((q, i) => {
    let across = calcNeckRow(femNeckHalfWidthAt(p, n, scroll, side, q), wall);
    let row: number[] = [];
    for (let k = 0; k < across.length; k += i < mesh.corners ? 1 : 2) {
      row[k] = s.nodes.length;
      s.nodes.push(new Pt3D(across[k], q.y, q.x));
    }
    return row;
  });

  for (let tri of mesh.triangles) {
    let corners = tri.slice(0, 3), mids = tri.slice(3);
    let [a, b, c] = corners.map(i => mesh.nodes[i]);
    let area = ((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
    let inside = !!hollow && pointInPolygon(new Pt((a.x + b.x + c.x) / 3, (a.y + b.y + c.y) / 3), hollow);
    s.triangles.push(corners);
    for (let layer = 0; layer < 3; layer++) {
      if (inside && layer === 1) continue;
      let near = 2 * layer + 2, half = near - 1, far = near - 2;
      // seen from +x a side triangle runs clockwise, so a wedge stands from its +x face to its -x
      s.wedges.push([
        ...corners.map(i => rows[i][near]), ...corners.map(i => rows[i][far]),
        ...mids.map(i => rows[i][near]), ...mids.map(i => rows[i][far]),
        ...corners.map(i => rows[i][half]),
      ]);
      s.neckVolume += area * corners.reduce((sum, i) => sum + s.nodes[rows[i][near]].x - s.nodes[rows[i][far]].x, 0) / 3;
    }
  }

  // the board's stations up the fingerboard plane, corner and midside alternating: its own over
  // the body, then the neck's front edge from the root to the nut
  let stations: { at: Pt; row: number[] | null }[] = [];
  if (boardEnd.y < root.y) {
    let count = Math.max(1, Math.round(dist(boardEnd, root) / step));
    for (let k = 0; k < 2 * count; k++) {
      let t = k / (2 * count);
      stations.push({ at: new Pt(boardEnd.x + (root.x - boardEnd.x) * t, boardEnd.y + (root.y - boardEnd.y) * t), row: null });
    }
  }
  let foot = ring.findIndex(i => dist(mesh.nodes[i], boardFoot) < 1e-6), nut = ring.findIndex(i => dist(mesh.nodes[i], n.neckTop!) < 1e-6);
  for (let k = foot; ; k = (k + 1) % ring.length) {
    stations.push({ at: mesh.nodes[ring[k]], row: rows[ring[k]] });
    if (k === nut) break;
  }
  let under: number[][] = [], over: number[][] = [], between: number[][] = [], tops: number[][] = [];
  stations.forEach((station, k) => {
    let half = neckHalfWidthAt(p, n, station.at.y);
    let across = calcNeckRow(half, wall);
    let r = fingerboardRadiusAt(p, setup, station.at.y);
    under.push([]); over.push([]); between.push([]); tops.push([]);
    for (let level = 0; level < across.length; level += k % 2 ? 2 : 1) {
      let top = ss.fingerboardThickness + Math.sqrt(r * r - across[level] ** 2) - Math.sqrt(r * r - half * half);
      tops[k][level] = top;
      if (station.row) under[k][level] = station.row[level];
      else { under[k][level] = s.nodes.length; s.nodes.push(new Pt3D(across[level], station.at.y, station.at.x)); }
      over[k][level] = s.nodes.length;
      s.nodes.push(new Pt3D(across[level], station.at.y + normal.y * top, station.at.x + normal.x * top));
      if (k % 2 || level % 2) continue;
      between[k][level] = s.nodes.length;
      s.nodes.push(new Pt3D(across[level], station.at.y + normal.y * top / 2, station.at.x + normal.x * top / 2));
    }
  });
  for (let k = 0; k + 2 < stations.length; k += 2) {
    let mid = k + 1, next = k + 2;
    for (let layer = 0; layer < 3; layer++) {
      let far = 2 * layer, half = far + 1, near = far + 2;
      s.bricks.push([
        under[k][far], under[k][near], under[next][near], under[next][far],
        over[k][far], over[k][near], over[next][near], over[next][far],
        under[k][half], under[mid][near], under[next][half], under[mid][far],
        over[k][half], over[mid][near], over[next][half], over[mid][far],
        between[k][far], between[k][near], between[next][near], between[next][far],
      ]);
      let width = (s.nodes[under[k][near]].x - s.nodes[under[k][far]].x + s.nodes[under[next][near]].x - s.nodes[under[next][far]].x) / 2;
      // the crown stands proud of a straight line between the corners, so its middle is read too
      let thickness = [k, next].reduce((sum, end) => sum + tops[end][far] + 4 * tops[end][half] + tops[end][near], 0) / 12;
      s.boardVolume += dist(stations[k].at, stations[next].at) * width * thickness;
    }
  }
  let crown = stations.filter((_, k) => k % 2 === 0).map((station, k) => new Pt(station.at.x + normal.x * tops[2 * k][3], station.at.y + normal.y * tops[2 * k][3]));
  s.board = [...stations.map(station => station.at), ...crown.reverse()];

  // a side node over the hollow has no wood at its middle: the nodes on no element are dropped
  let used = new Map<number, number>();
  let kept: Pt3D[] = [];
  for (let element of [...s.wedges, ...s.bricks]) {
    for (let i of element) {
      if (!used.has(i)) { used.set(i, kept.length); kept.push(s.nodes[i]); }
    }
  }
  s.nodes = kept;
  s.wedges = s.wedges.map(element => element.map(i => used.get(i)!));
  s.bricks = s.bricks.map(element => element.map(i => used.get(i)!));
  let glued = [...new Set(s.wedges.flat())];
  s.seat = glued.filter(i => Math.abs(s.nodes[i].y - rootY) < 1e-9);
  s.foot = glued.filter(i => Math.abs(s.nodes[i].z) < 1e-9 && s.nodes[i].y > rootY + 1e-9 && s.nodes[i].y < n.tip!.y + 1e-9);
}

// the deck for the neck alone, free. Neck and board are on the quarter, the grain up the neck
// along the fingerboard and the rings across it
export function buildNeckDeck(p: ViolinFamilyParams, s: NeckFemSolve, modes: number, name: string): string {
  let angle = p.neck!.angle * TURN.degree;
  let materials = [calcWoodMaterial('NECK_WOOD', calcWood(p, 'neck'), 'R'), calcWoodMaterial('BOARD_WOOD', calcWood(p, 'fingerboard'), 'R')];
  let orientations: FemOrientation[] = [{ name: 'NECK_GRAIN', x: { x: 0, y: Math.cos(angle), z: -Math.sin(angle) }, xy: { x: 1, y: 0, z: 0 } }];
  let solids: FemSolidSet[] = [
    { name: 'NECK', type: 'C3D15', elements: s.wedges, material: 'NECK_WOOD', orientation: 'NECK_GRAIN' },
    { name: 'FINGERBOARD', type: 'C3D20', elements: s.bricks, material: 'BOARD_WOOD', orientation: 'NECK_GRAIN' },
  ];
  return buildCalculixDeck({ heading: [`${name}, neck and fingerboard, free`], nodes: s.nodes, thickness: [], sets: [], solids, ties: [], materials, orientations, modes: modes + RIGID_MODES });
}

export function isFemInstrumentBuilt(p: ViolinFamilyParams, step: number, bar: boolean, post: boolean): boolean {
  updateSolved(p);
  return p.solved!.femInstrument.solve?.options === JSON.stringify([step, bar, post]);
}

// the instrument as held on the params, every part's wood checked against it; built first if an edit
// has cleared it or it was built with other options, which takes longer than any part alone
export function solvedFemInstrument(p: ViolinFamilyParams, step: number, bar: boolean, post: boolean): InstrumentFemSolve | null {
  if (!p.graduation) return null;
  updateSolved(p);
  let held = p.solved!.femInstrument;
  let built = JSON.stringify([step, bar, post]);
  if (held.solve?.options !== built) held.solve = { options: built, mesh: solveFemInstrument(p, step, bar, post) };
  let s: InstrumentFemSolve = { ...held.solve.mesh, failures: [...held.solve.mesh.failures] };
  try { needWoods(p, ['top', 'back', 'bassBar', 'ribs', 'linings', 'blocks', 'neck', 'fingerboard', 'soundPost']); } catch (e) { s.failures.push(readFailure(e, 'Wood')); }
  return s;
}

// the garland and the neck are meshed as they are alone, and each plate over again to stand on
// the garland. The garland's nodes are numbered first and keep their numbers; a plate's node that
// has a seat takes the garland's node at that column's end and moves it to where the plate has it,
// so the column runs on half an edge thickness into the plate. The neck's nodes come after, and
// last the sound post's between the two plates' seats for it
function solveFemInstrument(p: ViolinFamilyParams, step: number, bar: boolean, post: boolean): InstrumentFemSolve {
  let s: InstrumentFemSolve = {
    nodes: [], thickness: [], plateNormals: [], ribNormals: [], top: [], back: [], web: [], runs: [], blocks: [], neck: [], board: [], post: [], heel: [], mortise: [], foot: [], button: [],
    shares: { ribs: 1, linings: 1, blocks: 1, bassBar: 1, soundPost: 1 },
    volumes: { top: 0, back: 0, bassBar: 0, ribs: 0, linings: 0, blocks: 0, neck: 0, fingerboard: 0, soundPost: 0 },
    failures: [],
  };
  let stands = post && p.neck && p.stringSetup ? solveStringSetup(p)?.soundPost ?? null : null;
  if (post && !stands) s.failures.push(readFailure(new DraftError(leftOutOfMesh('Sound post', 'sound post'), 'stringSetup'), 'Sound post'));
  let garland = solvedFemGarland(p, step)!;
  let neck = solvedFemNeck(p, step)!;
  // a part that can't be meshed is said so before the slow ones are tried
  let meshed = ![garland, neck].some(part => part.failures.some(f => f.unsolved.includes('Mesh')));
  let back = meshed ? solveFemMesh(p, { plate: 'back', step, bar }, garland, stands) : null;
  let top = back && !back.failures.length ? solveFemMesh(p, { plate: 'top', step, bar }, garland, stands) : null;
  s.failures.push(...[garland, neck, top, back].flatMap(part => part?.failures ?? []).filter(f => !f.unsolved.includes('Wood')));
  let taper = p.arching ? solveRibTaper(p) : null;
  if (!top || !back || !taper || s.failures.some(f => f.unsolved.includes('Mesh'))) return s;

  let topEdge = p.arching!.top.thickness, backEdge = p.arching!.back.thickness;
  let placement = calcTopPlatePlacement(p, taper);
  let tilt = placement.angleDeg * TURN.degree;
  let none: Vec3 = { x: 0, y: 0, z: 0 };
  s.nodes = [...garland.nodes];
  s.ribNormals = [...garland.normals];

  // the top is carved against its own gluing plane and set on the taper by the side view's rotation
  let topNodes = top.nodes.map((q, n) => {
    let side = placeOnTopPlate(placement, new Pt(taper.zLower + q.z + topEdge, q.y));
    let seat = top.seat[n] ?? -1;
    let node = seat < 0 ? s.nodes.length : garland.tops[seat];
    let normal = top.normals[n];
    s.nodes[node] = new Pt3D(q.x, side.y, side.x);
    s.thickness[node] = top.thickness[n];
    s.plateNormals[node] = { x: normal.x, y: normal.z * Math.sin(tilt) + normal.y * Math.cos(tilt), z: normal.z * Math.cos(tilt) - normal.y * Math.sin(tilt) };
    return node;
  });
  // the back is turned over about the body's long axis, its gluing plane the garland's foot
  let backNodes = back.nodes.map((q, n) => {
    let seat = back.seat[n] ?? -1;
    let node = seat < 0 ? s.nodes.length : garland.feet[seat];
    let normal = back.normals[n];
    s.nodes[node] = new Pt3D(-q.x, q.y, -(q.z + backEdge));
    s.thickness[node] = back.thickness[n];
    s.plateNormals[node] = { x: -normal.x, y: normal.y, z: -normal.z };
    return node;
  });
  let neckFrom = s.nodes.length;
  s.nodes.push(...neck.nodes);

  // the post: a column from each of the back's nodes under it to the top's over it, a corner's
  // with a node at every half layer and a midside node's at the layers' faces alone
  if (stands && top.post.length && back.post.length) {
    let high = top.post.map(n => topNodes[n]), low = back.post.map(n => backNodes[n]);
    let from = s.nodes[low[0]], to = s.nodes[high[0]];
    let length = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
    let layers = Math.max(2, Math.round(length / step));
    let columns = high.map((end, j) => {
      let foot = s.nodes[low[j]], head = s.nodes[end];
      let column = [low[j]];
      for (let half = j < 7 ? 1 : 2; half < 2 * layers; half += j < 7 ? 1 : 2) {
        let t = half / (2 * layers);
        column[half] = s.nodes.length;
        s.nodes.push(new Pt3D(foot.x + (head.x - foot.x) * t, foot.y + (head.y - foot.y) * t, foot.z + (head.z - foot.z) * t));
      }
      column[2 * layers] = end;
      return column;
    });
    for (let layer = 0; layer < layers; layer++) {
      let under = 2 * layer, half = under + 1, over = under + 2;
      for (let k = 0; k < 6; k++) {
        // the centre's column, two of the six round it, then the spoke, the edge round and the next spoke
        let corners = [columns[0], columns[1 + k], columns[1 + (k + 1) % 6]];
        let mids = [columns[7 + k], columns[13 + k], columns[7 + (k + 1) % 6]];
        s.post.push([...corners.map(c => c[under]), ...corners.map(c => c[over]), ...mids.map(c => c[under]), ...mids.map(c => c[over]), ...corners.map(c => c[half])]);
      }
    }
    let fitted = length - (s.thickness[low[0]] + s.thickness[high[0]]) / 2;
    s.shares.soundPost = fitted / length;
    s.volumes.soundPost = Math.PI * stands.r ** 2 * fitted;
  }
  for (let n = 0; n < s.nodes.length; n++) {
    s.thickness[n] ??= 0;
    s.plateNormals[n] ??= none;
    s.ribNormals[n] ??= none;
  }

  s.top = top.triangles.map(tri => tri.map(n => topNodes[n]));
  s.web = top.web.map(quad => quad.map(n => topNodes[n]));
  s.back = back.triangles.map(tri => tri.map(n => backNodes[n]));
  s.runs = garland.runs;
  s.blocks = garland.wedges;
  s.neck = neck.wedges.map(wedge => wedge.map(n => n + neckFrom));
  s.board = neck.bricks.map(brick => brick.map(n => n + neckFrom));

  // the neck block's outer face: the wedges of the block at the neck end that a rib stands on
  let count = garland.plan.length;
  let ribbed = new Set<number>();
  for (let k = 0; k < garland.ribLine.length; k += 2) {
    let a = garland.ribLine[k], b = garland.ribLine[(k + 2) % garland.ribLine.length];
    ribbed.add(Math.min(a, b) * count + Math.max(a, b));
  }
  let rows = garland.wedges.length / garland.triangles.length;
  garland.triangles.forEach((tri, t) => {
    if ((garland.plan[tri[0]].y + garland.plan[tri[1]].y + garland.plan[tri[2]].y) / 3 < 0.9 * p.body.height) return;
    for (let k = 0; k < 3; k++) {
      let a = tri[k], b = tri[(k + 1) % 3];
      if (!ribbed.has(Math.min(a, b) * count + Math.max(a, b))) continue;
      // a wedge's side faces are its third to fifth, in the order of its triangle's edges
      for (let row = 0; row < rows; row++) s.mortise.push({ element: t * rows + row, face: 3 + k });
    }
  });
  // the block stops at the top, and the overstand above it is glued to nothing
  let blockTop = Math.max(...s.mortise.flatMap(({ element }) => s.blocks[element].slice(3, 6).map(n => s.nodes[n].z)));
  s.heel = neck.seat.map(n => n + neckFrom).filter(n => s.nodes[n].z <= blockTop);

  // the heel's foot lies flat on the inside of the back's button. The back's edge is meshed in
  // chords, so a node on the rim of the foot can stand a hair outside it, where a tie finds no face
  // under it: it is drawn in onto the edge
  let button = new Set<number>();
  for (let n of neck.foot.map(n => n + neckFrom)) {
    let q = s.nodes[n];
    let near = { dist: Infinity, point: q as Pt, element: -1 };
    s.back.forEach((tri, element) => {
      let [a, b, c] = tri.map(i => s.nodes[i]);
      let found = pointInPolygon(q, [a, b, c]) ? [{ dist: 0, point: q }] : [[a, b], [b, c], [c, a]].map(([u, v]) => closestPointOnSegment(q, u, v));
      for (let f of found) if (f.dist < near.dist) near = { ...f, element };
    });
    if (near.dist > p.body.height * HEEL_GAP_SHARE) continue;
    s.nodes[n] = new Pt3D(near.point.x, near.point.y, q.z);
    s.foot.push(n);
    button.add(near.element);
  }
  s.button = [...button];

  let height = (taper.zLower + taper.zUpper) / 2;
  let longer = topEdge / 2 + backEdge / 2;
  s.shares = {
    ...s.shares,
    ribs: height / (height + longer),
    blocks: height / (height + longer),
    linings: 2 * p.graduation!.liningHeight / (2 * p.graduation!.liningHeight + longer),
    bassBar: top.webVolume ? top.barVolume / top.webVolume : 1,
  };
  s.volumes = {
    ...s.volumes,
    top: top.plateVolume, back: back.plateVolume, bassBar: top.barVolume,
    ribs: garland.ribVolume, linings: garland.liningVolume, blocks: garland.blockVolume,
    neck: neck.neckVolume, fingerboard: neck.boardVolume,
  };
  return s;
}

// the deck for the whole instrument, free: every part's elements under the materials and grain its own
// deck gives it, the garland's woods lightened by their shares, and the heel tied to the neck block
// and its foot to the button
export function buildInstrumentDeck(p: ViolinFamilyParams, s: InstrumentFemSolve, modes: number, name: string): string {
  let neckAngle = p.neck!.angle * TURN.degree;
  let materials = [
    calcWoodMaterial('TOP_WOOD', calcWood(p, 'top'), 'R'),
    calcWoodMaterial('BACK_WOOD', calcWood(p, 'back'), 'R'),
    calcWoodMaterial('RIB_WOOD', calcWood(p, 'ribs'), 'R', s.shares.ribs),
    calcWoodMaterial('LINING_WOOD', calcWood(p, 'linings'), 'R', s.shares.linings),
    calcWoodMaterial('BLOCK_WOOD', calcWood(p, 'blocks'), 'R', s.shares.blocks),
    calcWoodMaterial('NECK_WOOD', calcWood(p, 'neck'), 'R'),
    calcWoodMaterial('BOARD_WOOD', calcWood(p, 'fingerboard'), 'R'),
  ];
  let orientations: FemOrientation[] = [
    { name: 'PLATE_GRAIN', x: { x: 0, y: 1, z: 0 }, xy: { x: -1, y: 0, z: 0 } },
    { name: 'BLOCK_GRAIN', x: { x: 0, y: 0, z: 1 }, xy: { x: 0, y: 1, z: 0 } },
    { name: 'NECK_GRAIN', x: { x: 0, y: Math.cos(neckAngle), z: -Math.sin(neckAngle) }, xy: { x: 1, y: 0, z: 0 } },
  ];
  let sets: FemShellSet[] = [
    { name: 'TOP', type: 'S6', elements: s.top, material: 'TOP_WOOD', orientation: 'PLATE_GRAIN', thickness: null, normals: s.plateNormals },
    { name: 'BACK', type: 'S6', elements: s.back, material: 'BACK_WOOD', orientation: 'PLATE_GRAIN', thickness: null, normals: s.plateNormals },
  ];
  if (s.web.length) {
    materials.push(calcWoodMaterial('BAR_WOOD', calcWood(p, 'bassBar'), 'T', s.shares.bassBar));
    orientations.push({ name: 'BAR_GRAIN', x: { ...vecAtAngle(p.bassBar!.angle * TURN.degree), z: 0 }, xy: { x: 0, y: 0, z: 1 } });
    sets.push({ name: 'BASS_BAR', type: 'S8R', elements: s.web, material: 'BAR_WOOD', orientation: 'BAR_GRAIN', thickness: p.bassBar!.width, normals: null });
  }
  let solids: FemSolidSet[] = [
    { name: 'BLOCKS', type: 'C3D15', elements: s.blocks, material: 'BLOCK_WOOD', orientation: 'BLOCK_GRAIN' },
    { name: 'NECK', type: 'C3D15', elements: s.neck, material: 'NECK_WOOD', orientation: 'NECK_GRAIN' },
    { name: 'FINGERBOARD', type: 'C3D20', elements: s.board, material: 'BOARD_WOOD', orientation: 'NECK_GRAIN' },
  ];
  if (s.post.length) {
    // its grain stands upright as a block's does
    materials.push(calcWoodMaterial('POST_WOOD', calcWood(p, 'soundPost'), 'R', s.shares.soundPost));
    solids.push({ name: 'SOUND_POST', type: 'C3D15', elements: s.post, material: 'POST_WOOD', orientation: 'BLOCK_GRAIN' });
  }
  for (let run of s.runs) {
    let grain = `GRAIN_${run.angle}`;
    orientations.push({ name: grain, x: { ...vecAtAngle(run.angle * TURN.degree), z: 0 }, xy: { x: 0, y: 0, z: 1 } });
    sets.push({ name: `RIBS_${run.angle}`, type: 'S8R', elements: run.ribs, material: 'RIB_WOOD', orientation: grain, thickness: p.body.rib, normals: s.ribNormals });
    if (run.linings.length) solids.push({ name: `LININGS_${run.angle}`, type: 'C3D20', elements: run.linings, material: 'LINING_WOOD', orientation: grain });
  }
  let tolerance = p.body.height * HEEL_GAP_SHARE;
  let ties = [{ name: 'NECK_JOINT', tolerance, nodes: s.heel, faces: s.mortise.map(face => ({ set: 'BLOCKS', ...face })) }];
  // the back's normals look out of the body, so its first face is the inside
  if (s.foot.length) ties.push({ name: 'BUTTON_JOINT', tolerance, nodes: s.foot, faces: s.button.map(element => ({ set: 'BACK', element, face: 1 })) });
  return buildCalculixDeck({ heading: [`${name}, the instrument glued up, free`], nodes: s.nodes, thickness: s.thickness, sets, solids, ties, materials, orientations, modes: modes + RIGID_MODES });
}

// a mesh's element size for the body: a violin's plate meshes well at 6 mm
export function calcSeedStep(p: ViolinFamilyParams): number {
  return Math.round(2 * p.body.height * SEED_STEP_SHARE) / 2;
}

// the parts' volumes as held on the params, read first if an edit has cleared them, which takes
// about half a second. No wood edit clears them
export function solvedWoodVolumes(p: ViolinFamilyParams): WoodVolumes {
  updateSolved(p);
  let held = p.solved!.woodVolumes;
  held.solve ??= solveWoodVolumes(p);
  return held.solve;
}

// the garland and the neck are read off their meshes at the seed's element size, coarse enough to
// be quick and fine enough to be right; the plates, the bar and the post have no mesh to read
function solveWoodVolumes(p: ViolinFamilyParams): WoodVolumes {
  let step = calcSeedStep(p);
  let garland = p.graduation ? solveFemGarland(p, step) : null;
  let g = garland && !garland.failures.length ? garland : null;
  let neck = p.neck && p.scroll && p.stringSetup ? solveFemNeck(p, step) : null;
  let n = neck && !neck.failures.length ? neck : null;
  return {
    top: calcPlateVolume(p, 'top'),
    bassBar: calcBassBarVolume(p),
    back: calcPlateVolume(p, 'back'),
    ribs: g?.ribVolume ?? null,
    linings: g?.liningVolume ?? null,
    blocks: g?.blockVolume ?? null,
    neck: n?.neckVolume ?? null,
    fingerboard: n?.boardVolume ?? null,
    soundPost: calcSoundPostVolume(p),
  };
}

// the plate's mean thickness, stretched by the slope it is read square to, over a lattice laid on
// the plan, times the plan's own area less the f-holes'. A lattice row reads the surface once; the
// slope up the body is read off the rows either side
function calcPlateVolume(p: ViolinFamilyParams, plate: Plate): number | null {
  let surface = solvedCrossArching(p)?.[plate];
  let field = p.graduation ? solvedThicknessField(p, plate) : null;
  if (!surface || !field) return null;
  let holes = plate === 'top' ? solvedGraduation(p)?.holes ?? [] : [];
  let outline = surface.outline;
  // the shoelace sum is twice the area
  let area = (Math.abs(signedPolygonArea(outline)) - holes.reduce((sum, hole) => sum + Math.abs(signedPolygonArea(hole)), 0)) / 2;
  let lattice = p.body.height * VOLUME_STEP_SHARE;
  let ys = outline.map(q => q.y), xs = outline.map(q => Math.abs(q.x));
  let low = Math.min(...ys), high = Math.max(...ys), wide = Math.max(...xs);
  let columns: number[] = [];
  for (let x = lattice / 2; x < wide; x += lattice) columns.push(-x, x);
  let rows: { y: number; row: SurfaceRow; z: (number | null)[] }[] = [];
  for (let y = low + lattice / 2; y < high; y += lattice) {
    let row = rowAt(surface, y);
    rows.push({ y, row, z: columns.map(x => pointInPolygon(new Pt(x, y), outline) && !holes.some(hole => pointInPolygon(new Pt(x, y), hole)) ? surfaceZAt(surface, x, y, row) : null) });
  }
  let sum = 0, count = 0;
  rows.forEach(({ y, row, z }, i) => {
    z.forEach((zc, j) => {
      if (zc === null) return;
      let x = columns[j];
      let plus = surfaceZAt(surface, x + NORMAL_STEP, y, row), minus = surfaceZAt(surface, x - NORMAL_STEP, y, row);
      let dx = plus !== null && minus !== null ? (plus - minus) / (2 * NORMAL_STEP) : 0;
      let up = rows[i + 1]?.z[j] ?? null, down = rows[i - 1]?.z[j] ?? null;
      let dy = up !== null && down !== null ? (up - down) / (2 * lattice) : up !== null ? (up - zc) / lattice : down !== null ? (zc - down) / lattice : 0;
      sum += field.at(x, y) * Math.sqrt(1 + dx * dx + dy * dy);
      count++;
    });
  });
  return count ? area * sum / count : null;
}

// the bar's width times its depth under the top's inside, read along its centreline. The bar is
// solved at the step its panel draws at, so the faces it holds are the panel's; its underside is
// the spline through its knots, as the bar's solve has it
function calcBassBarVolume(p: ViolinFamilyParams): number | null {
  let bb = p.bassBar;
  let surface = solvedCrossArching(p)?.top;
  let field = p.graduation ? solvedThicknessField(p, 'top') : null;
  if (!bb || !surface || !field) return null;
  let b = solveBassBar(p);
  if (!b || b.failures.length || b.knots.length < 2) return null;
  let bottomZAt = makeMonotoneSpline(b.knots.map(k => k.bottom.y), b.knots.map(k => k.bottom.x));
  let along = vecAtAngle(bb.angle * TURN.degree);
  let middle = new Pt(bb.xOffset, p.body.height / 2);
  let contact = calcBassBarContact(surface, field, stepAlong(middle, along, -bb.length / 2), stepAlong(middle, along, bb.length / 2), p.body.height * BAR_VOLUME_STEP_SHARE);
  let depth = contact.map(q => Math.max(0, q.x - bottomZAt(q.y)));
  let run = 0;
  for (let i = 1; i < depth.length; i++) run += (contact[i].y - contact[i - 1].y) * (depth[i] + depth[i - 1]) / 2;
  return bb.width * run;
}

// the post fills the gap between the plates' insides where it stands: the rib's height there and
// each plate's inside above its gluing face. The back is turned over, so its plan is read mirrored
function calcSoundPostVolume(p: ViolinFamilyParams): number | null {
  let post = p.neck && p.stringSetup ? solveStringSetup(p)?.soundPost : null;
  let arched = solvedCrossArching(p);
  let taper = p.arching ? solveRibTaper(p) : null;
  if (!post || !arched?.top || !arched.back || !taper || !p.graduation) return null;
  let topField = solvedThicknessField(p, 'top'), backField = solvedThicknessField(p, 'back');
  if (!topField || !backField) return null;
  let top = innerSurfaceZAt(arched.top, topField, post.x, post.y);
  let back = innerSurfaceZAt(arched.back, backField, -post.x, post.y);
  if (top === null || back === null) return null;
  // a plate's outside stands at 0 over its edge, the gluing face an edge thickness below
  let length = ribHeightAt(p, post.y, taper) + top + p.arching!.top.thickness + back + p.arching!.back.thickness;
  return length > 0 ? Math.PI * post.r ** 2 * length : null;
}

// the mesh in plan, every element filled in the thickness it carries, banded as the graduation
// map is, so what the deck holds can be checked against what was graduated; the bar's web is the
// line it stands on
export const renderFemMesh = (s: FemSolve, pal: PanelPalette) => (g: any, ui: any): void => {
  if (!s.triangles.length) return;
  let bands = new Map<number, string[]>();
  for (let [a, b, c] of s.triangles) {
    let level = Math.floor((s.thickness[a] + s.thickness[b] + s.thickness[c]) / 3 / CONTOUR_INTERVAL);
    let d = pathFromPolyline([s.plan[a], s.plan[b], s.plan[c]], true);
    if (bands.has(level)) bands.get(level)!.push(d);
    else bands.set(level, [d]);
  }
  for (let [level, paths] of bands) {
    renderFilledPath(paths.join(' '), rampFill((level + 0.5) * CONTOUR_INTERVAL), 1, 'nonzero')(g, ui);
  }
  renderPath([...bands.values()].flat().join(' '), pal.neutral, STROKE_WEIGHT.guide, 0.5)(g, ui);
  if (s.web.length) {
    let foot = [s.plan[s.web[0][3]], ...s.web.map(quad => s.plan[quad[2]])];
    renderPath(pathFromPolyline(foot), pal.ink(BAR_INK), STROKE_WEIGHT.section)(g, ui);
  }
};

// the ribs' inner face, before there is a mesh to stand on it
export const renderRibLine = (p: ViolinFamilyParams, pal: PanelPalette) => (g: any, ui: any): void => {
  let rib = solvedRibArcs(p);
  let line = rib ? definePurflingPath(p, rib, 0) : null;
  if (line) renderPath(line, pal.ink(RIB_INK), STROKE_WEIGHT.guide)(g, ui);
};

// the garland's mesh in plan over the top: the blocks' wedges from above, and the rib line the
// ribs stand on
export const renderFemGarland = (s: GarlandFemSolve, pal: PanelPalette) => (g: any, ui: any): void => {
  if (!s.ribLine.length) return;
  let blocks = s.triangles.map(tri => pathFromPolyline(tri.map(n => s.plan[n]), true)).join(' ');
  renderFilledPath(blocks, pal.ink(BLOCK_INK), 0.15, 'nonzero')(g, ui);
  renderPath(blocks, pal.ink(BLOCK_INK), STROKE_WEIGHT.guide, 0.5)(g, ui);
  renderPath(pathFromPolyline(s.ribLine.map(n => s.plan[n]), true), pal.ink(RIB_INK), STROKE_WEIGHT.section)(g, ui);
};

// the fingerboard in plan, over the neck the front view draws
export const renderBoardInPlan = (p: ViolinFamilyParams, pal: PanelPalette) => (g: any, ui: any): void => {
  let setup = p.stringSetup ? solveStringSetup(p) : null;
  let board = setup ? defineFingerboardInPlan(p, setup) : null;
  if (board) renderPath(board, pal.ink(BAR_INK), STROKE_WEIGHT.guide)(g, ui);
};

// the neck's mesh in the side elevation's frame, over the neck it was meshed from: the wedges'
// triangles, and the fingerboard's outline over them
export const renderFemNeck = (s: NeckFemSolve, pal: PanelPalette) => (g: any, ui: any): void => {
  if (!s.triangles.length) return;
  let wedges = s.triangles.map(tri => pathFromPolyline(tri.map(n => s.side[n]), true)).join(' ');
  renderFilledPath(wedges, pal.ink(BLOCK_INK), 0.15, 'nonzero')(g, ui);
  renderPath(wedges, pal.ink(BLOCK_INK), STROKE_WEIGHT.guide, 0.5)(g, ui);
  renderPath(pathFromPolyline(s.board, true), pal.ink(BAR_INK), STROKE_WEIGHT.section)(g, ui);
};

// the built instrument from above: the top's elements, every node where the garland under it put it
export const renderFemInstrument = (s: InstrumentFemSolve, pal: PanelPalette) => (g: any, ui: any): void => {
  if (!s.top.length) return;
  let top = s.top.map(tri => pathFromPolyline(tri.slice(0, 3).map(n => new Pt(s.nodes[n].x, s.nodes[n].y)), true)).join(' ');
  renderPath(top, pal.neutral, STROKE_WEIGHT.guide, 0.5)(g, ui);
};

// fails a mesh whose element size is cleared or too fine to build
function needStep(p: ViolinFamilyParams, step: number): void {
  needFields('Mesh', 'mesh', { step });
  let finest = Math.round(10 * p.body.height * MIN_STEP_SHARE) / 10;
  if (step < finest) throw new DraftError(tooSmall('Mesh', 'element size', finest), 'mesh.step');
}

// fails a deck whose woods lack a constant
function needWoods(p: ViolinFamilyParams, parts: WoodPart[]): void {
  for (let part of parts) {
    let { density, stiffness, shear, poisson } = calcWood(p, part);
    if (![density, ...stiffness, ...shear, ...poisson].every(Number.isFinite)) throw new DraftError(fillEveryField('Wood'), `wood.${part}`);
    if (!(density > 0)) throw new DraftError(needsAboveZero('Wood', 'density'), `wood.${part}`);
    if (!stiffness.every(e => e > 0)) throw new DraftError(needsAboveZero('Wood', 'stiffness'), `wood.${part}`);
    if (!shear.every(g => g > 0)) throw new DraftError(needsAboveZero('Wood', 'shear'), `wood.${part}`);
    if (!poisson.every(nu => nu > 0)) throw new DraftError(needsAboveZero('Wood', 'Poisson ratio'), `wood.${part}`);
  }
}
