// @vitest-environment node
import { moveFhole } from '../src/app/recipes/violin-family/panels/fhole-placement-panel/fhole-placement-panel';
import { setMirrored } from '../src/app/recipes/violin-family/violin-family-sides';
import { describe, expect, it } from 'vitest';
import { liningMissesBlock } from '../src/app/docs/messages';
import { loadDesign } from './design';
import { checkDesign, HeldChecks, inspectDesign, inspectUnweighed, STAGES } from './inspect';

const blank = () => loadDesign('blank').params;
const read = (p: ReturnType<typeof blank>) => inspectUnweighed(p).readouts.positions;

describe('where the parts on the top stand', () => {
  it('has the post its offset from the treble foot', () => {
    const p = blank();
    const { bridge, soundPost } = read(p);
    expect(bridge!.trebleEdge - bridge!.bassEdge).toBeCloseTo(p.stringSetup!.bridgeWidth, 1);
    expect(soundPost!.x - bridge!.trebleEdge).toBeCloseTo(p.stringSetup!.soundPostOffset.x, 1);
    expect(soundPost!.y - bridge!.y).toBeCloseTo(p.stringSetup!.soundPostOffset.y, 1);
  });

  it('moves the bar and its clearance together, and follows its tilt to the bridge line', () => {
    const p = blank();
    const was = read(p).bassBar!;
    p.bassBar!.xOffset -= 2;
    const moved = read(p).bassBar!;
    expect(moved.atBridge!.bassEdge).toBeCloseTo(was.atBridge!.bassEdge - 2, 1);
    expect(moved.fHoleClearance!.bass).toBeLessThan(was.fHoleClearance!.bass);
    expect(moved.fHoleClearance!.treble).toBeGreaterThan(was.fHoleClearance!.treble);

    p.bassBar!.angle = 88;
    const { bridge, bassBar } = read(p);
    const middle = (bassBar!.atBridge!.bassEdge + bassBar!.atBridge!.trebleEdge) / 2;
    expect(bassBar!.upperEnd.x).toBeGreaterThan(bassBar!.lowerEnd.x);
    const along = (bridge!.y - bassBar!.lowerEnd.y) / (bassBar!.upperEnd.y - bassBar!.lowerEnd.y);
    expect(middle).toBeCloseTo(bassBar!.lowerEnd.x + along * (bassBar!.upperEnd.x - bassBar!.lowerEnd.x), 1);
  });

  it('runs below zero exactly when the bar is refused for crowding a hole', () => {
    const p = blank();
    p.bassBar!.xOffset -= read(p).bassBar!.fHoleClearance!.bass + 1;
    const { failures, readouts } = inspectUnweighed(p);
    expect(readouts.positions.bassBar!.fHoleClearance!.bass).toBeLessThan(0);
    expect(failures.map(f => f.stage)).toContain('bassBar');
  });

  it('leaves out what does not draw or was never drafted', () => {
    const p = blank();
    p.stringSetup!.bodyStop = -1;
    expect(read(p)).toMatchObject({ bridge: null, soundPost: null, bassBar: { atBridge: null } });
    delete p.stringSetup;
    delete p.bassBar;
    expect(read(p)).toEqual({ bridge: null, soundPost: null, bassBar: null });
  });
});

describe('the failures held between commands', () => {
  // a viol neck, tied circles and splines read down other branches; a broken outline stops them early
  const VARIANTS: Record<string, (p: ReturnType<typeof blank>) => void> = {
    blank: () => {},
    viol: p => {
      p.bouts!.useViolNeck = p.bouts!.useKellyC0 = p.corners!.useViolCornerUC = true;
      p.bouts!.viol = { width: 40, V0R: 30, joinTurn: 20, V0Sweep: 30 };
      p.plateContour!.neckPurflingRadius = 40;
      p.scroll!.fitToNeck = false;
    },
    spline: p => {
      for (const side of ['top', 'back'] as const) p.arching![side].long.type = p.arching![side].cross.type = 'spline';
    },
    broken: p => { p.corners!.U3R = 2; },
    split: p => {
      setMirrored(p, false);
    },
  };

  it('know every group of params their stage reads', () => {
    for (const [name, vary] of Object.entries(VARIANTS)) {
      const from = blank();
      vary(from);
      for (const [stage, , solve, reads] of STAGES) {
        const seen = new Set<string>();
        const watched = {} as ReturnType<typeof blank>;
        for (const [group, value] of Object.entries(from)) {
          Object.defineProperty(watched, group, {
            enumerable: true,
            // updateSolved reads every group, only to see which have moved, and leftSide copies them all
            get: () => {
              let reader = new Error().stack!.split('\n')[2];
              if (!reader.includes('updateSolved') && !(reader.includes('leftSide') && group !== 'left')) seen.add(group);
              return value;
            },
          });
        }
        solve(watched);
        expect(seen.size, stage).toBeGreaterThan(0);
        expect([...seen].filter(group => !(reads as string[]).includes(group)), `${name}: ${stage}`).toEqual([]);
      }
    }
  }, 60000);

  it('name the side of an f-hole that fails on the left alone', () => {
    const p = blank();
    setMirrored(p, false);
    p.left!.fHoleContours!.U2R = NaN;
    const { stages, failures } = inspectDesign(p);
    expect(stages['fHoleContours'].solves).toBe(false);
    const own = failures.filter(f => f.stage === 'fHoleContours');
    expect(own.length).toBeGreaterThan(0);
    for (const f of own) expect(f.message).toMatch(/^On the left side: /);
  });

  it('catch an f-hole moved off the body, and say which', () => {
    const p = blank();
    moveFhole(p, 'left', { x: -p.body.width, y: 0, turn: 0 });
    const own = inspectUnweighed(p).failures.filter(f => f.stage === 'fHolePlacement');
    expect(own).toHaveLength(1);
    expect(own[0].message).toMatch(/^On the left side: /);
  });

  it('report a kink in the long arch, which still draws, as leaving nothing unsolved', () => {
    const p = blank();
    p.arching!.top.long.type = 'spline';
    p.arching!.top.long.points = [{ t: 99, z: -1.9, mirror: false }];
    const own = inspectUnweighed(p).failures.filter(f => f.stage === 'longArching');
    expect(own).toHaveLength(1);
    expect(own[0].unsolved).toEqual([]);
  });

  it('report a nut below the board\'s crown, which still draws, as leaving nothing unsolved', () => {
    const p = blank();
    p.stringSetup!.nutThickness = p.stringSetup!.fingerboardThickness;
    const own = inspectUnweighed(p).failures.filter(f => f.stage === 'stringSetup');
    expect(own).toHaveLength(1);
    expect(own[0].unsolved).toEqual([]);
  });

  it('report corner blocks left square, which still draw, once and as leaving nothing unsolved', () => {
    const p = blank();
    p.graduation!.lining = Math.max(p.mould!.upperCornerBlock.width, p.mould!.lowerCornerBlock.width);
    const own = inspectUnweighed(p).failures.filter(f => f.stage === 'graduation' && f.message === liningMissesBlock());
    expect(own).toHaveLength(1);
    expect(own[0].unsolved).toEqual([]);
  });

  it('answer as a full solve does, through edits early and late, a break and its repair', () => {
    const held: HeldChecks = {};
    const p = blank();
    const { U3R } = p.corners!;
    const edits: (() => void)[] = [
      () => {},
      () => { p.neck!.length = -1; },
      () => { p.corners!.U3R = 2; },
      () => { p.bassBar!.xOffset = -40; },
      () => { p.corners!.U3R = U3R; },
    ];
    for (const edit of edits) {
      edit();
      const fresh = () => JSON.parse(JSON.stringify(p)) as typeof p;
      expect(checkDesign(fresh(), held)).toEqual(inspectUnweighed(fresh()).failures);
    }
  }, 60000);

  it('leave a stage no change has reached unsolved', () => {
    const held: HeldChecks = {};
    const p = blank();
    checkDesign(p, held);
    const after = () => {
      const had = new Set(Object.keys(held));
      checkDesign(p, held);
      return Object.keys(held).filter(k => !had.has(k)).map(k => k.split(' ')[0]);
    };
    expect(after()).toEqual([]);
    p.stringSetup!.bridgeHeight += 1;
    expect(after()).toEqual(['stringSetup', 'readouts']);
    p.bouts!.UBW += 1;
    expect(after()).toContain('bassBar');
  }, 60000);
});
