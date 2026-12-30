// What each param is, in a line, with its unit: what `help <path>` prints. Shaped as the params are,
// so the compiler asks for a line when a param is added. Every item of an array shares the lines under
// `each`; a list of plain numbers has one line.
// The words follow messages.ts: full sentences, backticks round syntax.

import { ViolinFamilyParams } from '../src/app/recipes/violin-family/violin-family-types';
import { CliError, parsePath, readPath } from './design';

type Unit = 'mm' | '°' | '%' | 'kg/m³' | 'GPa' | 'm/s' | null;
type Line = readonly [unit: Unit, means: string];
type Lines<T> =
  [T] extends [readonly (infer Item)[]] ? ([NonNullable<Item>] extends [object] ? { each: Lines<NonNullable<Item>> } : Line)
  : [T] extends [object] ? { [K in keyof T]-?: Lines<NonNullable<T[K]>> }
  : Line;

export interface ParamHelp {
  path: string;
  unit: Unit;
  means: string;
}

const FROM_JOINT = 'across from the centre joint, positive toward the treble side';
const UP_BODY = 'up the body from its lower end';

// the outline is typed on the treble side alone, and mirrored
const TREBLE_X = 'across from the centre joint. The treble side is typed, and the bass side mirrors it.';

const CROSS_POINT = {
  x: ['%', 'Where the point sits across the plate, from `0` at the bass channel edge to `100` at the treble. The joint is `50`.'],
  z: ['%', 'The point\'s height, as a share of the arch\'s height there.'],
  mirror: [null, 'Whether the point is repeated on the other side of the joint.'],
} as const;

const CROSS_SHAPE = {
  d: ['%', 'How far a cycloid crown is from a plain cosine hump, `0`, to a full cycloid, `100`. Read when the type is `cycloid`.'],
  pct: ['%', 'The roll: how much of the full cycloid spans the plate. Read when the type is `cycloid`.'],
  peak: ['%', 'Where the crown is highest across the plate, with the joint at `50`. Read when the type is `spline`.'],
  peakRow: [null, 'The peak\'s row in the app\'s table of points. It doesn\'t change the shape.'],
  points: { each: CROSS_POINT },
} as const;

const PLATE_ARCH = {
  thickness: ['mm', 'The plate\'s thickness at its outer edge.'],
  long: {
    type: [null, 'The curve of the arch along the body.'],
    height: ['mm', 'The arch\'s height at its peak, above the plate\'s outer edge.'],
    peak: ['%', 'Where the peak sits along the body from the lower end, with the middle at `50`. Read when the type is `spline`.'],
    peakRow: [null, 'The peak\'s row in the app\'s table of points. It doesn\'t change the shape.'],
    points: { each: {
      t: ['%', 'Where the point sits along the body, from the lower end.'],
      z: ['mm', 'The point\'s height above the plate\'s edge.'],
      mirror: [null, 'Whether the point is repeated the same distance from the other end.'],
    } },
  },
  cross: {
    type: [null, 'The curve of the arch across the plate, at every station.'],
    ...CROSS_SHAPE,
    stations: { each: { y: ['mm', `The station's height ${UP_BODY}. The crown takes this station's shape there, and the plate's own shape at both ends.`], ...CROSS_SHAPE } },
  },
} as const;

const CHANNEL = {
  width: ['mm', 'The fluting channel\'s width in the bouts, edge to edge.'],
  depth: ['mm', 'The channel\'s depth at its lowest.'],
  cBoutWidth: ['mm', 'The narrower channel\'s width through the C bout.'],
} as const;

const READINGS = {
  points: { each: {
    x: ['mm', `Where the reading is, ${FROM_JOINT}. The two halves are read apart.`],
    y: ['mm', `Where the reading is, ${UP_BODY}.`],
    thickness: ['mm', 'The plate\'s thickness there.'],
  } },
} as const;

const cut = (eye: string) => ({
  angleOnEye: ['°', `Where round the ${eye} eye the wing's cut starts, counterclockwise from the treble side.`],
  slope: ['°', 'The direction the cut runs, counterclockwise from level toward the treble side.'],
  length: ['mm', 'How far the cut runs, from the eye to the wing\'s tip.'],
}) as const;

const block = (name: string) => ({
  width: ['mm', `The ${name}'s width, across the body.`],
  height: ['mm', `The ${name}'s height, along the body.`],
}) as const;

const cornerBlock = (name: string, inward: 'Negative' | 'Positive') => ({
  ...block(name),
  pad: {
    x: ['mm', 'How far the block stands out past the corner\'s tip, across the body, before the outline trims it.'],
    y: ['mm', `How far up the body from the corner's tip the block's edge nearest the waist stands. ${inward} is toward the waist.`],
  },
}) as const;

const wood = (part: string): Line => [null, `The wood the ${part} cut from: a preset's name, or the \`id\` of one of your own woods in \`wood.own\`.`];

// one f-hole's lines, for the values typed on the treble side or, under `left`, the bass side's own
const fHoles = (side: 'treble' | 'bass') => {
  let x = side === 'treble' ? 'across from the centre joint. The treble side is typed, and the bass side mirrors it while `left` is absent or mirrored.' : `${FROM_JOINT}, so negative here.`;
  return {
    UEye: { x: ['mm', `The upper eye's centre, ${x}`], y: ['mm', `The upper eye's centre, ${UP_BODY}.`], r: ['mm', 'The upper eye\'s radius.'] },
    LEye: { x: ['mm', `The lower eye's centre, ${x}`], y: ['mm', `The lower eye's centre, ${UP_BODY}.`], r: ['mm', 'The lower eye\'s radius.'] },
    URise: ['mm', 'How far the hole runs on past the upper eye, along the stem\'s angle.'],
    LRise: ['mm', 'How far the hole runs on past the lower eye, along the stem\'s angle.'],
    stem: {
      center: { x: ['mm', `The middle of the stem, ${x}`], y: ['mm', `The middle of the stem, ${UP_BODY}.`] },
      width: ['mm', 'The stem\'s width, square across it.'],
      angle: ['°', `The stem's lean, where \`90\` is upright and ${side === 'treble' ? 'more' : 'less'} leans its top in toward the joint.`],
    },
    notches: [null, 'Whether the notches are drawn and cut.'],
  } as const;
};

const fHoleContours = (side: 'treble' | 'bass') => {
  let group = side === 'treble' ? 'fHoleContours' : 'left.fHoleContours';
  return {
    U1R: ['mm', 'The radius of U1, the upper shoulder, the arc over the upper eye.'],
    U1End: ['°', 'The bearing U1 ends on, where the arm takes over. `90` is its top.'],
    U2R: ['mm', 'The radius of U2, the upper arm, from the shoulder to the stem.'],
    U21DoubleArc: [null, 'Whether the upper arm is two arcs, U2 then U21.'],
    U21R: ['mm', `The radius of U21. Read when \`${group}.U21DoubleArc\` is on.`],
    U2Sweep: ['°', 'How far U2 turns before U21 takes over.'],
    U3R: ['mm', 'The radius of U3, the edge of the upper wing.'],
    U3Angle: ['°', 'The angle at the upper wing\'s tip, between its edge and its cut.'],
    UCut: cut('upper'),
    L1R: ['mm', 'The radius of L1, the lower shoulder, the arc under the lower eye.'],
    L1End: ['°', 'The bearing L1 ends on, where the arm takes over. `270` is its bottom.'],
    L2R: ['mm', 'The radius of L2, the lower arm, from the shoulder to the stem.'],
    L21DoubleArc: [null, 'Whether the lower arm is two arcs, L2 then L21.'],
    L21R: ['mm', `The radius of L21. Read when \`${group}.L21DoubleArc\` is on.`],
    L2Sweep: ['°', 'How far L2 turns before L21 takes over.'],
    L3R: ['mm', 'The radius of L3, the edge of the lower wing.'],
    L3Angle: ['°', 'The angle at the lower wing\'s tip, between its edge and its cut.'],
    LCut: cut('lower'),
    stemArcR: ['mm', 'The radius of the four arcs that run into the stem.'],
  } as const;
};

const LINES: Lines<Omit<ViolinFamilyParams, 'solved'>> = {
  body: {
    height: ['mm', 'The body\'s height, end to end over the plate\'s edge, without the button.'],
    width: ['mm', 'The body\'s width at the lower bout, over the plate\'s edge.'],
    overhang: ['mm', 'How far the plate\'s edge stands out past the ribs.'],
    rib: ['mm', 'The ribs\' thickness.'],
  },
  bouts: {
    UBW: ['mm', 'The upper bout\'s width, over the plate\'s edge.'],
    U0R: ['mm', 'The radius of U0, the wide arc across the top of the body. Like every outline radius, it is of the ribs\' inner face, not the plate\'s edge.'],
    U1R: ['mm', 'The radius of U1, the arc round the upper bout\'s shoulder.'],
    U2R: ['mm', 'The radius of U2, the arc from the upper bout\'s side down toward the corner.'],
    UJoinY: ['mm', 'How far above the upper bout\'s widest point U1 hands over to U2. Negative is below.'],
    L0R: ['mm', 'The radius of L0, the wide arc across the bottom of the body.'],
    L1R: ['mm', 'The radius of L1, the arc round the lower bout\'s side.'],
    L2R: ['mm', 'The radius of L2, the arc from the lower bout\'s side up toward the corner.'],
    LJoinY: ['mm', 'How far above the lower bout\'s widest point L1 hands over to L2. Negative is below.'],
    useViolNeck: [null, 'Whether the body slopes into the neck, as a viol\'s does.'],
    viol: {
      width: ['mm', 'The width of the flat at the top of a viol neck.'],
      V0R: ['mm', 'The radius of V0, the arc from that flat into the shoulder.'],
      joinTurn: ['°', 'How far the outline turns down from level where V0 leaves the flat.'],
      V0Sweep: ['°', 'How far V0 turns before U0 takes over.'],
    },
    CBW: ['mm', 'The centre bout\'s width at its narrowest, over the plate\'s edge. Not read while `bouts.useKellyC0` or `corners.cornerless` is on.'],
    C0R: ['mm', 'The radius of C0, the centre bout\'s main arc.'],
    C0Y: ['mm', `The height of C0's centre ${UP_BODY}. Not read while \`bouts.useKellyC0\` or \`corners.cornerless\` is on.`],
    useKellyC0: [null, 'Whether C0 is placed to touch the upper and lower bouts\' arcs, rather than by its width and height.'],
  },
  corners: {
    cornerless: [null, 'Whether the body has no corners: C0 touches the upper and lower bouts\' arcs, which run straight into it, and the other corner params aren\'t read. Its width and height follow from `bouts.C0R`.'],
    UCr: { x: ['mm', `The upper corner's tip on the rib outline, ${TREBLE_X}`], y: ['mm', `The upper corner's tip on the rib outline, ${UP_BODY}.`] },
    LCr: { x: ['mm', `The lower corner's tip on the rib outline, ${TREBLE_X}`], y: ['mm', `The lower corner's tip on the rib outline, ${UP_BODY}.`] },
    U3R: ['mm', 'The radius of U3, the upper bout\'s arc into the upper corner.'],
    U31R: ['mm', 'The radius of U31, the second arc, at the tip. Read when `corners.U31DoubleArc` is on.'],
    U31Sweep: ['°', 'How far U31 turns on its way to the tip.'],
    U31DoubleArc: [null, 'Whether two arcs, U3 then U31, run into the corner.'],
    useViolCornerUC: [null, 'Whether one arc runs from the upper bout to the corner\'s tip, as on a viol.'],
    L3R: ['mm', 'The radius of L3, the lower bout\'s arc into the lower corner.'],
    L31R: ['mm', 'The radius of L31, the second arc, at the tip. Read when `corners.L31DoubleArc` is on.'],
    L31Sweep: ['°', 'How far L31 turns on its way to the tip.'],
    L31DoubleArc: [null, 'Whether two arcs, L3 then L31, run into the corner.'],
    useViolCornerLC: [null, 'Whether one arc runs from the lower bout to the corner\'s tip, as on a viol.'],
    C2R: ['mm', 'The radius of C2, the centre bout\'s arc into the upper corner.'],
    C21R: ['mm', 'The radius of C21, the second arc, at the tip. Read when `corners.C21DoubleArc` is on.'],
    C21Sweep: ['°', 'How far C21 turns on its way to the tip.'],
    C21DoubleArc: [null, 'Whether two arcs, C2 then C21, run into the corner.'],
    C1R: ['mm', 'The radius of C1, the centre bout\'s arc into the lower corner.'],
    C11R: ['mm', 'The radius of C11, the second arc, at the tip. Read when `corners.C11DoubleArc` is on.'],
    C11Sweep: ['°', 'How far C11 turns on its way to the tip.'],
    C11DoubleArc: [null, 'Whether two arcs, C1 then C11, run into the corner.'],
  },
  plateContour: {
    button: {
      width: ['mm', 'The button\'s width.'],
      height: ['mm', 'How far the button stands beyond the end of the back.'],
    },
    purflingOffset: ['mm', 'How far in from the plate\'s edge the purfling\'s inner line runs.'],
    purflingChannelDepth: ['mm', 'The purfling\'s width, out from its inner line toward the edge. Despite the name, it isn\'t how deep the channel is cut.'],
    neckPurflingRadius: ['mm', 'The radius of the purfling\'s inner line where it turns across under a viol neck.'],
    U3Cutoff: ['°', 'How far U3 runs on past the rib corner before the corner is cut off. Read when the corner has one arc there.'],
    U31Cutoff: ['°', 'How far U31 runs on past the rib corner before the corner is cut off. Read when the corner has two arcs there.'],
    C2Cutoff: ['°', 'How far C2 runs on past the rib corner before the corner is cut off. Read when the corner has one arc there.'],
    C21Cutoff: ['°', 'How far C21 runs on past the rib corner before the corner is cut off. Read when the corner has two arcs there.'],
    C1Cutoff: ['°', 'How far C1 runs on past the rib corner before the corner is cut off. Read when the corner has one arc there.'],
    C11Cutoff: ['°', 'How far C11 runs on past the rib corner before the corner is cut off. Read when the corner has two arcs there.'],
    L3Cutoff: ['°', 'How far L3 runs on past the rib corner before the corner is cut off. Read when the corner has one arc there.'],
    L31Cutoff: ['°', 'How far L31 runs on past the rib corner before the corner is cut off. Read when the corner has two arcs there.'],
    upperRounding: [null, 'How round the upper corner\'s end is, from `0`, a flat, to `1`.'],
    lowerRounding: [null, 'How round the lower corner\'s end is, from `0`, a flat, to `1`.'],
  },
  fluting: {
    flutingEdge: ['mm', 'How far in from the plate\'s edge the flat ends and the fluting channel begins, on both plates.'],
    takeoff: {
      upperBout: ['mm', 'How far before the upper corner the channel leaves the edge to pass it, on the upper bout. Negative follows the edge on into the corner. On a cornerless body, how much sooner the channel starts to change width.'],
      upperCBout: ['mm', 'The same at the upper corner, on the C bout.'],
      lowerBout: ['mm', 'How far before the lower corner the channel leaves the edge to pass it, on the lower bout. Negative follows the edge on into the corner.'],
      lowerCBout: ['mm', 'The same at the lower corner, on the C bout.'],
    },
    top: CHANNEL,
    back: CHANNEL,
  },
  fHoles: fHoles('treble'),
  fHoleContours: fHoleContours('treble'),
  left: {
    mirror: [null, 'Whether the bass side\'s f-hole takes its values from `fHoles` and `fHoleContours`. The ones here are kept but not read while it is on.'],
    fHoles: fHoles('bass'),
    fHoleContours: fHoleContours('bass'),
  },
  arching: {
    ribHeightLower: ['mm', 'The ribs\' height at the lower bout.'],
    ribHeightUpper: ['mm', 'The ribs\' height at the upper block.'],
    top: PLATE_ARCH,
    back: PLATE_ARCH,
  },
  graduation: {
    lining: ['mm', 'The linings\' thickness, in from the ribs.'],
    liningHeight: ['mm', 'How far a lining stands up the rib from its plate.'],
    edgeInset: ['mm', 'The flat left for gluing, in past the linings and the blocks.'],
    blockMargin: ['mm', 'How far the gouge is held off the neck and end blocks. Negative trims the blocks back.'],
    top: READINGS,
    back: READINGS,
  },
  bassBar: {
    length: ['mm', 'The bar\'s length. Its middle sits halfway up the body.'],
    width: ['mm', 'The bar\'s width, side to side.'],
    xOffset: ['mm', 'How far the bar\'s middle, halfway up the body, stands from the centre joint. Negative is the bass side. A tilted bar crosses the bridge line somewhere else, and `cremona inspect` says where.'],
    angle: ['°', 'The bar\'s tilt. `90` runs along the joint, and less leans the upper end toward the treble side.'],
    points: { each: {
      t: ['%', 'Where the point sits along the bar, from its lower end.'],
      h: ['mm', 'The bar\'s height there, down from the inside of the top.'],
      mirror: [null, 'Whether the point is repeated the same distance from the other end.'],
    } },
  },
  wood: {
    top: wood('top is'),
    bassBar: wood('bass bar is'),
    back: wood('back is'),
    ribs: wood('ribs are'),
    linings: wood('linings are'),
    blocks: wood('blocks are'),
    neck: wood('neck is'),
    fingerboard: wood('fingerboard is'),
    soundPost: wood('sound post is'),
    own: { each: {
      id: [null, 'The number a part names this wood by.'],
      name: [null, 'What you call this wood.'],
      preset: [null, 'The preset this wood was copied from, one of the names `wood.top` takes.'],
      density: ['kg/m³', 'The wood\'s density.'],
      stiffness: ['GPa', 'Its stiffness along the grain, across it and through it, in that order. `null` where `speed` is given instead.'],
      speed: ['m/s', 'The speed of sound along the grain, across it and through it, in that order. `null` where `stiffness` is given instead.'],
      shear: ['GPa', 'Its shear stiffness: along–across, along–through and across–through, in that order.'],
      poisson: [null, 'Its Poisson ratios, in the order of `shear`.'],
    } },
  },
  neck: {
    length: ['mm', 'The neck\'s length along the fingerboard\'s plane, from the floor of the mortise to the nut.'],
    angle: ['°', 'How far the fingerboard\'s plane tilts back from the line of the body.'],
    upperThickness: ['mm', 'The neck\'s thickness at the nut, without the fingerboard.'],
    lowerThickness: ['mm', 'The neck\'s thickness at the heel, without the fingerboard.'],
    topWidth: ['mm', 'The neck\'s width at the nut.'],
    rootWidth: ['mm', 'The neck\'s width at the floor of the mortise.'],
    heelRadius: ['mm', 'The radius of the hollow curve from the neck\'s back into the heel.'],
    heelAngle: ['°', 'The slope of the heel\'s foot off the button\'s tip, up from level. At the neck\'s own angle the foot is square to the neck.'],
    mortiseDepth: ['mm', 'How deep the neck is set into the body, from the ribs\' outer face.'],
    overstand: ['mm', 'How far the fingerboard\'s plane stands above the top\'s edge where the neck leaves the body.'],
    nutHeight: ['mm', 'The nut\'s height along the neck.'],
    nutWidth: ['mm', 'The nut\'s width across the neck.'],
  },
  scroll: {
    style: [null, 'The method the volute is drawn by.'],
    eye: {
      x: ['mm', 'The eye\'s centre from the neck\'s front at the nut. Negative is toward the back. Solved, not read, while `scroll.fitToNeck` is on.'],
      y: ['mm', 'The eye\'s centre, up from the nut along the neck.'],
      r: ['mm', 'The eye\'s radius.'],
    },
    fitToNeck: [null, 'Whether the volute is placed so that its front is flush with the neck\'s front.'],
    pitch: ['mm', 'How far the spiral grows with each turn. Read when the style is `archimedean`.'],
    seedLength: ['mm', 'The length the spiral is set out from. Read when the style is `kelly`.'],
    arcRadii: ['mm', 'The spiral\'s radius at each quarter turn, from the eye out. Read when the style is `fourPoint`.'],
    B0R: ['mm', 'The radius of B0, the first arc over the head, running on from the spiral.'],
    B0Sweep: ['°', 'How far B0 turns.'],
    B1R: ['mm', 'The radius of B1, the second arc over the head.'],
    B1Sweep: ['°', 'How far B1 turns.'],
    B2R: ['mm', 'The radius of B2, the third arc, down the back of the head.'],
    B2Sweep: ['°', 'How far B2 turns.'],
    B3Length: ['mm', 'The length of B3, the straight down the pegbox\'s back.'],
    B4R: ['mm', 'The radius of B4, the arc from that straight round to the duck tail, where the pegbox\'s back dives into the neck.'],
    hang: ['mm', 'How far the duck tail drops below the nut\'s lower edge.'],
    B5Angle: ['°', 'The slope of B5, the line from the duck tail in to the neck, rising toward the neck\'s back. `0` is square to the neck.'],
    B6R: ['mm', 'The radius of B6, the nape, the arc joining that line to the neck\'s back.'],
    F0Length: ['mm', 'The length of F0, the flat up the pegbox\'s front from the nut.'],
    F1R: ['mm', 'The radius of F1, the front\'s arc above the flat.'],
    F1Sweep: ['°', 'How far F1 turns.'],
    F2Length: ['mm', 'The length of F2, the front\'s straight above that arc.'],
    F3R: ['mm', 'The radius of F3, the arc from that straight up into the spiral.'],
    widths: {
      hip: ['mm', 'The pegbox\'s width at its widest beside the nut.'],
      throat: ['mm', 'The front\'s width at the foot of its straight, F2.'],
      duckTail: ['mm', 'The diameter of the duck tail\'s round.'],
      foot: ['mm', 'The back\'s width at the top of the duck tail\'s round.'],
      poll: ['mm', 'The width at the back of the head, at its furthest reach.'],
      crown: ['mm', 'The width at the top of the head.'],
      turn1Bottom: ['mm', 'The width at the bottom of the first turn.'],
      turn2Top: ['mm', 'The width at the top of the second turn.'],
      turn2Bottom: ['mm', 'The width at the bottom of the second turn.'],
      eye: ['mm', 'The width across the eyes, the scroll\'s widest.'],
    },
    hipHeight: ['mm', 'How far above the nut\'s top the hips are. `0` leaves them out.'],
    duckTailStraight: ['mm', 'How far the duck tail\'s sides run on straight above its round. `0` for none.'],
    wall: ['mm', 'The wood left round the pegbox\'s hollow.'],
  },
  stringSetup: {
    bodyStop: ['mm', 'How far the bridge stands down the body from its neck end. `cremona inspect` gives it up from the lower end.'],
    bridgeHeight: ['mm', 'The bridge\'s height, from the arch under its feet to the strings.'],
    bridgeWidth: ['mm', 'The bridge\'s width across its feet, outer edge to outer edge. It stands centred on the joint.'],
    nutThickness: ['mm', 'How far the nut stands above the neck\'s front.'],
    fingerboardLength: ['mm', 'The fingerboard\'s length, from the nut.'],
    fingerboardThickness: ['mm', 'The fingerboard\'s thickness at its edges.'],
    fingerboardNutRadius: ['mm', 'The radius of the fingerboard\'s crown at the nut.'],
    fingerboardEndRadius: ['mm', 'The radius of the fingerboard\'s crown at its far end.'],
    scoopAt: ['mm', 'How far from the nut the fingerboard\'s scoop is deepest.'],
    scoopBass: ['mm', 'The scoop\'s depth at the bass edge.'],
    scoopTreble: ['mm', 'The scoop\'s depth at the treble edge.'],
    soundPostOffset: {
      x: ['mm', 'The sound post\'s centre from the outer edge of the bridge\'s treble foot, across the body. Negative is in toward the joint.'],
      y: ['mm', 'The sound post\'s centre from the bridge line, along the body. Negative is toward the tailpiece.'],
    },
    soundPostDiameter: ['mm', 'The sound post\'s diameter.'],
  },
  mould: {
    neckBlock: block('neck block'),
    upperCornerBlock: cornerBlock('upper corner block', 'Negative'),
    lowerCornerBlock: cornerBlock('lower corner block', 'Positive'),
    endBlock: block('end block'),
    bitDiameter: ['mm', 'The router bit\'s diameter. The blocks\' notches are relieved to suit it, and `0` leaves the reliefs out.'],
    clampBox: [null, 'The cutouts that let a clamp reach the blocks.'],
    windowInset: ['mm', 'How far in from the rib outline the clamp windows stand.'],
    alignmentHoles: [null, 'Whether two alignment holes are cut on the centre line.'],
  },
};

// the line for a param, or for each one inside a group. An index names an item, and every item of an
// array shares its lines, so `bassBar.points[0].t` and `bassBar.points[].t` read alike
export function readParamHelp(typed: string): ParamHelp[] {
  let path = readPath(typed);
  let keys = parsePath(path.replace(/\[\]/g, '')).filter(k => typeof k === 'string');
  let at: any = LINES;
  for (let key of keys) {
    if (Object.hasOwn(at, 'each')) at = at.each;
    if (Array.isArray(at) || !Object.hasOwn(at, key)) throw new CliError('noHelp', { asked: typed });
    at = at[key];
  }
  return listLines(at, path);
}

function listLines(at: any, path: string): ParamHelp[] {
  if (Array.isArray(at)) return [{ path, unit: at[0], means: at[1] }];
  if (Object.hasOwn(at, 'each')) return listLines(at.each, /\]$/.test(path) ? path : `${path}[]`);
  return Object.entries(at).flatMap(([key, inner]) => listLines(inner, `${path}.${key}`));
}
