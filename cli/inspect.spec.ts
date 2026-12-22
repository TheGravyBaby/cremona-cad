// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { loadDesign } from './design';
import { inspectUnweighed } from './inspect';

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
