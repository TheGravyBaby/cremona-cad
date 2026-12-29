// The command line as words: the command, its positional words, and its flags. A flag's value is the
// word after it, or after an `=`; a switch takes none, so `--force body` leaves `body` positional.
// `--no-<switch>` turns a switch off. `--with` takes every change that follows it, and may be repeated. A word like `-0.2` is a value, not a flag. Parsing takes any
// flag; checkFlags() refuses one no command knows, so a slip never runs as if it weren't there.

import { CliError } from './design';

export interface Args {
  command: string | undefined;
  positional: string[];
  flags: Record<string, string | boolean>;
  // the changes `--with` names, as typed
  changes: string[];
}

// the one-letter forms, for typing
const SHORT: Record<string, string> = { d: 'design', h: 'help', o: 'output', w: 'workspace' };

// flags that are on or off, never given a value
const SWITCHES = new Set(['help', 'force', 'bar', 'post']);

// flags that need a value
const VALUED = new Set(['design', 'workspace', 'output', 'name', 'step', 'modes', 'with', 'side', 'x', 'y', 'turn', 'scale']);

export function parseArgs(argv: string[]): Args {
  let positional: string[] = [];
  let flags: Record<string, string | boolean> = {};
  let changes: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    let word = argv[i];
    let named = word.match(/^--([^=]+)(?:=(.*))?$/s) ?? word.match(/^-([a-z][^=]*)(?:=(.*))?$/is);
    if (!named) {
      positional.push(word);
      continue;
    }
    let name = word.startsWith('--') ? named[1] : SHORT[named[1]] ?? named[1];
    let inline = named[2];
    let off = name.match(/^no-(.+)$/);
    if (name === 'with') {
      let first = inline ?? (argv[i + 1] !== undefined && !/^-[a-z-]/i.test(argv[i + 1]) ? argv[++i] : '');
      // left bare, it stands as a flag without its value
      if (first) changes.push(first);
      else flags['with'] = true;
      while (/^[^-=][^=]*=/.test(argv[i + 1] ?? '')) changes.push(argv[++i]);
    } else if (off) flags[off[1]] = false;
    else if (SWITCHES.has(name)) flags[name] = true;
    else if (inline !== undefined) flags[name] = inline;
    else if (argv[i + 1] !== undefined && !/^-[a-z-]/i.test(argv[i + 1])) flags[name] = argv[++i];
    else flags[name] = true;
  }
  return { command: positional.shift(), positional, flags, changes };
}

export function checkFlags(flags: Args['flags']): void {
  for (let [name, value] of Object.entries(flags)) {
    let flag = name.length === 1 && !VALUED.has(name) ? `-${name}` : `--${name}`;
    if (!SWITCHES.has(name) && !VALUED.has(name)) throw new CliError('unknownFlag', { flag });
    if (VALUED.has(name) && (typeof value !== 'string' || !value)) throw new CliError('flagNeedsValue', { flag });
  }
}
