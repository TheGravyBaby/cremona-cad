// The command line as words: the command, its positional words, and its flags. A flag's value is the
// word after it, or after an `=`; a switch takes none, so `--json body` leaves `body` positional.
// `--no-<switch>` turns a switch off. A word like `-0.2` is a value, not a flag.

export interface Args {
  command: string | undefined;
  positional: string[];
  flags: Record<string, string | boolean>;
}

// the one-letter forms, for typing
const SHORT: Record<string, string> = { d: 'design', h: 'help', o: 'out', w: 'workspace' };

// flags that are on or off, never given a value
const SWITCHES = new Set(['json', 'table', 'help', 'version']);

export function parseArgs(argv: string[]): Args {
  let positional: string[] = [];
  let flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    let word = argv[i];
    let named = word.match(/^--([^=]+)(?:=(.*))?$/s) ?? word.match(/^-([a-z])$/i);
    if (!named) {
      positional.push(word);
      continue;
    }
    let name = word.startsWith('--') ? named[1] : SHORT[named[1]] ?? named[1];
    let inline = word.startsWith('--') ? named[2] : undefined;
    let off = name.match(/^no-(.+)$/);
    if (off) flags[off[1]] = false;
    else if (SWITCHES.has(name)) flags[name] = true;
    else if (inline !== undefined) flags[name] = inline;
    else if (argv[i + 1] !== undefined && !/^-[a-z-]/i.test(argv[i + 1])) flags[name] = argv[++i];
    else flags[name] = true;
  }
  return { command: positional.shift(), positional, flags };
}
