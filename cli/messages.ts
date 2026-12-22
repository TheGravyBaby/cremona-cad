// Every word the CLI says to the person running it: the header, the help, the errors and the
// labels of a table. The failures a design raises are the app's own, from src/app/docs/messages.ts,
// and pass through untouched.
//
// How a message reads, as the app's do:
// - Say what is wrong, then what to do. Every message is a full sentence and ends in a full stop.
// - Plain words: "draw", not "solve".
// - Backticks mark syntax: a command, a flag, a <placeholder>, a param path, a value or a file. The
//   terminal colours each by its kind (ink.ts); JSON gets the words without the backticks. A dotted
//   or bracketed word reads as a path, a lone word as a value.

export const HEADER = [
  ' ▄██▀ ▀█▀▀▄   ▀█▀▀▀ ▀█▄ ▄█▀  ▄█▄  ▀█▄  ▀█▀   ▄█▄  ',
  '█▌     █▄▄▛    █▀▀   █▝█▘█  █▘ ▝█  █▝▙  █   ▟▘ ▝▙ ',
  '█▌     █ ▝▙    █     █ ▀ █  █▖ ▗█  █ ▝▙ █   █▀▀▀█ ',
  ' ▀██▄ ▄█▄ ▝█▄ ▄█▄▄▄ ▄█▄ ▄█▄  ▀█▀  ▄█▄ ▝▙█  ▄█▘ ▝█▄',
];

// under the header, and alone where the terminal is too narrow for it
export const tagline = (version: string) => `CremonaCad at the command line, \`${version}\``;

export const HELP = {
  usage: 'cremona <command> [<options>]',
  headings: { usage: 'Usage', commands: 'Commands', options: 'Options' },
  commands: {
    inspect: {
      usage: 'inspect -d <file|blank>',
      summary: 'What a design holds: each stage, whether it draws, every failure it raises, and its readouts.',
    },
    get: {
      usage: 'get <path> -d <file|blank>',
      summary: 'The value at a param path, such as `arching.top.long` or `arching.top.cross.stations[0].d`. In zsh, quote a path with brackets.',
    },
    help: {
      usage: 'help [<command>]',
      summary: "This list, or one command's help.",
    },
  },
  options: {
    '-d, --design <file|blank>': 'A saved design, or `blank` for the default instrument seeded at every stage.',
    '--table': 'Print for people. What a terminal gets unless it asks for `--json`.',
    '--json': "Print JSON, for a program. What a pipe or an agent's shell gets unless it asks for `--table`.",
    '-h, --help': "This list, or one command's help with `cremona help <command>`.",
    '--version': 'The app version and git commit.',
  },
};

export type CommandName = keyof typeof HELP.commands;

type Detail = Record<string, any>;

export const ERRORS = {
  unknownCommand: (d: Detail) => `There is no command \`${d['command']}\`. \`cremona --help\` lists them.`,
  needsDesign: () => 'Name a design with `-d <file|blank>`.',
  needsPath: () => 'Name a param path, such as `arching.top.long`.',
  cannotReadFile: (d: Detail) => `Can't read \`${d['design']}\`. Check the file is there.`,
  notJson: (d: Detail) => `\`${d['design']}\` isn't JSON. Name a design saved from the app.`,
  notDesign: (d: Detail) => `\`${d['design']}\` isn't a Violin Family design. Name a design saved from the app.`,
  badPath: (d: Detail) => `Can't read the path \`${d['path']}\`. Join keys with dots and put indices in brackets, as in \`arching.top.cross.stations[0].d\`.`,
  noSuchPath: (d: Detail) =>
    d['missing'] === d['path'] ? `This design has no \`${d['path']}\`. \`cremona get\` on its parent lists what is there.` : `This design has no \`${d['missing']}\`, so \`${d['path']}\` can't be read.`,
} satisfies Record<string, (d: Detail) => string>;

export type ErrorCode = keyof typeof ERRORS;

export const TABLE = {
  notSeeded: 'not seeded',
  solves: 'draws',
  failures: (n: number) => (n === 1 ? '1 failure' : `${n} failures`),
  plate: (side: string, height: number, peak: number, readings: number, grams: number | null) =>
    `${side}: arch \`${height}\` mm at \`${peak}\`%, \`${readings}\` readings, ${grams === null ? 'not weighed' : `\`${grams}\` g`}`,
};
