// Every word the CLI says to the person running it: the header, the help, the errors, the labels of
// a table and of a picture. The failures a design raises are the app's own, from src/app/docs/messages.ts,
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
export const TAGLINE = 'CremonaCad at the command line';

// the default instrument, as `new` lists it beside the templates
export const BLANK = {
  title: 'The default violin',
  about: 'No instrument in particular, in the app\'s own proportions.',
};

// what `cremona` alone says: one path through a first session, each line ready to type. Everything
// else is for `cremona help`
export const LANDING = {
  steps: {
    Start: [
      ['cremona new', 'See the templates you can start from.'],
      ['cremona new myViolin betts', 'Start from the Betts violin,'],
      ['cremona open myDesign.json', 'or from a design saved in the app.'],
    ],
    Look: [
      ['cremona get', 'See every measurement.'],
      ['cremona inspect', 'See what draws and what it weighs.'],
    ],
    Change: [
      ['cremona set bouts.UBW=168', 'Widen the upper bout.'],
      ['cremona undo', 'Take it back.'],
    ],
    Keep: [
      ['cremona snapshot base', 'Keep a version to come back to.'],
      ['cremona save myViolin.json', 'Write a file the app opens.'],
    ],
    Make: [
      ['cremona export contours', 'Draw the plates as SVG files.'],
    ],
  },
  more: '`cremona help` lists every command.',
};

// what `mesh` and `modes` both take
const MESH_OPTIONS = {
  '--step <mm>': 'The size of the mesh\'s elements, the Export panel\'s unless you say. Compare only results found at the same one.',
  '--modes <n>': 'How many modes to find, `12` unless you say. The six in which the part moves whole aren\'t counted.',
  '--no-bar': 'Leave the bass bar off the top.',
  '--no-post': 'Leave the sound post out of the instrument.',
  '--with <path>=<value>': 'Make this change for this run only.',
  '-o, --output <dir>': 'Write the files into this folder.',
  '--name <name>': 'Name the files, in place of the part.',
  '--force': 'Replace files already there.',
};

export const HELP = {
  usage: 'cremona <command> [<options>]',
  headings: { usage: 'Usage', options: 'Options' },
  more: '`cremona help <command>` explains one in full, and `cremona help <path>` says what a measurement is.',
  // every command once, in the order a design goes through them
  groups: {
    Start: ['new', 'open', 'use'],
    Look: ['get', 'inspect', 'section', 'status', 'help'],
    Change: ['set', 'move', 'graduate', 'undo'],
    Keep: ['snapshot', 'checkout', 'diff', 'save'],
    Make: ['export', 'mesh', 'modes'],
  },
  commands: {
    new: {
      usage: 'new [<name> <template|blank>]',
      brief: 'Start from a template, or list them.',
      summary: 'Start a workspace on one of the app\'s templates, or on `blank`, the default violin, and make it current. With nothing after it, list them. A stage the template has no measurements for starts at the app\'s defaults, and the reply names it: those are not the instrument\'s own. Measurements don\'t rescale with the body, so start from the instrument nearest the size you want.',
      example: 'cremona new myViola cassavetti',
    },
    open: {
      usage: 'open <file> [<name>]',
      brief: 'Start from a design saved in the app.',
      summary: 'Start a workspace on a saved design, named after the file unless you give a name, and make it current. A stage the file lacks starts at the app\'s defaults, and the reply names it.',
    },
    use: {
      usage: 'use [<name>]',
      brief: 'Switch to another workspace, or list them.',
      summary: 'Make another workspace current. With no name, list the workspaces.',
    },
    status: {
      usage: 'status',
      brief: 'Where you are, what has changed and what needs fixing.',
      summary: 'The workspace, the snapshot checked out, whether the working design differs from it, the folder its files go in once `--output` has named one, and its failures.',
    },
    snapshot: {
      usage: 'snapshot [<name>]',
      brief: 'Keep this version under a name, or list those you kept.',
      summary: 'Save the working design under a name, and check that snapshot out. With no name, list the snapshots, oldest first, each with how many paths differ from the original.',
    },
    checkout: {
      usage: 'checkout <name>',
      brief: 'Go back to a snapshot, or to the `original`.',
      summary: 'Make a snapshot, or `original`, the working design. Changes made since the last checkout are replaced.',
    },
    set: {
      usage: 'set <path>=<value> [<path>=<value> ...]',
      brief: 'Change measurements.',
      summary:
        'Change the working design. A value is read as JSON when it parses, and as a string otherwise, so `arching.top.long.height=15` is a number and `\'"15"\'` a string. All the paths are one step for `undo`. The reply lists each old and new value, and the failures raised and cleared.',
    },
    move: {
      usage: 'move fholes [--side <left|right>] [--x <mm>] [--y <mm>] [--turn <degrees>] [--scale <factor>]',
      brief: 'Move, turn or scale the f-holes whole.',
      summary: 'Move, turn or scale an f-hole without changing its proportions: its eyes, stem and contours go together. With no `--side`, both move, the left as the mirror image of the right. One `undo` takes the move back.',
      details: {
        '--side <left|right>': 'Move this side alone, `left` being the bass side. If the two were mirrored they are set apart, and the other stays where it is.',
        '--x <mm>': 'How far across. Positive is toward the treble side, and for both at once, away from the centre joint.',
        '--y <mm>': 'How far up the body. Negative is down.',
        '--turn <degrees>': 'How far to turn, counterclockwise about the middle of the stem. For both at once, the right turns this way and the left the other.',
        '--scale <factor>': 'How many times its size to make it, about the middle of the stem: `1.05` is 5% larger, stem width and all.',
      },
      example: 'cremona move fholes --side right --x 1 --y -2 --turn 3',
    },
    graduate: {
      usage: 'graduate <plate> <step> [<step> ...]',
      brief: 'Lay out or change a plate\'s thicknesses.',
      summary: 'Change all the readings of the `top` or `back` at once. Steps run in the order you type them, and one `undo` takes them all back. A design with no graduation yet is laid out in zones first.',
      details: {
        'layout zones': 'Replace the readings with the app\'s zones.',
        'layout grid <mm>': 'Replace the readings with a grid, this far apart.',
        'scale <k>': 'Multiply every reading by `<k>`.',
        'offset <mm>': 'Add this to every reading. Negative makes the plate thinner.',
        'zone <Name>=<mm>': 'Set one zone, by its name in the app, such as `Island`. `Lower edge` sets both its sides. Quote a name with a space.',
        'point <x>,<y>=<mm>': 'Add one reading, `x` from the center joint and `y` up the body, in mm, at least 5 mm from any other.',
      },
      example: 'cremona graduate back layout zones scale 1.05',
    },
    mesh: {
      usage: 'mesh <part> [<options>]',
      brief: 'Write a part as a mesh for CalculiX.',
      summary: 'Write the `top`, `back`, `garland`, `neck` or `instrument` as a mesh to run in CalculiX yourself: `<part>.inp`, and `<part>.json` with where each node sits. To have it run for you, use `modes`.',
      details: MESH_OPTIONS,
      example: 'cremona mesh top --step 5 --name fine',
    },
    modes: {
      usage: 'modes <part> [<options>]',
      brief: 'Find how a part vibrates. Needs CalculiX.',
      summary: 'Find the frequencies the `top`, `back`, `garland`, `neck` or whole `instrument` rings at, held nowhere, and the shape it moves in at each. It writes `<part>.modes.json`, and draws the shapes of a plate or the instrument in `<part>.modes.svg`. CalculiX has to be installed as `ccx`.',
      details: MESH_OPTIONS,
      example: 'cremona modes top --with bassBar.xOffset=-14 --name bar-out',
    },
    export: {
      usage: 'export <sheet> [<sheet> ...] [--with <path>=<value> ...] [--design <file|template|blank>] [--output <dir>] [--name <name>] [--force]',
      brief: 'Draw the plates and the inner contour as SVG files.',
      summary:
        'Write sheets as SVG files, `<design>-<sheet>.svg`, as the Export panel draws them, one unit to the millimetre. The sheets are `topPlate`, `backPlate` and `innerContour`, and `contours` is all three, less any the design can\'t draw yet. `--name` stands in for the design\'s name.',
    },
    diff: {
      usage: 'diff [<a>] [<b>]',
      brief: 'What differs between two versions.',
      summary: 'The paths that differ between two designs, each `original`, `working` or a snapshot. One name is compared with the working design, and none compares the original with it.',
    },
    undo: {
      usage: 'undo',
      brief: 'Take back the last change.',
      summary: 'Put the working design back as it was before the last `set`, `move`, `graduate` or `checkout`, with the snapshot checked out then, and list the paths that changed.',
    },
    save: {
      usage: 'save <file> [--force]',
      brief: 'Write a design file the app opens.',
      summary: 'Write the working design as a saved file the app opens. It refuses to replace a file unless you add `--force`.',
    },
    inspect: {
      usage: 'inspect [--with <path>=<value> ...] [-d <file|template|blank>]',
      brief: 'What draws, what fails, the weights and the positions.',
      summary: 'What a design holds: each stage, whether it draws, every failure it raises, and its readouts. They include `positions`: the bridge line and its feet\'s outer edges, the sound post and the bass bar. There, `x` is across from the centre joint, negative to the bass side, and `y` is up the body from its lower end, as in the results of `modes`.',
    },
    section: {
      usage: 'section <plate> <long|y> [<options>]',
      brief: 'Read a plate\'s arch, inside and thickness along a cut.',
      summary: 'Cut the `top` or `back` and read the finished surface. `long` cuts along the body at the centre joint, and a number cuts across it that many mm up from the lower end. It gives the height of the outside and inside above the plate\'s edge, the thickness square to the outside, the peak, the fullness, which is the mean height over the peak\'s, and where the arch lands on the channel, with the angle of any kink there. In an f-hole there is no inside or thickness.',
      details: {
        '--step <mm>': 'How far apart the points are, `5` unless you say.',
        '--with <path>=<value>': 'Make this change for this reading only.',
      },
      example: 'cremona section top 160 --with arching.top.cross.type=catenary',
    },
    get: {
      usage: 'get [<path>] [-d <file|template|blank>]',
      brief: 'Read a measurement, a group, or the whole instrument.',
      summary: 'The value at a param path, such as `bouts.UBW` or `arching.top.cross.stations[0].d`, or everything in a group, such as `bouts`. With no path, the whole instrument, group by group. A path may start with a panel\'s name as `inspect` gives it, so `mainBouts.UBW` is `bouts.UBW`. In zsh, quote a path with brackets. `cremona help <path>` says what a value measures.',
    },
    help: {
      usage: 'help [<command>|<path>]',
      brief: 'Explain a command or a measurement.',
      summary: "This list, one command's help, or what a param measures, with its unit and where it is measured from, as in `cremona help bassBar.xOffset`. A group such as `bassBar` lists every param in it.",
    },
  },
  options: {
    '-d, --design <file|template|blank>': 'Act on a saved design, a template or `blank`, the default violin, with no workspace. `cremona new` lists the templates.',
    '-w, --workspace <name>': 'Act on this workspace for one command, in place of the current one. `CREMONA_WORKSPACE` does the same for a session.',
    '-o, --output <dir>': 'Write files into this folder, and keep using it for this workspace until you name another. Until you name one, files go in the folder you are in.',
    '--with <path>=<value>': 'Read the design with this change made, and leave the design itself alone, for `inspect`, `section`, `mesh`, `modes` and `export`. It takes several changes, written as `set` takes them. If they leave part of the design that can\'t be drawn, no file is written.',
    '--name <name>': 'Name the files a command writes.',
    '--force': 'Replace a file that already exists.',
    '-h, --help': "This list, or one command's help with `cremona help <command>`.",
  },
};

export type CommandName = keyof typeof HELP.commands;

// a command's help. `details` are its own options or steps, one to a line
export interface CommandHelp {
  usage: string;
  brief: string;
  summary: string;
  details?: Record<string, string>;
  example?: string;
}

type Detail = Record<string, any>;

export const ERRORS = {
  unknownCommand: (d: Detail) => `There is no command \`${d['command']}\`. \`cremona --help\` lists them.`,
  unknownFlag: (d: Detail) => `There is no flag \`${d['flag']}\`. \`cremona --help\` lists them.`,
  flagNeedsValue: (d: Detail) => `\`${d['flag']}\` needs a value after it. \`cremona --help\` says what it takes.`,
  needsName: () => 'Name it, as in `cremona new myViolin betts` or `cremona snapshot base`.',
  needsStart: (d: Detail) => `Say what \`${d['name']}\` starts from, as in \`cremona new myViolin betts\`. Pick one of ${(d['starts'] as string[]).map(s => `\`${s}\``).join(', ')}.`,
  noSuchStart: (d: Detail) => `There is no template \`${d['start']}\`. Pick one of ${(d['starts'] as string[]).map(s => `\`${s}\``).join(', ')}. For a design of your own, use \`cremona open <file>\`.`,
  needsFile: () => 'Name a design file, such as `strad.json`.',
  badName: (d: Detail) =>
    `\`${d['name']}\` can't name a workspace or a snapshot. Use letters, digits, dots, dashes and underscores, start with a letter or a digit, and avoid \`original\` and \`working\`.`,
  workspaceExists: (d: Detail) => `There is already a workspace \`${d['workspace']}\`. Pick another name, or switch to it with \`cremona use ${d['workspace']}\`.`,
  noSuchWorkspace: (d: Detail) => `There is no workspace \`${d['workspace']}\`. \`cremona use\` lists them.`,
  noWorkspace: () => 'No workspace is current. Start one with `cremona new <name> <template>` or `cremona open <file>`, or name a design with `-d <file|template|blank>`.',
  workspaceLocked: (d: Detail) =>
    d['pid'] ? `Workspace \`${d['workspace']}\` is in use by process \`${d['pid']}\`. Wait for it to finish, or work in another workspace with \`-w\`.` : `Workspace \`${d['workspace']}\` is in use. Wait for it to finish, or work in another workspace with \`-w\`.`,
  noSuchSnapshot: (d: Detail) => `Workspace \`${d['workspace']}\` has no snapshot \`${d['snapshot']}\`. \`cremona snapshot\` lists them.`,
  snapshotExists: (d: Detail) => `Workspace \`${d['workspace']}\` already has a snapshot \`${d['snapshot']}\`. Pick another name.`,
  fileExists: (d: Detail) => `\`${d['file']}\` already exists. Pick another name, or add \`--force\` to replace it.`,
  outputExists: (d: Detail) => `\`${d['file']}\` already exists, so nothing was written. Give another name with \`--name\`, or add \`--force\` to replace it.`,
  badFileName: (d: Detail) => `\`${d['name']}\` can't name a file. Use letters, digits, dots, dashes and underscores, and start with a letter or a digit.`,
  cannotWriteFile: (d: Detail) => `Can't write \`${d['file']}\`. Check the folder is there.`,
  needsAssignment: () => 'Name a path and a value, as in `cremona set arching.top.long.height=15`.',
  badAssignment: (d: Detail) => `Can't read \`${d['word']}\` as a change. Write a param path, an \`=\` and a value, as in \`arching.top.long.height=15\`.`,
  typeChange: (d: Detail) =>
    `\`${d['path']}\` holds ${d['from']}, and the new value is ${d['to']}. A change can't turn one into the other. Write a ${d['from']}${d['from'] === 'string' ? ', in quotes' : ''}.`,
  badChoice: (d: Detail) => `\`${d['path']}\` can't be \`${d['value']}\`. Pick one of ${(d['allowed'] as string[]).map(w => `\`${w}\``).join(', ')}.`,
  breaksDesign: (d: Detail) => `The design can't be read with this change, so nothing was changed. Check the value has every field the old one had. The error was: ${d['reason']}.`,
  unexpected: (d: Detail) => `The command broke on an error of its own: ${d['reason']}. If a change to the design caused it, \`cremona undo\` takes it back.`,
  nothingToUndo: (d: Detail) => `Workspace \`${d['workspace']}\` has nothing to undo.`,
  needsPlate: () => 'Name a plate, `top` or `back`.',
  noSuchPlate: (d: Detail) => `There is no plate \`${d['plate']}\`. Name \`top\` or \`back\`.`,
  needsCut: () => 'Say where to cut, as in `cremona section top long` or `cremona section top 160`.',
  noSuchCut: (d: Detail) => `Can't cut at \`${d['cut']}\`. Write \`long\`, or a height up the body in mm, such as \`160\`.`,
  cutOffBody: (d: Detail) => `A cut at \`${d['cut']}\` misses the body. Give a height between \`0\` and \`${d['height']}\` mm.`,
  sectionNotDrawn: (d: Detail) => `The ${d['plate']}'s arch can't be drawn, so there is nothing to cut. \`cremona inspect\` shows what to fix first.`,
  noSuchMove: (d: Detail) => `${d['part'] === null ? 'Say what to move' : `Can't move \`${d['part']}\``}. The f-holes are what moves, as in \`cremona move fholes --y 2\`.`,
  needsMove: () => 'Say how far to move, with `--x` or `--y` in mm, `--turn` in degrees or `--scale` as a factor, as in `cremona move fholes --y 2`.',
  badMove: (d: Detail) => `\`${d['flag']}\` can't take \`${d['value']}\`. Give a number, such as \`1.5\` or \`-2\`.`,
  badScale: (d: Detail) => `\`--scale\` can't take \`${d['value']}\`. Give a factor above 0, such as \`1.05\` for 5% larger.`,
  badSide: (d: Detail) => `There is no side \`${d['side']}\`. Name \`left\` or \`right\`, or leave \`--side\` out to move both.`,
  noFholes: () => 'This design has no f-holes to move. Place them in the app first.',
  needsStep: () => 'Name a step, such as `layout zones`, `scale 0.9` or `zone Island=3.4`.',
  unknownStep: (d: Detail) => `There is no step \`${d['step']}\`. The steps are \`layout\`, \`scale\`, \`offset\`, \`zone\` and \`point\`.`,
  badStepValue: (d: Detail) =>
    `\`${d['step']}\` can't take ${d['value'] === null ? 'nothing' : `\`${d['value']}\``}. Write \`layout zones\`, \`layout grid <mm>\`, \`scale <k>\`, \`zone <Name>=<mm>\` or \`point <x>,<y>=<mm>\` with a thickness or factor above zero, or \`offset <mm>\` with any number.`,
  noSuchZone: (d: Detail) => `The ${d['plate']} has no zone \`${d['zone']}\`. Its zones are ${(d['zones'] as string[]).map(z => `\`${z}\``).join(', ')}.`,
  zoneNotLaid: (d: Detail) => `No reading on the ${d['plate']} sits on the zone \`${d['zone']}\`. Lay the zones out first, with \`layout zones\`.`,
  pointOffPlate: (d: Detail) => `\`${d['x']},${d['y']}\` is not on the ${d['plate']} inside its glue platform.`,
  pointTooClose: (d: Detail) => `\`${d['x']},${d['y']}\` is within ${d['clearance']} mm of a reading already on the ${d['plate']}.`,
  thicknessNotPositive: (d: Detail) => `\`${d['step']}\` would leave a reading on the ${d['plate']} at zero or less. Use a smaller change.`,
  plateNotDrawn: (d: Detail) => `The ${d['plate']} can't be drawn, so its readings were left as they are. \`cremona status\` shows what to fix first.`,
  cannotGraduate: () => 'This design has no plate contour to graduate. Draw it in the app first.',
  needsPart: () => 'Name a part: `top`, `back`, `garland`, `neck` or `instrument`.',
  noSuchPart: (d: Detail) => `There is no part \`${d['part']}\`. The parts are \`top\`, \`back\`, \`garland\`, \`neck\` and \`instrument\`.`,
  badOption: (d: Detail) => `\`${d['flag']}\` can't take \`${d['value']}\`. Give a number above zero${d['flag'] === '--modes' ? ', a whole one' : ''}.`,
  noCcx: () => 'CalculiX isn\'t installed, or isn\'t on your path as `ccx`. Install it, then run this again.',
  ccxFailed: (d: Detail) => `CalculiX couldn't solve the mesh, so nothing was written. Try another element size with \`--step\`. The error was: ${d['reason']}.`,
  needsSheet: () => 'Name a sheet, as in `cremona export topPlate`. The sheets are `topPlate`, `backPlate` and `innerContour`, and `contours` is all three.',
  noSuchSheet: (d: Detail) => `There is no sheet \`${d['sheet']}\`. The sheets are \`topPlate\`, \`backPlate\` and \`innerContour\`, and \`contours\` is all three.`,
  sheetNotDrawn: (d: Detail) => `This design can't draw the sheet \`${d['sheet']}\`, so nothing was written. \`cremona inspect\` shows which stages don't draw.`,
  needsGraduation: () => 'This design has no graduation, and a mesh takes its thickness from the readings. Lay them out with `cremona graduate top layout zones`.',
  needsNeck: (d: Detail) => `The \`${d['part']}\` mesh needs the neck, the scroll and the string setup drawn. Draw them in the app first.`,
  workspaceOnly: (d: Detail) => `\`${d['command']}\` acts on a workspace, so it takes no \`-d\`. Drop \`-d\`, or name the workspace with \`-w\`.`,
  noHelp: (d: Detail) => `There is no command or param \`${d['asked']}\`. \`cremona --help\` lists the commands, and \`cremona help\` with a stage, such as \`bassBar\`, lists its params.`,
  withNotTaken: (d: Detail) => `\`${d['command']}\` takes no \`--with\`. It works with \`inspect\`, \`section\`, \`mesh\`, \`modes\` and \`export\`. To change the design itself, use \`cremona set\`.`,
  cannotReadFile: (d: Detail) => `Can't read \`${d['design']}\`. Check the file is there. For a template, \`cremona new\` lists their names.`,
  notJson: (d: Detail) => `\`${d['design']}\` isn't JSON. Name a design saved from the app.`,
  notDesign: (d: Detail) => `\`${d['design']}\` isn't a Violin Family design. Name a design saved from the app.`,
  badPath: (d: Detail) => `Can't read the path \`${d['path']}\`. Join keys with dots and put indices in brackets, as in \`arching.top.cross.stations[0].d\`.`,
  noSuchPath: (d: Detail) =>
    `This design has no \`${d['missing']}\`${d['missing'] === d['path'] ? '' : `, so \`${d['path']}\` can't be read`}.` +
    (d['holds']?.length ? ` ${d['parent'] ? `\`${d['parent']}\`` : 'It'} has ${(d['holds'] as string[]).map(k => `\`${k}\``).join(', ')}.` : ''),
} satisfies Record<string, (d: Detail) => string>;

export type ErrorCode = keyof typeof ERRORS;

export const TABLE = {
  workspace: (name: string, checkedOut: string, changed: boolean) =>
    `workspace \`${name}\` on \`${checkedOut}\`, ${changed ? 'changed since' : 'unchanged'}`,
  current: 'current',
  noWorkspaces: 'No workspaces yet.',
  noSnapshots: 'No snapshots yet.',
  saved: (file: string) => `Saved \`${file}\`.`,
  snapshotted: (name: string) => `Snapshot \`${name}\` saved.`,
  between: (a: string, b: string) => `\`${a}\` against \`${b}\``,
  differs: (n: number) => (n === 1 ? '1 path differs' : `${n} paths differ`),
  readings: (label: string, n: number, min: number | null, max: number | null) =>
    min === null ? `${label}: no readings` : `${label}: \`${n}\` readings, \`${min}\` to \`${max}\` mm`,
  before: 'before',
  after: 'after',
  split: 'The two f-holes are now set apart. The left\'s own values are under `left`.',
  seededGraduation: 'Graduation was not drawn yet, so it was seeded, with both plates laid out in zones.',
  mesh: (part: string, step: number, modes: number, nodes: number) => `\`${part}\` at \`${step}\` mm, \`${modes}\` modes, \`${nodes}\` nodes`,
  mode: (n: number, hz: number) => `mode \`${n}\`  \`${hz.toFixed(1)}\` Hz`,
  warning: (text: string) => `CalculiX warned: ${text}`,
  wrote: (file: string) => `Wrote \`${file}\`.`,
  output: (dir: string) => `Files go in \`${dir}\`.`,
  skipped: (sheets: string[]) => `Skipped, as the design can't draw them yet: ${sheets.map(s => `\`${s}\``).join(', ')}.`,
  defaults: (stages: string[]) => `Not in the design, so started at the app's defaults: ${stages.map(s => `\`${s}\``).join(', ')}.`,
  starts: 'Start from one with `cremona new <name> <template>`.',
  with: 'With these changes, for this command only:',
  nothingWritten: 'Nothing was written.',
  groups: 'A name ending in `…` holds more. See inside with its path, as in `cremona get arching.top`.',
  allowed: (words: string[]) => `One of ${words.map(w => `\`${w}\``).join(', ')}.`,
  raised: 'raised',
  cleared: 'cleared',
  discarded: 'The changes made since the last checkout were replaced.',
  notSeeded: 'not seeded',
  positions: 'Positions in mm: x across from the joint, negative to the bass side, and y up the body from its lower end.',
  bridge: (y: number, bass: number, treble: number) => `bridge: at y \`${y}\`, its feet's outer edges at x \`${bass}\` and \`${treble}\``,
  soundPost: (x: number, y: number, diameter: number) => `sound post: centred at x \`${x}\`, y \`${y}\`, \`${diameter}\` mm across`,
  bassBar: (lower: { x: number; y: number }, upper: { x: number; y: number }) =>
    `bass bar: from x \`${lower.x}\`, y \`${lower.y}\` to x \`${upper.x}\`, y \`${upper.y}\``,
  cut: (plate: string, cut: string | number) =>
    `${plate}, ${cut === 'long' ? 'along the centre joint' : `across at y \`${cut}\``}. Heights in mm, from the outside of the plate's edge.`,
  peak: (cut: string | number, at: number, height: number, fullness: number | null) =>
    `peak: \`${height}\` mm at ${cut === 'long' ? 'y' : 'x'} \`${at}\`${fullness === null ? '' : `, fullness \`${fullness}\``}`,
  landing: (cut: string | number, end: string, at: number, height: number, kink: number) =>
    `${end} landing: ${cut === 'long' ? 'y' : 'x'} \`${at}\`, height \`${height}\`${kink ? `, with a kink of \`${kink}\`°` : ''}`,
  sectionColumns: ['outside', 'inside', 'thickness'],
  solves: 'draws',
  failures: (n: number) => (n === 1 ? '1 failure' : `${n} failures`),
  plate: (side: string, height: number, peak: number, readings: number, grams: number | null) =>
    `${side}: arch \`${height}\` mm at \`${peak}\`%, \`${readings}\` readings, ${grams === null ? 'not weighed' : `\`${grams}\` g`}`,
};

// what is written on the picture of a plate's modes, which takes no marks
export const PICTURE = {
  title: (design: string, plate: string) => `${design}, ${plate}`,
  key: 'Red and blue move opposite ways. Grey stays still.',
  instrument: 'whole instrument',
  instrumentKey: 'Red moves toward the front as blue moves toward the back. Grey does neither. The solid lines are bent the way the mode moves, far more than it does, and the dashed ones are at rest.',
  views: ['front', 'side', 'back'],
  mode: (n: number, hz: number) => `mode ${n}, ${hz.toFixed(1)} Hz`,
};

// a failure of the left side's own, where the design holds the two sides apart
export function onLeft(message: string): string {
  return `On the left side: ${message}`;
}
