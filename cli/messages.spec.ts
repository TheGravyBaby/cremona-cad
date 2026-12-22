// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ERRORS, HELP, TABLE } from './messages';
import { plain } from './ink';

const detail = { command: 'frob', design: 'designs/strad.json', path: 'arching.top.nope.x', missing: 'arching.top.nope' };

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
    ];
    for (const text of texts) expect(text.split('`').length % 2, text).toBe(1);
  });
});
