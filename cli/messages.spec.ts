// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ERRORS, HELP, TABLE } from './messages';
import { plain } from './ink';

const detail = { flag: '--frob', allowed: ['catenary', 'spline'], reason: 'x is undefined', command: 'frob', design: 'designs/strad.json', path: 'arching.top.nope.x', missing: 'arching.top.nope', parent: 'arching.top', holds: ['long', 'cross'], name: 'my fiddle', workspace: 'strad', snapshot: 'base', file: 'out/tuned.json', pid: 4242, from: 'number', to: 'string', word: 'x', plate: 'top', step: 'scale', value: 'x', zone: 'Island', zones: ['Island', 'Lower edge bass'], part: 'top', sheet: 'topPlate', asked: 'frob' };

describe('the CLI\'s words', () => {
  it('reads every error as full sentences, with every mark closed', () => {
    for (const [code, message] of Object.entries(ERRORS)) {
      const text = message(detail);
      expect(text.split('`').length % 2, code).toBe(1);
      expect(plain(text), code).not.toContain('`');
      expect(text, code).toMatch(/^[A-Z`].*\.$/);
    }
  });

  it('closes every mark in the help and the table labels', () => {
    const texts = [
      ...Object.values(HELP.commands).map(c => c.summary),
      ...Object.values(HELP.options),
      TABLE.plate('top', 13, 50, 17, 68.1),
      TABLE.plate('back', 13, 50, 0, null),
      TABLE.workspace('strad', 'base', true),
      TABLE.saved('tuned.json'),
      TABLE.defaults(['graduation', 'bassBar']),
      TABLE.mesh('top', 6, 12, 7354),
      TABLE.wrote('top.inp'),
      TABLE.mode(1, 111.42),
      TABLE.output('/tmp/research'),
      TABLE.skipped(['topPlate', 'backPlate']),
      TABLE.readings('before', 17, 2.5, 3.5),
      TABLE.readings('after', 0, null, null),
      TABLE.snapshotted('base'),
      TABLE.with,
      TABLE.nothingWritten,
      TABLE.groups,
      TABLE.allowed(['catenary', 'spline']),
      TABLE.bridge(161, -21.5, 21.5),
      TABLE.soundPost(16.5, 153, 6),
      TABLE.bassBar({ x: -16, y: 44.5 }, { x: -12, y: 311.5 }),
      TABLE.barAtBridge(-18, -12.5),
      TABLE.barClearance(1.2, 30),
    ];
    for (const text of texts) expect(text.split('`').length % 2, text).toBe(1);
  });

  it('reads a locked workspace in full sentences whether or not the process is known', () => {
    const text = ERRORS.workspaceLocked({ workspace: 'strad', pid: null });
    expect(text.split('`').length % 2).toBe(1);
    expect(text).toMatch(/\.$/);
  });
});
