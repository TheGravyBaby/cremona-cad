// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { CliError, loadDesign, parsePath, valueAtPath } from './design';
import { inspectDesign } from './inspect';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('param paths', () => {
  it('reads dotted keys and indices', () => {
    expect(parsePath('arching.top.cross.stations[1].d')).toEqual(['arching', 'top', 'cross', 'stations', 1, 'd']);
    expect(parsePath('wood.own[0].stiffness[2]')).toEqual(['wood', 'own', 0, 'stiffness', 2]);
  });

  it('refuses a malformed path', () => {
    expect(() => parsePath('arching..top')).toThrow(CliError);
    expect(() => parsePath('stations[x]')).toThrow(CliError);
  });

  it('names the first missing key of a path that does not exist', () => {
    const p = loadDesign('blank').params;
    try {
      valueAtPath(p, 'arching.top.nothing.here');
      expect.unreachable();
    } catch (e) {
      expect((e as CliError).detail['missing']).toBe('arching.top.nothing');
    }
    expect(() => valueAtPath(p, 'arching.top.cross.stations[999]')).toThrow(CliError);
  });

  it('reads back what is there', () => {
    const p = loadDesign('blank').params;
    expect(valueAtPath(p, 'arching.top.long.height')).toBe(p.arching!.top.long.height);
    expect(valueAtPath(p, 'body')).toBe(p.body);
  });
});

describe('designs', () => {
  it('seeds the blank in bench order so that every stage solves', () => {
    const { stages, failures } = inspectDesign(loadDesign('blank').params);
    expect(failures).toEqual([]);
    for (const s of Object.values(stages)) expect(s).toMatchObject({ seeded: true, solves: true });
  });

  it('reads a saved file back as the design it was', () => {
    const d = loadDesign('blank');
    const file = join(mkdtempSync(join(tmpdir(), 'cremona-cli-')), 'design.json');
    writeFileSync(file, JSON.stringify(d));
    const back = loadDesign(file);
    expect(back.params).toEqual(d.params);
    expect(inspectDesign(back.params)).toEqual(inspectDesign(d.params));
  });

  it('refuses a file that is not a design', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'cremona-cli-')), 'other.json');
    writeFileSync(file, JSON.stringify({ hello: 'world' }));
    expect(() => loadDesign(file)).toThrow(CliError);
  });
});
