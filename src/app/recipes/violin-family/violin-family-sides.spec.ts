// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { pathsBounds } from '../../helpers/math/pathMath';
import { TURN } from '../../helpers/math/simpleGeometry';
import { isMirrored, leftSide, setMirrored } from './violin-family-sides';
import { MainBoutsPanel } from './panels/main-bouts-panel/main-bouts-panel';
import { CornersPanel } from './panels/corners-panel/corners-panel';
import { PlateContourPanel } from './panels/plate-contour-panel/plate-contour-panel';
import { FlutingPanel } from './panels/fluting-panel/fluting-panel';
import { LongArchingPanel } from './panels/long-arching-panel/long-arching-panel';
import { MouldPanel } from './panels/mould-panel/mould-panel';
import { FHolePlacementPanel } from './panels/fhole-placement-panel/fhole-placement-panel';
import { defineFholePaths, FHoleContoursPanel } from './panels/fhole-contours-panel/fhole-contours-panel';
import { GraduationPanel, solvedGraduation } from './panels/graduation-panel/graduation-panel';
import { BassBarPanel, calcFholeClearances } from './panels/bassbar-panel/bassbar-panel';
import { ViolinFamilyParams } from './violin-family-types';
import { DEFAULT_VIOLIN_FAMILY_PARAMS } from './violin-family-seed';

const seeded = (): ViolinFamilyParams => {
  const p: ViolinFamilyParams = JSON.parse(JSON.stringify(DEFAULT_VIOLIN_FAMILY_PARAMS));
  for (const panel of [
    MainBoutsPanel, CornersPanel, MouldPanel, PlateContourPanel, FlutingPanel, LongArchingPanel, FHolePlacementPanel, FHoleContoursPanel, GraduationPanel, BassBarPanel,
  ]) panel.seed(p);
  return p;
};

// the left hole moved whole, as a template laid somewhat higher and further out would be
const SHIFT = { x: 1.5, y: 2 };
const shiftLeft = (p: ViolinFamilyParams): void => {
  setMirrored(p, false);
  const f = p.left!.fHoles!;
  for (const at of [f.UEye, f.LEye, f.stem.center]) {
    at.x -= SHIFT.x;
    at.y += SHIFT.y;
  }
};

const boxes = (p: ViolinFamilyParams) => {
  const { left, right } = defineFholePaths(p);
  return { left: pathsBounds([left!]), right: pathsBounds([right!]) };
};

describe('the left side', () => {
  it('is the params themselves until the sides are split, and again once it is mirrored', () => {
    const p = seeded();
    expect(isMirrored(p)).toBe(true);
    expect(leftSide(p)).toBe(p);
    setMirrored(p, false);
    expect(leftSide(p)).not.toBe(p);
    setMirrored(p, true);
    expect(leftSide(p)).toBe(p);
  });

  it('starts as a copy of the right, so splitting moves nothing', () => {
    const p = seeded();
    const before = defineFholePaths(p);
    setMirrored(p, false);
    expect(defineFholePaths(p)).toEqual(before);
  });

  it('is typed where it stands on the drawing, and handed to a solver as the right is', () => {
    const p = seeded();
    setMirrored(p, false);
    const f = p.fHoles!, own = p.left!.fHoles!;
    expect([own.UEye.x, own.LEye.x, own.stem.center.x]).toEqual([-f.UEye.x, -f.LEye.x, -f.stem.center.x]);
    const k = p.fHoleContours!, ownK = p.left!.fHoleContours!;
    for (const [left, right] of [
      [own.stem.angle, f.stem.angle], [ownK.U1End, k.U1End], [ownK.L1End, k.L1End], [ownK.UCut.angleOnEye, k.UCut.angleOnEye],
      [ownK.LCut.angleOnEye, k.LCut.angleOnEye], [ownK.UCut.slope, k.UCut.slope], [ownK.LCut.slope, k.LCut.slope],
    ]) {
      // a mirrored bearing points as far back across the body, and as far up it
      expect(Math.cos(left * TURN.degree)).toBeCloseTo(-Math.cos(right * TURN.degree), 9);
      expect(Math.sin(left * TURN.degree)).toBeCloseTo(Math.sin(right * TURN.degree), 9);
    }
    for (const key of ['U1R', 'U2Sweep', 'U3Angle', 'L2Sweep', 'L3Angle', 'stemArcR'] as const) expect(ownK[key]).toBe(k[key]);
    expect(leftSide(p).fHoles).toMatchObject(f);
    expect(leftSide(p).fHoleContours).toMatchObject(k);
  });

  it('keeps a cleared field cleared, so its hole is reported rather than drawn off another value', () => {
    const p = seeded();
    setMirrored(p, false);
    p.left!.fHoleContours!.UCut.slope = null as unknown as number;
    expect(leftSide(p).fHoleContours!.UCut.slope).toBe(null);
    expect(defineFholePaths(p).left).toBe(null);
    expect(defineFholePaths(p).right).not.toBe(null);
  });

  it('keeps each side\'s edits to itself, and the left\'s through a mirror and a save', () => {
    let p = seeded();
    const { r } = p.fHoles!.UEye;
    setMirrored(p, false);
    p.left!.fHoles!.UEye.r = r + 1;
    expect(p.fHoles!.UEye.r).toBe(r);
    p.fHoles!.UEye.r = r + 2;
    expect(leftSide(p).fHoles!.UEye.r).toBe(r + 1);

    setMirrored(p, true);
    expect(leftSide(p).fHoles!.UEye.r).toBe(r + 2);
    p = JSON.parse(JSON.stringify(p));
    setMirrored(p, false);
    expect(leftSide(p).fHoles!.UEye.r).toBe(r + 1);
  });

  it('moves a hole with its outline carried whole, its contours its own from the same split', () => {
    const p = seeded();
    const before = boxes(p);
    shiftLeft(p);
    const after = boxes(p);
    expect(after.right).toEqual(before.right);
    expect(after.left.minX).toBeCloseTo(before.left.minX - SHIFT.x, 6);
    expect(after.left.minY).toBeCloseTo(before.left.minY + SHIFT.y, 6);
    expect(after.left.width).toBeCloseTo(before.left.width, 6);
    expect(after.left.height).toBeCloseTo(before.left.height, 6);

    p.fHoleContours!.U3R += 1;
    expect(boxes(p).left).toEqual(after.left);
  });

  it('reaches the graduation\'s holes though they are held, and the bar\'s bass clearance alone', () => {
    const p = seeded();
    const [treble, bass] = solvedGraduation(p)!.holes;
    const [bassGap, trebleGap] = calcFholeClearances(p).map(c => c.clearance);
    shiftLeft(p);
    const [trebleAfter, bassAfter] = solvedGraduation(p)!.holes;
    expect(trebleAfter).toEqual(treble);
    expect(Math.min(...bassAfter.map(q => q.x))).toBeCloseTo(Math.min(...bass.map(q => q.x)) - SHIFT.x, 6);
    const [bassGapAfter, trebleGapAfter] = calcFholeClearances(p).map(c => c.clearance);
    expect(trebleGapAfter).toBe(trebleGap);
    expect(bassGapAfter).toBeGreaterThan(bassGap);
  });
});

describe('contours drafted after the sides were split', () => {
  it('are given to the left as well, on its own placement', () => {
    const p = seeded();
    const drafted = p.fHoleContours;
    delete p.fHoleContours;
    shiftLeft(p);
    expect(p.left!.fHoleContours).toBeUndefined();
    FHoleContoursPanel.seed(p);
    expect(p.fHoleContours).toEqual(drafted);
    expect(leftSide(p).fHoleContours).toEqual(drafted);
    expect(defineFholePaths(p).left).not.toBe(null);
  });
});

describe('a panel that takes sides', () => {
  const open = () => {
    const panel = new FHolePlacementPanel();
    panel.params = seeded();
    panel.flags = {} as FHolePlacementPanel['flags'];
    let edits = 0;
    panel.edit.subscribe(() => edits++);
    return { panel, edits: () => edits };
  };

  it('counts splitting and mirroring as edits, and turning from side to side as a view', () => {
    const { panel, edits } = open();
    expect(panel.sideMode).toBe('mirror');
    panel.pickSide('left');
    expect(edits()).toBe(1);
    expect(panel.sideFields).toBe(panel.params.left!.fHoles);
    panel.pickSide('right');
    expect(edits()).toBe(1);
    expect(panel.sideFields).toBe(panel.params.fHoles);
    panel.pickSide('mirror');
    expect(edits()).toBe(2);
  });

  it('reads the picker off the params, so an undo turns it back', () => {
    const { panel } = open();
    const before = JSON.stringify(panel.params);
    panel.pickSide('left');
    panel.params = JSON.parse(before);
    expect(panel.sideMode).toBe('mirror');
  });

  it('splits and mirrors the f-hole panels together', () => {
    const { panel } = open();
    const contours = new FHoleContoursPanel();
    contours.params = panel.params;
    contours.drawCanvas = () => {};
    panel.pickSide('left');
    contours.ngOnInit();
    expect(contours.sideMode).not.toBe('mirror');
    expect(panel.params.left!.fHoleContours).toBeDefined();
    contours.pickSide('mirror');
    expect(panel.sideMode).toBe('mirror');
  });

  it('reads the side on show', () => {
    const { panel } = open();
    panel.pickSide('left');
    const span = panel.ratios.EyeSpantoWaist!;
    panel.params.left!.fHoles!.UEye.y += 5;
    panel.drawCanvas();
    expect(panel.ratios.EyeSpantoWaist).toBeGreaterThan(span);
    panel.pickSide('right');
    expect(panel.ratios.EyeSpantoWaist).toBe(span);
  });
});
