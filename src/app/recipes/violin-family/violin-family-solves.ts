import { Arc, Circle, Pt, Pt3D, Rectangle, Side, Vec3 } from '../../models/types';
import { SolveFailure } from '../../helpers/validators';
import { OutlinePieces } from '../../helpers/math/vibeMath';
import { ArchTakeoff } from '../../helpers/math/archMath';
import { ScrollWidths } from './violin-family-types';
import type { RibArcs } from './panels/corners-panel/corners-panel';

// what each panel's solver derives from the params: arcs, points, failures. Never saved. A later
// panel reads an earlier one's off `p.solved` once the stage is held there, and by calling its
// solver until then.

// a plate's thickness over its plan, from the graduation's readings. `at` is the plate as carved:
// the spline inside the boundary held to what was read, the land's outside. `interpolated` is the
// spline alone, unclamped and defined everywhere, for the raster to read; `edgeAt` is the land's
// reading at the boundary's nearest point
export interface ThicknessField {
  at(x: number, y: number): number;
  interpolated(x: number, y: number): number;
  edgeAt(x: number, y: number): number;
  edge: number;
  range: { lo: number; hi: number };
  loop: Pt[];
}

// the flat outside the graduation's boundary, left uncarved: its thickness over (x, y), and that
// reading at the boundary's nearest point
export interface Land {
  at(x: number, y: number): number;
  atBoundary(x: number, y: number): number;
}

// the ground at or above one level of the thickness map, as polygons with their holes
export interface ThicknessBand {
  level: number;
  polygons: Pt[][][];
}

// the solves held on the params between draws, as `p.solved`. A stage's `solve` is undefined while
// it is cleared and waiting to be solved, and null once solved with no answer. `children` names
// the stages that read it, cleared along with it. `lastParams` is the stage's own params, as JSON text,
// when they were last looked at. updateSolved() (violin-family-solved.ts) clears;
// `solved<Stage>(p)`, beside each solver, fills, and is how everything reads a stage
export interface ViolinFamilySolved {
  ribArcs: { solve: RibArcs | null | undefined; children: (keyof ViolinFamilySolved)[]; lastParams: string };
  plateContour: { solve: PlateContourSolve | null | undefined; children: (keyof ViolinFamilySolved)[]; lastParams: string };
  fluting: { solve: FlutingSolve | null | undefined; children: (keyof ViolinFamilySolved)[]; lastParams: string };
  // a plate's surface, with what kept it from solving
  crossArchingTop: { solve: { surface: PlateSurface | null; failures: CrossArchingFailure[] } | undefined; children: (keyof ViolinFamilySolved)[]; lastParams: string };
  crossArchingBack: { solve: { surface: PlateSurface | null; failures: CrossArchingFailure[] } | undefined; children: (keyof ViolinFamilySolved)[]; lastParams: string };
  graduation: { solve: GraduationSolve | null | undefined; children: (keyof ViolinFamilySolved)[]; lastParams: string };
  landTop: { solve: Land | null | undefined; children: (keyof ViolinFamilySolved)[]; lastParams: string };
  landBack: { solve: Land | null | undefined; children: (keyof ViolinFamilySolved)[]; lastParams: string };
  thicknessFieldTop: { solve: ThicknessField | null | undefined; children: (keyof ViolinFamilySolved)[]; lastParams: string };
  thicknessFieldBack: { solve: ThicknessField | null | undefined; children: (keyof ViolinFamilySolved)[]; lastParams: string };
  thicknessBandsTop: { solve: ThicknessBand[] | undefined; children: (keyof ViolinFamilySolved)[]; lastParams: string };
  thicknessBandsBack: { solve: ThicknessBand[] | undefined; children: (keyof ViolinFamilySolved)[]; lastParams: string };
  // the inside of the top along the bar's two faces, as (z, s), read `step` apart
  bassBarContact: { solve: { step: number; left: Pt[] | null; right: Pt[] | null } | undefined; children: (keyof ViolinFamilySolved)[]; lastParams: string };
  // the mesh as last built and the options it was built with, as text; cleared, it is not built again until asked for
  femMesh: { solve: { options: string; mesh: FemSolve } | undefined; children: (keyof ViolinFamilySolved)[]; lastParams: string };
  // the garland as last built and the element size it was built at; cleared like the plate's mesh
  femGarland: { solve: { step: number; mesh: GarlandFemSolve } | undefined; children: (keyof ViolinFamilySolved)[]; lastParams: string };
  femNeck: { solve: { step: number; mesh: NeckFemSolve } | undefined; children: (keyof ViolinFamilySolved)[]; lastParams: string };
  femInstrument: { solve: { options: string; mesh: InstrumentFemSolve } | undefined; children: (keyof ViolinFamilySolved)[]; lastParams: string };
  // what each part's wood fills, for its weight: no wood edit clears it
  woodVolumes: { solve: WoodVolumes | undefined; children: (keyof ViolinFamilySolved)[]; lastParams: string };
}

export type BodyKey = 'height' | 'width' | 'overhang' | 'rib';
export type BodyFailure = SolveFailure<BodyKey>;

// the boxes are null while a measurement is missing or out of range
export interface BodySolve {
  inset: number;
  outer: Rectangle | null;
  ribBox: Rectangle | null;
  failures: BodyFailure[];
}

export type MainBoutKey = 'U0' | 'U1' | 'U2' | 'L0' | 'L1' | 'L2';
export type MainBoutFailure = SolveFailure<MainBoutKey>;

// the right half of the rib outline; renders mirror it. A bout whose section failed is null. The
// join arcs start at their join and run a short sweep on: the corners give them their real end
export interface MainBoutsSolve {
  U0: Arc | null;
  U1: Arc | null;
  U2: Arc | null;
  L0: Arc | null;
  L1: Arc | null;
  L2: Arc | null;
  V0: Arc | null;
  // the neck's top face and join, at the rib line and at the plate edge
  violCap: ViolNeckCap | null;
  violOuterCap: ViolNeckCap | null;
  failures: MainBoutFailure[];
}

export interface ViolNeckCap {
  v0Start: number;
  topX: number;
  topY: number;
}

// how far the neck reaches across against how far the upper bout can receive it
export interface ViolNeckJoin {
  reach: number;
  limit: number;
  headroom: number;
}

export type CornerKey = 'U2' | 'U3' | 'U31' | 'U4' | 'L2' | 'L3' | 'L31' | 'L4' | 'C0' | 'C1' | 'C11' | 'C2' | 'C21';
export type CornerFailure = SolveFailure<CornerKey>;

// the right-hand corners and C bout; renders mirror them. U1 and L1 are the main bouts' own arcs,
// and U2 and L2 the main bouts' join arcs ended where the corner arc takes over. C0 runs from where
// C2 takes over down to where C1 does, and is null until both C corners solve. CBW is the width in
// use: the typed one, or the one the fit found. A section that failed leaves its arcs null
export interface CornersSolve {
  U1: Arc | null;
  U2: Arc | null;
  U3: Arc | null;
  U31: Arc | null;
  U4: Arc | null;
  L1: Arc | null;
  L2: Arc | null;
  L3: Arc | null;
  L31: Arc | null;
  L4: Arc | null;
  C0: Arc | null;
  C2: Arc | null;
  C21: Arc | null;
  C1: Arc | null;
  C11: Arc | null;
  CBW: number | null;
  failures: CornerFailure[];
}

export type PlateContourKey = 'top' | 'back' | 'purfling';
export type PlateContourFailure = SolveFailure<PlateContourKey>;
export type OuterCornerKey = 'U3' | 'U31' | 'C2' | 'C21' | 'C1' | 'C11' | 'L3' | 'L31';

// the plates' outlines as closed SVG paths, the corner arcs at the plate edge with their cutoffs
// (right-hand side; a viol corner has none), and the button the back carries
export interface PlateContourSolve {
  top: string | null;
  back: string | null;
  // the two edges as the pieces they're drawn from
  topPieces: OutlinePieces | null;
  backPieces: OutlinePieces | null;
  purfling: string | null;
  outerPurfling: string | null;
  corners: Partial<Record<OuterCornerKey, Arc>>;
  button: { path: string; cap: Arc } | null;
  failures: PlateContourFailure[];
}

export type FlutingKey = 'top' | 'back';
export type FlutingFailure = SolveFailure<FlutingKey>;

// one plate's channel as three closed loops: its outer edge on the fluting edge, its centreline,
// and its inner edge, each half the channel's width further in, with the inner edge's offset from
// the plate edge read off for the arching, and the sweep of the gouge that cuts each width. The
// fluting edge itself is the plate edge that width in, corners followed, which the channel bypasses
export interface ChannelSolve {
  outer: string;
  center: string;
  centerPieces: OutlinePieces;
  inner: string;
  sweep: number;
  cBoutSweep: number;
  innerEdgeOffset: number;
  innerEdgeOffset_cBout: number;
}

export interface FlutingSolve {
  flutingEdge: string | null;
  flutingEdgePieces: OutlinePieces | null;
  top: ChannelSolve | null;
  back: ChannelSolve | null;
  failures: FlutingFailure[];
}

// what of each f-hole has gone over the edge of the top; one list for both while they are mirrored
export type FholePlacementKey = 'UEye' | 'stem' | 'LEye';
export type FholePlacementSolve = Record<Side, SolveFailure<FholePlacementKey>[]>;

export type FholeArcKey = 'U1' | 'U2' | 'U21' | 'U3' | 'L1' | 'L2' | 'L21' | 'L3' | 'S1' | 'S2' | 'S3' | 'S4';
export type FholeFailure = SolveFailure<FholeArcKey>;

// one f-hole's arcs, drawn on the treble side whichever side it is for, the two tips its cuts place,
// and its outline as one closed path; the bass hole's are flipped as they are drawn. An arc whose section failed is null, and so is the path
export interface FholeContoursSolve {
  U1: Arc | null;
  U2: Arc | null;
  U21: Arc | null;
  U3: Arc | null;
  L1: Arc | null;
  L2: Arc | null;
  L21: Arc | null;
  L3: Arc | null;
  S1: Arc | null;
  S2: Arc | null;
  S3: Arc | null;
  S4: Arc | null;
  UTip: Pt | null;
  LTip: Pt | null;
  path: string | null;
  failures: FholeFailure[];
}

export type Plate = 'top' | 'back';
export type LongArchingKey = 'ribs' | Plate;
export type LongArchingFailure = SolveFailure<LongArchingKey>;

// the tilted plane the top plate glues to, from the two rib heights: those heights as vertical rise
// above the back plane, the tilt in radians, and the most the pair may differ by on this body
export interface RibTaper {
  yLower: number;
  yUpper: number;
  zLower: number;
  zUpper: number;
  angle: number;
  max: number;
}

// where an arch lands on the channel, solved in archMath and carried on both arches' solves
export type { ArchTakeoff };

// a long arch in the solver's own terms: fractions of its span, heights in mm
export interface LongArchCurve {
  type: 'catenary' | 'spline';
  archHeight: number;
  peak: number;
  points: { t: number; z: number; mirror: boolean }[];
}

// the long arch terminated where it meets the channel at each end; `lowered` is the arch restated
// against the start takeoff, `farZ` the far end's height in that frame
export interface LongArchSolve {
  span: number;
  yStart: number;
  yEnd: number;
  takeoff: ArchTakeoff;
  farTakeoff: ArchTakeoff;
  lowered: LongArchCurve;
  farZ: number;
  halfWidth: number;
  centerY: number;
}

export interface LongArchingSolve {
  ribs: RibTaper | null;
  top: LongArchSolve | null;
  back: LongArchSolve | null;
  failures: LongArchingFailure[];
}

export type CrossArchingKey = Plate;
export type CrossArchingFailure = SolveFailure<CrossArchingKey>;

// one authored point of a crown, as fractions: x of the way from the joint to the channel's inner
// edge, z of the arch height
export interface CrossArchKnot {
  x: number;
  z: number;
}

// a crown shape resolved to one station. A catenary carries no knots; otherwise the knots each
// side, still fractional, where the crown sits (fraction of the chord, 0.5 the joint), and
// whether the knots are fractions of each side's takeoff (a generated curve) rather than of the
// fixed frame
export type CrossArchRow =
  | { kind: 'catenary' }
  | { kind: 'knots'; left: CrossArchKnot[]; right: CrossArchKnot[]; peak: number; fromTakeoff: boolean };

// a plate's transverse surface at one station, the transition solved on both sides. zAt is the
// height above the plate's outer surface at x across the plate, 0 the joint
export interface CrossArchSection {
  centerHalf: number;
  halfWidth: number;
  width: number;
  archH: number;
  xPeak: number;
  left: ArchTakeoff | null;
  right: ArchTakeoff | null;
  xEndLeft: number;
  xEndRight: number;
  innerEdge: number;
  datumLeft: number;
  datumRight: number;
  zAt: (x: number) => number;
}

// the channel as the surface reads it, with the band between the corners the C bout width takes
export interface SurfaceGouge {
  width: number;
  depth: number;
  cBoutWidth: number;
  lowerCornerY: number;
  upperCornerY: number;
}

// one plate's carved surface: the loops it is measured against, the gouge, the crown resolver and
// the long arch. Heights come from surfaceZAt, relative to the plate's outer surface. The loops are
// the pieces they're drawn from, read exactly; `outline` is the edge sampled too, for what has to
// mesh or trace it
export interface PlateSurface {
  outline: Pt[];
  outlinePieces: OutlinePieces;
  flutingEdgePieces: OutlinePieces;
  centerPieces: OutlinePieces;
  gouge: SurfaceGouge;
  resolveCross: (y: number) => CrossArchRow;
  longArch: LongArchSolve | null;
}

// what one station row of the surface shares between every sample on it: the outline's crossings
// decide what is wood, the half chord the run the centreline sits in, which a hooked corner's tip
// lies outside
export interface SurfaceRow {
  outerCrossings: number[];
  outerHalf: number | null;
  landCrossings: number[];
  section: CrossArchSection | null;
  centerCrossings: number[];
}

export interface CrossArchingSolve {
  top: PlateSurface | null;
  back: PlateSurface | null;
  failures: CrossArchingFailure[];
}

export type NeckKey = 'neck' | 'heel';
export type NeckFailure = SolveFailure<NeckKey>;

// the neck in the side elevation, in the body section's frame (x up off the back's inner face, y up
// the body). `root` is where the fingerboard plane stands off the plate edge, `bottomFront` where it
// crosses the mortise floor, `neckTop` the nut's foot; `backNut`/`backRoot` the back line's ends,
// `lowerThickness` the lower thickness square to the fingerboard plane through the button tip,
// `heelCorner` where the foot off the tip at the heel angle meets the back, the corner the heel
// rounds. The heel is null where it can't stand,
// and the back then runs straight to the root; `heelFace` is the flat on to the tip when the arc
// stops short of it
export interface NeckSolve {
  plateEdge: Pt | null;
  root: Pt | null;
  bottomFront: Pt | null;
  neckTop: Pt | null;
  backNut: Pt | null;
  backRoot: Pt | null;
  plateAtMortise: Pt | null;
  lowerThickness: [Pt, Pt] | null;
  tip: Pt | null;
  heelCorner: Pt | null;
  heel: Arc | null;
  heelFace: [Pt, Pt] | null;
  failures: NeckFailure[];
}

export type StringSetupKey = 'bridge' | 'nut' | 'fingerboard' | 'soundPost';
export type StringSetupFailure = SolveFailure<StringSetupKey>;

// the string setup in the side elevation, over the neck it was solved on: the bridge's foot on the
// arch, its blank (neck-side foot, tail-side foot, tail-side top, neck-side top) and the string's
// point on its top, the string's point on the nut, and the board's end on the fingerboard plane.
// The soundpost is in plan, as the front view draws it
export interface StringSetupSolve {
  neck: NeckSolve;
  bridgeFoot: Pt | null;
  bridge: [Pt, Pt, Pt, Pt] | null;
  bridgeTop: Pt | null;
  nutTop: Pt | null;
  fingerboardEnd: Pt | null;
  soundPost: Circle | null;
  failures: StringSetupFailure[];
}

export type ScrollKey = 'spiral' | 'B0' | 'B1' | 'B2' | 'B3' | 'B4' | 'B5' | 'B6' | 'F0' | 'F1' | 'F2' | 'F3';
export type ScrollFailure = SolveFailure<ScrollKey>;

// the scroll's side profile, every arc placed, the spiral (V0 at the eye) held outermost first. The
// straights between arcs (B3, B5, F0, F2) aren't held: calcScrollLines() reads them off. An arc
// whose section failed is null, and so is everything solved after it
export interface ScrollSolve {
  eye: Circle | null;
  spiral: Arc[] | null;
  B0: Arc | null;
  B1: Arc | null;
  B2: Arc | null;
  B4: Arc | null;
  B6: Arc | null;
  F1: Arc | null;
  F3: Arc | null;
  failures: ScrollFailure[];
}

export type ScrollWidthsKey = keyof ScrollWidths | 'hipHeight' | 'duckTailStraight' | 'wall';
export type ScrollWidthsFailure = SolveFailure<ScrollWidthsKey>;

// the side profile the widths hang on, and what the widths themselves say against it
export interface ScrollWidthsSolve {
  scroll: ScrollSolve;
  failures: ScrollWidthsFailure[];
}

export type MouldKey = 'neckBlock' | 'upperCornerBlock' | 'lowerCornerBlock' | 'endBlock' | 'clampBox' | 'alignmentHoles';
export type MouldFailure = SolveFailure<MouldKey>;

// the blocks placed (the corner blocks on the right; renders mirror them), the rib outline they are
// cut from, the mould that leaves, and the clamp box's cutouts, windows or holes. One that can't be
// cut between its blocks is left out and said so
export interface MouldSolve {
  blocks: Record<'neck' | 'upperCorner' | 'lowerCorner' | 'end', Rectangle> | null;
  ribOutline: string | null;
  outline: string | null;
  // the outline with the notches alone, before the bit's relief is cut into their corners
  notchOutline: string | null;
  reliefs: MouldRelief[];
  clampBox: string[];
  // the bit's own size, one behind the neck block and one behind the end block
  alignmentHoles: Circle[];
  failures: MouldFailure[];
}

// a notch's inner corner relieved for the bit: the way into the notch along the corner's diagonal,
// and how far past the corner the relief reaches
export interface MouldRelief {
  corner: Pt;
  inward: Pt;
  reach: number;
}

export type GraduationKey = 'lining' | 'edgeInset' | 'blockMargin';
export type GraduationFailure = SolveFailure<GraduationKey>;

// the ground the plates are graduated on. The neck and end blocks sit inside the rib line, their
// inner faces flat and the corners of those faces rounded; the corner blocks are the mould's, cut
// to the rib line, treble then bass, upper then lower. The linings are strips from the rib line to
// its plain offset, one between each pair of blocks, ending where they meet a block. The boundary is the loop the gouge starts at, cut straight across at
// each block's inner face. Null when a loop can't be made; shared by both plates, the back's drawn
// beside the top
export interface GraduationSolve {
  blocks: { neck: string; end: string; corners: string[] } | null;
  lining: string | null;
  boundary: string | null;
  // the boundary as a polyline with its extent, what the layouts, the field and the map all read
  ground: GraduationGround | null;
  // the top's holes as polylines, treble then bass; empty until the contours close
  holes: Pt[][];
  failures: GraduationFailure[];
}

export interface GraduationGround { loop: Pt[]; minX: number; maxX: number; minY: number; maxY: number }

export type BassBarKey = 'bar' | 'shape';
export type BassBarFailure = SolveFailure<BassBarKey>;

// one face of the bar in the side view, as (z, s), s along the bar from its lower end: where it
// meets the inside of the top, and the underside it hangs to with the ends that join the two
export interface BassBarFace {
  edge: string;
  bottom: string;
}

// a knot the underside is carved through: on the underside in the side view as (z, s), the inside
// of the top above it on the centreline, where it falls on the centreline in plan, and its row
// among the points. A mirrored twin shares its row
export interface BassBarKnot {
  bottom: Pt;
  topZ: number;
  plan: Pt;
  source: number;
}

export interface BassBarSolve {
  upperLeft: Pt | null;
  upperRight: Pt | null;
  lowerLeft: Pt | null;
  lowerRight: Pt | null;
  // the face nearer the rib always, once the shape solves; the other only when asked for both
  left: BassBarFace | null;
  right: BassBarFace | null;
  // the underside as (z, s), lower end to upper. It runs straight across the bar, so both faces
  // hang to the one curve
  bottom: Pt[];
  knots: BassBarKnot[];
  failures: BassBarFailure[];
}

export type FemKey = 'mesh' | 'bar' | 'post' | 'wood';
export type FemFailure = SolveFailure<FemKey>;

// the wood in each part as it is carved, mm³, read without a mesh; null for a part not drafted far
// enough to say
export interface WoodVolumes {
  top: number | null;
  bassBar: number | null;
  back: number | null;
  ribs: number | null;
  linings: number | null;
  blocks: number | null;
  neck: number | null;
  fingerboard: number | null;
  soundPost: number | null;
}

// a part's wood as the decks and the weights read it: a preset's constants, or the maker's own with
// a stiffness measured as a speed worked out from it. Units and orders are a Wood's
export interface WoodConstants {
  name: string;
  density: number;
  stiffness: number[];
  shear: number[];
  poisson: number[];
}

// one plate as shell elements. A node stands on the plate's mid-surface: `plan` is where it was
// read on the outside, `nodes` that point carried in square to the outside by half the `thickness`
// read there, along `normals`. A midside node then slides to halfway between its edge's ends, and its
// normal is the mean of theirs. The corner nodes come first, `corners` of them. `triangles` are the
// plate's, six nodes each as an S6 takes them; `web` is the bass bar's, a row of eight-node
// quadrilaterals standing on the bar's centreline and hanging to its underside, sharing the plate's
// nodes along their upper edge. The volumes are in mm³: the bar's as it is carved, and the web's as
// it stands, which starts half a plate higher. Empty until the plate is graduated. A plate meshed
// to stand on a garland has `seat`: under each node the garland's plan node it shares, or less
// than 0. `post` is the nodes the sound post's end stands on, where the plate was meshed for one:
// its centre, six round it, the midsides of the six spokes and those of the six edges round
export interface FemSolve {
  plate: Plate;
  seat: number[];
  post: number[];
  plan: Pt[];
  nodes: Pt3D[];
  normals: Vec3[];
  thickness: number[];
  corners: number;
  triangles: number[][];
  web: number[][];
  plateVolume: number;
  barVolume: number;
  webVolume: number;
  minAngle: number;
  failures: FemFailure[];
}

// the rib garland as elements, standing on the back's gluing plane with z up to the top's. `plan`
// holds every node of the plan once: the blocks' triangles, three corners each in `triangles`;
// `ribLine`, the ribs' inner face stepped off counterclockwise, corner and midside alternating,
// round once with no repeat, a block's own nodes wherever a rib is glued over one; and the
// linings' inner edges. `lined` says of each stretch of the rib line, corner to corner, whether it
// carries linings: all but those over a block. A plan node stands as a column of `nodes`, the
// blocks', the ribs' and the linings' the same ones where they are glued. `normals` looks outward
// from each rib node, and is all zeros at a corner's tip and off the ribs. The ribs are eight-node
// quadrilaterals looking outward, the linings twenty-node bricks behind them, both sorted by the
// way their grain runs; `wedges` are the blocks', fifteen nodes each, a triangle's one above
// another. The volumes are in mm³. What a plate is glued to: `edges` is every element edge of the
// plan, corner, midside, corner; `linings` each lining's top in plan, its four corners from the
// rib round; `tops` and `feet` the node each plan node's column ends on
export interface GarlandFemSolve {
  plan: Pt[];
  triangles: number[][];
  ribLine: number[];
  lined: boolean[];
  edges: number[][];
  linings: number[][];
  tops: number[];
  feet: number[];
  nodes: Pt3D[];
  normals: Vec3[];
  runs: GarlandRun[];
  wedges: number[][];
  ribVolume: number;
  liningVolume: number;
  blockVolume: number;
  failures: FemFailure[];
}

// the elements whose grain runs within a few degrees of `angle`, in degrees off +x in plan
export interface GarlandRun {
  angle: number;
  ribs: number[][];
  linings: number[][];
}

// the neck, its head and the fingerboard as solids, in the garland's frame: x across, y up the
// body, z up off the back's gluing plane. `side` is the neck's side view meshed, in the neck
// solve's frame (x up, y up the body): the heel, the neck, the pegbox and the volute as one
// outline, `triangles` three corners each. Every side node stands as a row of `nodes` across the
// neck, and the wedges run between the rows in three layers, a cheek, the middle and a cheek; the
// middle is left out over the pegbox's hollow. `bricks` are the fingerboard, glued to the neck's
// front by the neck's own nodes and running on free over the body; `board` is its side view, a
// closed outline. `seat` is the nodes of the heel's end, the face glued to the neck block, and
// `foot` those under the heel past it, the face glued to the back's button. The volumes are in mm³
export interface NeckFemSolve {
  side: Pt[];
  triangles: number[][];
  board: Pt[];
  seat: number[];
  foot: number[];
  nodes: Pt3D[];
  wedges: number[][];
  bricks: number[][];
  neckVolume: number;
  boardVolume: number;
  failures: FemFailure[];
}

// the whole instrument as one mesh, in the garland's frame. The garland stands as it does alone,
// but its columns end on the plates' mid-surfaces, half an edge thickness past each gluing plane,
// where the plates' own nodes are: a plate shares every node of the ribs, linings and blocks under
// it. The back is turned over onto the garland about the body's long axis; the top is set on the
// rib taper. `shares` is what each garland part's density is scaled by for the wood its longer
// columns double with the plates', and the bar's as on the top alone. The neck is glued by `heel`,
// the nodes of its end face with the block behind them, to `mortise`, the neck block's outer face:
// each a wedge of `blocks` and which of its faces; and by `foot`, the nodes under the heel, to
// `button`, the triangles of `back` they stand on. The sound post is a column of wedges, six round, on the plates' own
// nodes at each end, so it too runs half a plate into each and is lightened for it. `volumes` are
// each part's wood as it is carved, mm³
export interface InstrumentFemSolve {
  nodes: Pt3D[];
  thickness: number[];
  plateNormals: Vec3[];
  ribNormals: Vec3[];
  top: number[][];
  back: number[][];
  web: number[][];
  runs: GarlandRun[];
  blocks: number[][];
  neck: number[][];
  board: number[][];
  post: number[][];
  heel: number[];
  mortise: { element: number; face: number }[];
  foot: number[];
  button: number[];
  shares: { ribs: number; linings: number; blocks: number; bassBar: number; soundPost: number };
  volumes: { top: number; back: number; bassBar: number; ribs: number; linings: number; blocks: number; neck: number; fingerboard: number; soundPost: number };
  failures: FemFailure[];
}
