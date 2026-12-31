import { NeckParams, StringSetupParams, ViolinFamilyParams } from './violin-family-types';

// What the Violin Family recipe is drawn from before the user types anything: the ratios one
// instrument is drawn from, the trade's standards by size class, and the default file they seed.

// what a drafted outline reads as, named <thing>to<datum>. The radius ratios are taken against the
// bout's inner width (the width less the inset both sides), as the Ceruti recipe always measured
// them, so the two compare; the two join radii, U0 and L0, against the body's height. Stamped on the file for study; nothing reads them back
export interface ViolinFamilyRatios {
  HtoW: number;
  UBtoLB: number;
  U0toH: number;
  U1toUBW: number;
  LBtoH: number;
  L0toH: number;
  L1toLBW: number;
  U2toUBW: number;
  U3toLBW: number;
  U31toLBW: number;
  L2toLBW: number;
  L3toLBW: number;
  L31toLBW: number;
  UCYtoH: number;
  LCYtoH: number;
  CBWtoLBW: number;
  C0toLBW: number;
  C2toLBW: number;
  C21toLBW: number;
  C1toLBW: number;
  C11toLBW: number;
  BWtoLBW: number;
  BHtoBW: number;
}

// the f-holes' proportions, named the same way. The lower eye is drawn from the body's width and
// everything after it from an eye: the placement guides (the lower eye in from the lower corner;
// the upper eye where a circle about the lower eye, through the waist, meets one about the waist),
// the rises, the stem's seat in the frame the eyes and rises carve out, and each cut's length
// against its eye. The contours describe how smooth the curve is: the stem arc is the largest,
// set against the eye span (the hole's own length), and every shoulder, arm and wing is a
// fraction of it. The stem arcs read as one radius, or their mean once set free
export interface FholeRatios {
  LEyetoW: number;
  UEyetoLEye: number;
  LEyeXtoLCX: number;
  LEyeYtoLCY: number;
  UEyeGuidetoWaist: number;
  EyeSpantoWaist: number;
  URisetoUEye: number;
  LRisetoLEye: number;
  StemXtoFrame: number;
  StemYtoFrame: number;
  StemWtoUEye: number;
  UCuttoUEye: number;
  LCuttoLEye: number;
  StoEyeSpan: number;
  U1toEyeSpan: number;
  U2toEyeSpan: number;
  U3toEyeSpan: number;
  L1toEyeSpan: number;
  L2toEyeSpan: number;
  L3toEyeSpan: number;
}

// the one instrument the app drafts from nothing: a height, and the ratios every outline value is
// drawn from it by. The base stage has no absolute number anywhere else
export const SEED_RATIOS: ViolinFamilyRatios & { height: number } = {
  height: 356,
  HtoW: 7 / 4,
  UBtoLB: 4 / 5,
  U0toH: 7 / 18,
  U1toUBW: 2 / 5,
  LBtoH: 4 / 7,
  L0toH: 5 / 6,
  L1toLBW: 1 / 3,
  U2toUBW: 3 / 5,
  U3toLBW: 1 / 8,
  U31toLBW: 1 / 16,
  L2toLBW: 1 / 2,
  L3toLBW: 1 / 8,
  L31toLBW: 1 / 16,
  UCYtoH: 23 / 36,
  LCYtoH: 5 / 12,
  CBWtoLBW: 8 / 15,
  C0toLBW: 1 / 2,
  C2toLBW: 1 / 12,
  C21toLBW: 1 / 16,
  C1toLBW: 1 / 8,
  C11toLBW: 1 / 16,
  BWtoLBW: 1 / 10,
  BHtoBW: 7 / 10,
};

// the f-holes drafted from nothing but the outline: keyed off the lower eye, itself a fraction of
// the width. One drawing rather than a corpus mean: a Stradivari-pattern hole drawn by hand on the
// seed outline (2026-10), with the Betts and the Ward as the check. The angles ride with the
// fractions because a radius says nothing without where its arc takes off and hands over: the
// bearing each shoulder ends on, the angle each wing meets its cut at, where each cut leaves its eye and the
// slope it leaves on, and the stem's lean, all in degrees
export const FHOLE_SEED_RATIOS: FholeRatios & {
  U1End: number; U3Angle: number; UCutAt: number; UCutSlope: number;
  L1End: number; L3Angle: number; LCutAt: number; LCutSlope: number;
  stemAngle: number;
} = {
  LEyetoW: 3 / 128,
  UEyetoLEye: 5 / 8,

  LEyeXtoLCX: 2 / 3, // these numbers do not really capture accurately how eyes were placed
  LEyeYtoLCY: 14.2 / 15, // they do work cosmetically though
  UEyeGuidetoWaist: 4.2 / 7,

  // a very simple scaler that sets the eye gap
  // what we really need is a better theory on eye placement
  // rather than a BS number I pulled out of a hat
  // but for now this produces good looking results
  // fake it till u make it baybee
  EyeSpantoWaist: 1, 
  URisetoUEye: 8 / 5,
  LRisetoLEye: 4 / 3,
  StemXtoFrame: 7 / 17,
  StemYtoFrame: 1 / 2, // this may conflic with standard stop lengths but come on ain't that beautiful?
  StemWtoUEye: 2,
  UCuttoUEye: 2,
  LCuttoLEye: 8 / 5,
  StoEyeSpan: 5 / 8,
  U1toEyeSpan: 1 / 7,
  U2toEyeSpan: 3 / 20,
  U3toEyeSpan: 1 / 4,
  L1toEyeSpan: 3 / 16,
  L2toEyeSpan: 7 / 30,
  L3toEyeSpan: 5 / 16,
  U1End: 90,
  U3Angle: 85,
  UCutAt: 70,
  UCutSlope: 45,
  L1End: 270,
  L3Angle: 100,
  LCutAt: 255,
  LCutSlope: -130,
  // mean 91.8°, sd 0.7° across a 6-instrument survey (2026-09), the tightest constant found in that pass
  stemAngle: 92,
};

// The trade's figures: what a shop holds fixed for an instrument's size because the hand and the
// string set it, not the drawing. They step by size class rather than scaling with the body, so
// each class is a row, by body height, and a seed takes its row's figures as they are. Millimetres
// and degrees. The neck stop is the trade's, plate edge to nut, which the neck seed turns into its
// length from the mortise floor; the string setup is the modern setup, the ribs are the caliper
// readings at the lower bout and the upper block, the edge is the plate's thickness at the edge
// and the blocks are the mould's. The rows are the 4/4 violin, the 16½" viola, the 4/4 cello and
// the 3/4 bass of the Woodsound setup chart, with the violin's bench figures from
// makingtheviolin.com; the thicknesses and widths the chart gives are kept where the seed outline
// had rounded them. The bridge is the stock blank: how thick it is at the feet and the top, its
// width across the feet seeded on the strings. The violin's is a stock blank's drawing, the cello's
// and the bass's the MENC size chart; the viola's feet are the trade's 50 mm, its thicknesses the
// violin's scaled to them. The soundpost is a bench rule of thumb, not a chart's: the usual post
// for the size, its centre a little inside the treble foot's and a few mm behind its back face
export interface BridgeBlank { footThickness: number; topThickness: number }

export interface FamilyStandards {
  family: 'violin' | 'viola' | 'cello' | 'bass';
  // body heights under this fall in the class
  below: number;
  overhang: number;
  rib: number;
  ribHeightLower: number;
  ribHeightUpper: number;
  edgeThickness: number;
  neckStop: number;
  neck: Omit<NeckParams, 'length' | 'heelAngle'>;
  strings: StringSetupParams;
  bridge: BridgeBlank;
  // the linings' thickness as glued, in from the ribs, and how far they stand up them
  lining: number;
  liningHeight: number;
  // the corner blocks' pad, height and width, and the neck and end blocks' height
  blocks: { pad: number; height: number; width: number; end: number };
}

export const FAMILY_STANDARDS: readonly FamilyStandards[] = [
  {
    family: 'violin', below: 400, overhang: 2.5, rib: 1, ribHeightLower: 32, ribHeightUpper: 30, edgeThickness: 3.5,
    neckStop: 130,
    neck: { angle: 7.5, upperThickness: 13, lowerThickness: 15, topWidth: 24, rootWidth: 33, heelRadius: 10, mortiseDepth: 6.5, overstand: 6.5, nutHeight: 6, nutWidth: 24 },
    strings: { bodyStop: 195, bridgeHeight: 33, bridgeWidth: 43, nutThickness: 7.5, fingerboardLength: 270, fingerboardThickness: 5, fingerboardNutRadius: 41, fingerboardEndRadius: 43, scoopAt: 135, scoopBass: 0.75, scoopTreble: 0.5, soundPostOffset: { x: -5, y: -8 }, soundPostDiameter: 6 },
    bridge: { footThickness: 5, topThickness: 2.3 },
    lining: 2, liningHeight: 7,
    blocks: { pad: 2.5, height: 20, width: 16, end: 20 },
  },
  {
    family: 'viola', below: 500, overhang: 3, rib: 1.2, ribHeightLower: 40, ribHeightUpper: 38, edgeThickness: 4,
    neckStop: 150,
    neck: { angle: 7.5, upperThickness: 14, lowerThickness: 15, topWidth: 25, rootWidth: 36, heelRadius: 11, mortiseDepth: 7, overstand: 9, nutHeight: 6.5, nutWidth: 25 },
    strings: { bodyStop: 225, bridgeHeight: 38, bridgeWidth: 50, nutThickness: 8, fingerboardLength: 305, fingerboardThickness: 5.5, fingerboardNutRadius: 37, fingerboardEndRadius: 39, scoopAt: 152.5, scoopBass: 1, scoopTreble: 0.75, soundPostOffset: { x: -6, y: -9 }, soundPostDiameter: 6.5 },
    bridge: { footThickness: 5 * 50 / 43, topThickness: 2.3 * 50 / 43 },
    lining: 2.5, liningHeight: 8,
    blocks: { pad: 4, height: 30, width: 24, end: 25 },
  },
  {
    family: 'cello', below: 800, overhang: 4, rib: 1.5, ribHeightLower: 120, ribHeightUpper: 116, edgeThickness: 6,
    neckStop: 280,
    neck: { angle: 7.5, upperThickness: 17, lowerThickness: 19, topWidth: 31, rootWidth: 46, heelRadius: 20, mortiseDepth: 10, overstand: 19, nutHeight: 9, nutWidth: 31 },
    strings: { bodyStop: 400, bridgeHeight: 90, bridgeWidth: 90, nutThickness: 11, fingerboardLength: 580, fingerboardThickness: 7.5, fingerboardNutRadius: 60, fingerboardEndRadius: 64, scoopAt: 290, scoopBass: 1.5, scoopTreble: 1, soundPostOffset: { x: -10, y: -15 }, soundPostDiameter: 11 },
    bridge: { footThickness: 11, topThickness: 2.6 },
    lining: 3.5, liningHeight: 14,
    blocks: { pad: 5, height: 40, width: 32, end: 45 },
  },
  {
    family: 'bass', below: Infinity, overhang: 6, rib: 2.5, ribHeightLower: 185, ribHeightUpper: 179, edgeThickness: 9,
    neckStop: 425,
    neck: { angle: 7.5, upperThickness: 22, lowerThickness: 30, topWidth: 42, rootWidth: 60, heelRadius: 30, mortiseDepth: 15, overstand: 25, nutHeight: 10, nutWidth: 42 },
    strings: { bodyStop: 610, bridgeHeight: 165, bridgeWidth: 150, nutThickness: 15, fingerboardLength: 850, fingerboardThickness: 10, fingerboardNutRadius: 92, fingerboardEndRadius: 98, scoopAt: 425, scoopBass: 2.5, scoopTreble: 1.5, soundPostOffset: { x: -15, y: -25 }, soundPostDiameter: 18 },
    bridge: { footThickness: 21, topThickness: 4.5 },
    lining: 5, liningHeight: 22,
    blocks: { pad: 8, height: 50, width: 40, end: 70 },
  },
];

export function familyStandards(bodyHeight: number): FamilyStandards {
  return FAMILY_STANDARDS.find(s => bodyHeight < s.below)!;
}

// the scroll drafted from nothing, one head in millimetres as read on a body `height` tall and
// scaled from there by the body's height, the eye to the quarter mm and the rest to the mm. Not
// ratios yet: there is no head to take them from
export const SCROLL_SEED = {
  height: 350,
  eyeRadius: 3.5,
  eyeHeight: 83,
  // about the Salviati's own opening, its front as far out
  pitchToEyeRadius: 1.9,
  B0R: 21, B0Sweep: 80,
  B1R: 28, B1Sweep: 85,
  B2R: 35, B2Sweep: 50,
  B3Length: 25,
  B4R: 35,
  B6R: 10,
  F1R: 60, F1Sweep: 45,
  F2Length: 18,
  F3R: 9,
  // placeholders about a Stradivari head, to be set from the scroll being copied: hips a little
  // proud of the nut, the first turn wide enough that the pegbox runs in under it out of sight,
  // and the duck tail's round the neck's width
  widths: { hip: 25, throat: 20, duckTail: 26, foot: 26, poll: 20, crown: 13, turn1Bottom: 26, turn2Top: 30, turn2Bottom: 34, eye: 41 },
  wall: 5,
};

export const DEFAULT_VIOLIN_FAMILY_PARAMS: ViolinFamilyParams = {
  body: {
    height: SEED_RATIOS.height,
    width: Math.round(SEED_RATIOS.height / SEED_RATIOS.HtoW),
    overhang: familyStandards(SEED_RATIOS.height).overhang,
    rib: familyStandards(SEED_RATIOS.height).rib,
  },
};
