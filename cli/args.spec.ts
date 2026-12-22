// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parseArgs } from './args';

describe('the command line', () => {
  it('reads a short flag as its long one', () => {
    expect(parseArgs(['inspect', '-d', 'strad.json']).flags).toEqual(parseArgs(['inspect', '--design', 'strad.json']).flags);
    expect(parseArgs(['get', 'body', '--design=strad.json']).flags['design']).toBe('strad.json');
  });

  it('never lets a switch take the next word', () => {
    const args = parseArgs(['get', '--json', 'body', '-d', 'blank']);
    expect(args.flags['json']).toBe(true);
    expect(args.positional).toEqual(['body']);
  });

  it('keeps a negative number a value', () => {
    expect(parseArgs(['graduate', 'top', 'offset', '-0.2']).positional).toEqual(['top', 'offset', '-0.2']);
    expect(parseArgs(['mesh', 'top', '--step', '-1']).flags['step']).toBe('-1');
  });

  it('turns a switch off with no-', () => {
    expect(parseArgs(['mesh', 'top', '--no-bar']).flags['bar']).toBe(false);
  });
});
