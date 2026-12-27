// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { checkFlags, parseArgs } from './args';
import { CliError } from './design';

describe('the command line', () => {
  it('reads a short flag as its long one', () => {
    expect(parseArgs(['inspect', '-d', 'strad.json']).flags).toEqual(parseArgs(['inspect', '--design', 'strad.json']).flags);
    expect(parseArgs(['get', 'body', '--design=strad.json']).flags['design']).toBe('strad.json');
  });

  it('never lets a switch take the next word', () => {
    const args = parseArgs(['get', '--force', 'body', '-d', 'blank']);
    expect(args.flags['force']).toBe(true);
    expect(args.positional).toEqual(['body']);
  });

  it('keeps a negative number a value', () => {
    expect(parseArgs(['graduate', 'top', 'offset', '-0.2']).positional).toEqual(['top', 'offset', '-0.2']);
    expect(parseArgs(['mesh', 'top', '--step', '-1']).flags['step']).toBe('-1');
    expect(parseArgs(['move', 'fholes', '--x', '-1.5', '--turn=-3']).flags).toEqual({ x: '-1.5', turn: '-3' });
  });

  it('refuses a flag it does not know and one missing its value, however they are typed', () => {
    const code = (...argv: string[]) => {
      try {
        checkFlags(parseArgs(argv).flags);
      } catch (e) {
        return (e as CliError).code;
      }
      return null;
    };
    for (const typo of [['--workspce', 'one'], ['--workspce=one'], ['-z'], ['-wone'], ['--no-such']]) expect(code('undo', ...typo), typo.join(' ')).toBe('unknownFlag');
    for (const bare of [['-w'], ['-w', '--force'], ['--workspace='], ['-d'], ['--output'], ['--no-workspace']]) expect(code('undo', ...bare), bare.join(' ')).toBe('flagNeedsValue');
    for (const good of [['-w', 'one'], ['-w=one'], ['--workspace=one', '--force'], ['--no-force']]) expect(code('undo', ...good), good.join(' ')).toBe(null);
    expect(parseArgs(['undo', '-w=one']).flags['workspace']).toBe('one');
  });

  it('gives --with each change after it, however they are typed, and nothing else', () => {
    const args = parseArgs(['modes', '--with', 'bassBar.xOffset=-16', 'bassBar.width=6', 'top', '--with=body.rib=1.2', '--name', 'out']);
    expect(args.changes).toEqual(['bassBar.xOffset=-16', 'bassBar.width=6', 'body.rib=1.2']);
    expect(args).toMatchObject({ command: 'modes', positional: ['top'], flags: { name: 'out' } });
    for (const bare of [['--with'], ['--with', '--force'], ['--with=']]) expect(() => checkFlags(parseArgs(['inspect', ...bare]).flags), bare.join(' ')).toThrow(CliError);
  });

  it('turns a switch off with no-', () => {
    expect(parseArgs(['mesh', 'top', '--no-bar']).flags['bar']).toBe(false);
  });
});
