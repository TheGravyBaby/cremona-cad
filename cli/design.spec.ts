// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { CliError, findTemplate, listStarts, loadDesign, openDesign, parsePath, readPath, seedDesign, valueAtPath } from './design';
import { inspectDesign } from './inspect';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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

  it('says what is there beside a missing key, at the top and inside a group', () => {
    const p = loadDesign('blank').params;
    const detail = (path: string) => {
      try {
        valueAtPath(p, path);
      } catch (e) {
        return (e as CliError).detail;
      }
      return null;
    };
    expect(detail('frob')).toMatchObject({ parent: '', holds: Object.keys(p) });
    expect(detail('bouts.frob')).toMatchObject({ parent: 'bouts', holds: Object.keys(p.bouts!) });
    expect(detail('body.width.frob')).toMatchObject({ parent: 'body.width', holds: [] });
  });

  it('may start with the name of any stage `inspect` lists', () => {
    const p = loadDesign('blank').params;
    for (const stage of Object.keys(inspectDesign(p).stages)) expect(() => valueAtPath(p, readPath(stage)), stage).not.toThrow();
    expect(readPath('mainBouts.UBW')).toBe('bouts.UBW');
    for (const own of ['bouts.UBW', 'arching.top', 'toString']) expect(readPath(own)).toBe(own);
  });

  it('reads back what is there', () => {
    const p = loadDesign('blank').params;
    expect(valueAtPath(p, 'arching.top.long.height')).toBe(p.arching!.top.long.height);
    expect(valueAtPath(p, 'body')).toBe(p.body);
  });
});

describe('the stages a file lacks', () => {
  // a file drafted as far as the scroll, its later stages never opened
  const partial = () => {
    const d = loadDesign('blank');
    for (const stage of ['graduation', 'bassBar', 'wood'] as const) delete d.params[stage];
    return d;
  };

  it('start at the defaults the blank gets, named, with every drafted stage left alone', () => {
    const d = partial();
    const drafted = structuredClone(d.params);
    expect(seedDesign(d).sort()).toEqual(['bassBar', 'graduation', 'wood']);
    expect(d.params).toEqual(loadDesign('blank').params);
    expect(d.params).toMatchObject(drafted);
    expect(seedDesign(d)).toEqual([]);
  });

  it('are left out where the stage they are placed off is missing', () => {
    const d = partial();
    delete (d.params as Partial<typeof d.params>).fHoles;
    d.params.corners!.U3R = 0.1;
    expect(() => seedDesign(d)).not.toThrow();
    expect(d.params.graduation).toBeDefined();
    expect(d.params.fHoles).toBeUndefined();
    expect(d.params.bassBar).toBeUndefined();
  });

  it('are seeded on opening, and the file on disk is not touched', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'cremona-cli-')), 'design.json');
    const text = JSON.stringify(partial());
    writeFileSync(file, text);
    expect(openDesign(file).defaults.length).toBe(3);
    expect(readFileSync(file, 'utf8')).toBe(text);
    expect(loadDesign(file).params.bassBar).toBeUndefined();
  });
});

describe('templates', () => {
  // made up, as a served one is re-saved whenever its instrument is retraced
  const made = ['maker-violin-first', 'maker-cello-second'].map(key => ({ ...loadDesign('blank'), key, description: 'Made up.' }));

  it('are found by short name or key, and by nothing else', () => {
    expect(findTemplate('second', made)).toBe(made[1]);
    expect(findTemplate('maker-violin-first', made)).toBe(made[0]);
    for (const other of ['violin', 'first.json', './first', 'blank', '']) expect(findTemplate(other, made), other).toBeUndefined();
  });

  it('are each listed by a name that finds them, with the blank last', () => {
    const names = listStarts(made).map(s => s.name);
    expect(names.pop()).toBe('blank');
    expect(names.map(name => findTemplate(name, made))).toEqual(made);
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
