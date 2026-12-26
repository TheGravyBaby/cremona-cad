// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const temp = () => mkdtempSync(join(tmpdir(), 'cremona-cli-'));

describe('a design read with changes', () => {
  const root = temp();
  const out = temp();
  const cli = (...argv: string[]) => {
    const r = spawnSync(process.execPath, [join(__dirname, 'cremona.mjs'), ...argv], { cwd: out, env: { ...process.env, CREMONA_OUT: root, NO_COLOR: '1' }, encoding: 'utf8' });
    return { status: r.status, reply: JSON.parse(r.stdout) };
  };
  const held = () => readFileSync(join(root, 'workspaces/fiddle/working.json'), 'utf8');
  const sidecar = (name: string) => JSON.parse(readFileSync(join(out, `${name}.json`), 'utf8'));

  it('gives the files `set` would, records the change, and leaves the workspace alone', () => {
    cli('new', 'fiddle', 'blank');
    cli('set', 'bassBar.width=6');
    const before = held();
    const change = 'bassBar.xOffset=-12';
    const varied = cli('mesh', 'top', '--step', '8', '--with', change, '--name', 'varied');
    expect(varied).toMatchObject({ status: 0, reply: { with: [{ path: 'bassBar.xOffset', to: -12 }] } });
    expect(held()).toEqual(before);

    cli('set', change);
    cli('mesh', 'top', '--step', '8', '--name', 'set');
    expect(readFileSync(join(out, 'varied.inp'), 'utf8')).toBe(readFileSync(join(out, 'set.inp'), 'utf8'));
    expect(sidecar('varied')).toMatchObject({ with: varied.reply.with, paramsHash: sidecar('set').paramsHash, diff: sidecar('set').diff });
    expect(sidecar('varied').diff.map((c: { path: string }) => c.path).sort()).toEqual(['bassBar.width', 'bassBar.xOffset']);
    expect(sidecar('set')).not.toHaveProperty('with');
  }, 90000);

  it('writes nothing when the change breaks a stage, even one the file does not draw', () => {
    const files = readdirSync(out);
    // the bar runs into the f-hole, and the top's sheet has no bar on it
    const broken = cli('export', 'topPlate', '-d', 'blank', '--with', 'bassBar.xOffset=-40', '--name', 'broken');
    expect(broken).toMatchObject({ status: 1, reply: { files: null } });
    expect(broken.reply.failures.map((f: { stage: string }) => f.stage)).toContain('bassBar');
    expect(readdirSync(out)).toEqual(files);

    const seen = cli('inspect', '-d', 'blank', '--with', 'bassBar.xOffset=-40');
    expect(seen.status).toBe(1);
    expect(seen.reply.raised).toEqual(broken.reply.raised);
    expect(seen.reply.readouts.positions.bassBar.fHoleClearance.bass).toBeLessThan(0);
  }, 90000);

  it('writes an arch with a kink, which still draws, and says it was raised', () => {
    const kinked = cli('export', 'topPlate', '-d', 'blank', '--with', 'arching.top.cross.d=100', 'arching.top.cross.pct=100', '--name', 'kinked');
    expect(kinked.status).toBe(0);
    expect(kinked.reply.raised.map((f: { stage: string }) => f.stage)).toEqual(['crossArching']);
    expect(readdirSync(out).some(file => file.startsWith('kinked'))).toBe(true);
  }, 90000);

  it('refuses what `set` refuses, and a command that would ignore it', () => {
    const code = (...argv: string[]) => {
      const { status, reply } = cli(...argv);
      expect(status, argv.join(' ')).toBe(2);
      return reply.error;
    };
    expect(code('inspect', '-d', 'blank', '--with', 'bassBar.xOffset=far')).toBe('typeChange');
    expect(code('inspect', '-d', 'blank', '--with', 'bassBar.frob=1')).toBe('noSuchPath');
    expect(code('inspect', '-d', 'blank', '--with', 'bassBar')).toBe('badAssignment');
    expect(code('inspect', '-d', 'blank', '--with', 'arching.top.cross={}')).toBe('breaksDesign');
    expect(code('get', 'bassBar', '-d', 'blank', '--with', 'bassBar.width=6')).toBe('withNotTaken');
    expect(existsSync(join(out, 'broken-topPlate.svg'))).toBe(false);
  }, 90000);
});
