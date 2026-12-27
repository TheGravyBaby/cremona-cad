// The CLI's entry: reads the command line, runs one command, prints one reply: a table in a
// terminal, JSON anywhere else. Exit 0 when it ran clean, 1 when the design has failures, 2 when the
// command itself could not run or broke. Its words are in messages.ts, its colours in ink.ts.
// the panels carry Angular decorators; with the JIT compiler loaded they are declared, never built
import '@angular/compiler';
import { Args, checkFlags, parseArgs } from './args';
import { basename } from 'node:path';
import { applyAssignments, Change, compareFailures, diffParams, Failure, listAllowed, parseAssignments } from './change';
import { applySteps, calcReadingRange, checkPlate, parseSteps, seedGraduation } from './graduate';
import { readMeshOptions, writeMesh } from './mesh';
import { applyMove, readMove } from './move';
import { writeModes } from './modes';
import { readSheets, writeSheets } from './export';
import { readCut, readSection, readStep } from './section';
import { Output, readOutput } from './output';
import { CliError, findTemplate, listStarts, openDesign, parseDesign, PROVENANCE, readDesignFile, readPath, seedDesign, valueAtPath } from './design';
import {
  checkName, checkoutDesign, describeWorkspace, listSnapshots, listWorkspaces, ORIGINAL, outRoot, readOutputDir, readParams, readWorking,
  rememberOutputDir, resolveWorkspace, saveWorking, serialize, snapshotWorking, startWorkspace, undoWorking, useWorkspace, withChecks, withLock, WORKING, writeWorking,
} from './workspace';
import { ViolinFamilyParams, ViolinFamilyRecipe } from '../src/app/recipes/violin-family/violin-family-types';
import { checkDesign, HeldChecks, inspectDesign } from './inspect';
import { ParamHelp, readParamHelp } from './params';
import { CommandHelp, CommandName, ERRORS, HELP, LANDING, TABLE, TAGLINE } from './messages';
import { ink, paint, paintHeader, paintJson, paintParams, paintSyntax, plain, wrap } from './ink';

// what a command answers: JSON as it stands, or a table of the same
type Reply = Record<string, unknown>;

// what reads a design and leaves it alone, and so can read it with changes
const TAKES_WITH = new Set(['inspect', 'section', 'mesh', 'modes', 'export']);

const ON_WORKSPACE = new Set(['new', 'open', 'use', 'status', 'snapshot', 'checkout', 'save', 'set', 'diff', 'undo', 'graduate', 'move']);

// the workspace a command acts on, held for the length of the command
function onWorkspace(args: Args, root: string, act: (name: string) => Reply): Reply {
  let name = resolveWorkspace(root, args.flags);
  return withLock(root, name, () => act(name));
}

// the design a command reads: the file named with `-d`, or the working design of the workspace, with
// the changes of `--with` made
function onDesign(args: Args, root: string, read: (p: ViolinFamilyParams) => Reply): Reply {
  let file = args.flags['design'];
  let readVaried = (design: ViolinFamilyRecipe, held: HeldChecks): Reply => {
    let varied = varyDesign(design, args.changes, held);
    return { ...(varied && { with: varied.changes, raised: varied.raised, cleared: varied.cleared }), ...read(design.params) };
  };
  if (file === undefined) return onWorkspace(args, root, name => ({ ...describeWorkspace(root, name), ...withChecks(root, name, held => readVaried(readWorking(root, name), held)) }));
  let opened = openDesign(file as string);
  return { design: file, defaults: opened.defaults, ...readVaried(opened.design, {}) };
}

// makes the changes of `--with` on a design just read, as `set` would make them, and never writes it back
function varyDesign(design: ViolinFamilyRecipe, words: string[], held: HeldChecks): { changes: Change[]; raised: Failure[]; cleared: Failure[] } | null {
  if (!words.length) return null;
  let before = design.params;
  let { params, changes } = applyAssignments(before, parseAssignments(words));
  design.params = params;
  let checked = checkChanged(before, design, held);
  design.params = checked.params;
  return { changes, raised: checked.raised, cleared: checked.cleared };
}

// a command that writes files from a design. `--output` stays the workspace's folder until another
// is named, even when this command writes nothing, so a second try goes where the first was sent.
// `sidecar` is what a file keeps that the reply leaves out. Changes from `--with` that leave a part that
// can't be drawn write nothing, whichever part it is, so a batch never gathers a broken design. One that
// draws all the same, such as an arch with a kink, is written, and the reply says what it raised
function onOutput(args: Args, root: string, write: (design: ViolinFamilyRecipe, out: Output, about: Reply, sidecar: Reply) => Reply): Reply {
  let file = args.flags['design'] as string | undefined;
  if (file !== undefined) {
    let out = readOutput(args.flags);
    let { design, defaults } = openDesign(file);
    let varied = varyDesign(design, args.changes, {});
    let about = { design: file, defaults, ...(varied && { with: varied.changes }) };
    if (varied?.raised.some(f => f.unsolved.length)) return { ...about, raised: varied.raised, failures: varied.raised, files: null };
    return { ...about, ...(varied && { raised: varied.raised, cleared: varied.cleared }), ...write(design, out, about, {}) };
  }
  return onWorkspace(args, root, name => {
    let out = readOutput(args.flags, readOutputDir(root, name));
    if (args.flags['output'] !== undefined) rememberOutputDir(root, name, out.dir);
    let design = readWorking(root, name);
    let varied = withChecks(root, name, held => varyDesign(design, args.changes, held));
    let about = { ...describeWorkspace(root, name), ...(varied && { with: varied.changes }) };
    if (varied?.raised.some(f => f.unsolved.length)) return { ...about, raised: varied.raised, failures: varied.raised, files: null };
    let diff = diffParams(readParams(root, name, ORIGINAL), JSON.parse(JSON.stringify(design.params)));
    return { ...about, ...(varied && { raised: varied.raised, cleared: varied.cleared }), ...write(design, out, about, { diff }) };
  });
}

// checked before the workspace is made, so a design the solvers choke on never starts one
function begin(root: string, name: string, design: ViolinFamilyRecipe, defaults: string[]): Reply {
  let found: HeldChecks = {};
  let failures = checkDesign(design.params, found);
  startWorkspace(root, name, design);
  withLock(root, name, () => withChecks(root, name, held => Object.assign(held, found)));
  return { ...describeWorkspace(root, name), defaults, failures };
}

interface Checked { params: ViolinFamilyParams; raised: Failure[]; cleared: Failure[]; failures: Failure[] }

// a changed design as it would read back from its file, and what the change did to its failures;
// refuses a change the solvers choke on
function checkChanged(was: ViolinFamilyParams, design: ViolinFamilyRecipe, held: HeldChecks): Checked {
  let before: Failure[] = [];
  try {
    before = checkDesign(was, held);
  } catch {
    // a design already past inspecting can still be mended; every failure left then counts as raised
  }
  let params: ViolinFamilyParams;
  let failures: Failure[];
  try {
    params = parseDesign(serialize(design), WORKING).params;
    failures = checkDesign(params, held);
  } catch (e) {
    throw new CliError('breaksDesign', { reason: String((e as Error).message) });
  }
  return { params, ...compareFailures(before, failures), failures };
}

// writes a changed design once it has been checked, so a change that breaks it never lands
function commitDesign(root: string, name: string, design: ViolinFamilyRecipe): Checked {
  let checked = withChecks(root, name, held => checkChanged(readWorking(root, name).params, design, held));
  writeWorking(root, name, design);
  return checked;
}

function run(args: Args): Reply {
  let root = outRoot();
  let word = args.positional[0];
  if (ON_WORKSPACE.has(args.command ?? '') && args.flags['design'] !== undefined) throw new CliError('workspaceOnly', { command: args.command });
  if (args.changes.length && !TAKES_WITH.has(args.command ?? '')) throw new CliError('withNotTaken', { command: args.command });
  switch (args.command) {
    case 'new': {
      if (!word) return { starts: listStarts() };
      let name = checkName(word);
      let start = args.positional[1];
      let starts = listStarts().map(s => s.name);
      if (!start) throw new CliError('needsStart', { name, starts });
      if (start !== 'blank' && !findTemplate(start)) throw new CliError('noSuchStart', { start, starts });
      let { design, defaults } = openDesign(start);
      design.fileName = name;
      return begin(root, name, design, defaults);
    }
    case 'open': {
      if (!word) throw new CliError('needsFile');
      let name = checkName(args.positional[1] ?? basename(word).replace(/\.json$/i, ''));
      let design = readDesignFile(word);
      return begin(root, name, design, seedDesign(design));
    }
    case 'use': {
      if (!word) return { workspaces: listWorkspaces(root) };
      useWorkspace(root, word);
      return { ...describeWorkspace(root, word) };
    }
    case 'status':
      return onWorkspace(args, root, name => {
        let state = describeWorkspace(root, name);
        let differs = diffParams(readParams(root, name, state.checkedOut), readParams(root, name, WORKING)).length;
        return { ...state, differs, output: readOutputDir(root, name), failures: withChecks(root, name, held => checkDesign(readWorking(root, name).params, held)) };
      });
    case 'snapshot': {
      if (!word) return onWorkspace(args, root, name => ({
        ...describeWorkspace(root, name),
        snapshots: listSnapshots(root, name).map(s => ({ ...s, differs: diffParams(readParams(root, name, ORIGINAL), readParams(root, name, s.name)).length })),
      }));
      let snapshot = checkName(word);
      return onWorkspace(args, root, name => {
        snapshotWorking(root, name, snapshot);
        return { ...describeWorkspace(root, name), snapshot };
      });
    }
    case 'checkout': {
      if (!word) throw new CliError('needsName');
      return onWorkspace(args, root, name => {
        let before = readParams(root, name, WORKING);
        let { discarded } = checkoutDesign(root, name, word);
        let paths = diffParams(before, readParams(root, name, WORKING)).map(c => c.path);
        return { ...describeWorkspace(root, name), discarded, changes: diffParams(before, readParams(root, name, WORKING)) };
      });
    }
    case 'set': {
      let assignments = parseAssignments(args.positional);
      return onWorkspace(args, root, name => {
        let design = readWorking(root, name);
        let { params, changes } = applyAssignments(design.params, assignments);
        design.params = params;
        let { raised, cleared, failures } = commitDesign(root, name, design);
        return { ...describeWorkspace(root, name), changes, raised, cleared, failures };
      });
    }
    case 'graduate': {
      let plate = checkPlate(word);
      let steps = parseSteps(args.positional.slice(1));
      return onWorkspace(args, root, name => {
        let design = readWorking(root, name);
        let seeded = seedGraduation(design.params);
        let was = calcReadingRange(design.params, plate);
        applySteps(design.params, plate, steps);
        let { params, raised, cleared, failures } = commitDesign(root, name, design);
        return { ...describeWorkspace(root, name), plate, seeded, before: was, after: calcReadingRange(params, plate), raised, cleared, failures };
      });
    }
    case 'move': {
      let move = readMove(word, args.flags);
      return onWorkspace(args, root, name => {
        let design = readWorking(root, name);
        let { split, changes } = applyMove(design.params, move);
        let { raised, cleared, failures } = commitDesign(root, name, design);
        return { ...describeWorkspace(root, name), split, changes, raised, cleared, failures };
      });
    }
    case 'mesh':
      return onOutput(args, root, (design, out, about, sidecar) => {
        let options = readMeshOptions(design.params, word, args.flags);
        return { ...writeMesh(design.params, design.fileName, options, out, { ...about, ...sidecar, provenance: PROVENANCE }), options };
      });
    case 'modes':
      return onOutput(args, root, (design, out, about, sidecar) => {
        let options = readMeshOptions(design.params, word, args.flags);
        return { ...writeModes(design, options, out, { ...about, ...sidecar, provenance: PROVENANCE }), options };
      });
    case 'export': {
      let sheets = readSheets(args.positional);
      return onOutput(args, root, (design, out) => writeSheets(design.params, design.fileName, sheets, out));
    }
    case 'diff':
      return onWorkspace(args, root, name => {
        let between = args.positional.length > 1 ? [args.positional[0], args.positional[1]] : [args.positional[0] ?? ORIGINAL, WORKING];
        return { ...describeWorkspace(root, name), between, changes: diffParams(readParams(root, name, between[0]), readParams(root, name, between[1])) };
      });
    case 'undo':
      return onWorkspace(args, root, name => {
        let { before, after } = undoWorking(root, name);
        let changes = diffParams(JSON.parse(before).params, JSON.parse(after).params);
        return { ...describeWorkspace(root, name), changes };
      });
    case 'save': {
      if (!word) throw new CliError('needsFile');
      return onWorkspace(args, root, name => {
        let saved = saveWorking(root, name, word, args.flags['force'] === true);
        return { ...describeWorkspace(root, name), saved };
      });
    }
    case 'help':
      return { params: describeParams(word) };
    case 'inspect':
      return onDesign(args, root, inspectDesign);
    case 'section': {
      let plate = checkPlate(word);
      let cut = readCut(args.positional[1]);
      let step = readStep(args.flags['step']);
      return onDesign(args, root, p => ({ section: readSection(p, plate, cut, step) }));
    }
    case 'get': {
      if (!word) return onDesign(args, root, p => ({ path: null, value: p }));
      let path = readPath(word);
      return onDesign(args, root, p => ({ path, value: valueAtPath(p, path) }));
    }
    default:
      throw new CliError('unknownCommand', { command: args.command });
  }
}

// a param's line, with the words it can take where it picks from a list
function describeParams(path: string): (ParamHelp & { allowed?: string[] })[] {
  let lines = readParamHelp(path);
  let words = listAllowed();
  return lines.map(line => {
    let allowed = words.get(line.path);
    return allowed ? { ...line, allowed } : line;
  });
}

function printHelp(command: CommandName | undefined): void {
  if (command) {
    let c: CommandHelp = HELP.commands[command];
    let lines = [paintSyntax(`cremona ${c.usage}`), '', `  ${paint(wrap(c.summary, 2))}`];
    if (c.details) lines.push('', ...listOptions(c.details));
    if (c.example) lines.push('', `  ${paintSyntax(c.example)}`);
    console.log(lines.join('\n'));
    return;
  }
  let lines = [TAGLINE, '', ink('heading', HELP.headings.usage), `  ${paintSyntax(HELP.usage)}`];
  for (let [group, names] of Object.entries(HELP.groups)) {
    lines.push('', ink('heading', group));
    for (let name of names) lines.push(`  ${ink('command', name.padEnd(12))}${paint(HELP.commands[name as CommandName].brief)}`);
  }
  lines.push('', paint(HELP.more), '', ink('heading', HELP.headings.options));
  lines.push(...listOptions(HELP.options));
  console.log(lines.join('\n'));
}

function listOptions(options: Record<string, string>): string[] {
  let width = Math.max(...Object.keys(options).map(o => o.length)) + 5;
  return Object.entries(options).map(([option, text]) => `  ${paintSyntax(option)}${' '.repeat(width - option.length - 2)}${paint(wrap(text, width))}`);
}

function printLanding(): void {
  let lines = [...paintHeader(), TAGLINE];
  let steps = Object.entries(LANDING.steps);
  let margin = Math.max(...steps.map(([step]) => step.length)) + 4;
  let width = Math.max(...steps.flatMap(([, commands]) => commands.map(([command]) => command.length))) + 3;
  for (let [step, commands] of steps) {
    lines.push('');
    for (let [i, [command, means]] of commands.entries()) {
      lines.push(`  ${ink('heading', (i ? '' : step).padEnd(margin - 2))}${paintSyntax(command)}${' '.repeat(width - command.length)}${paint(means)}`);
    }
  }
  console.log([...lines, '', paint(LANDING.more)].join('\n'));
}

function paintChange(c: Change): string {
  return `  ${ink('path', c.path)}  ${paintJson(c.from)} ${ink('dim', '→')} ${paintJson(c.to)}`.replace(/\s*\n\s*/g, ' ');
}

function printTable(reply: Record<string, any>): void {
  let lines: string[] = [];
  if (reply['workspace']) lines.push(paint(TABLE.workspace(reply['workspace'], reply['checkedOut'], reply['changed'])));
  if (reply['defaults']?.length) lines.push(paint(TABLE.defaults(reply['defaults'])));
  if (reply['discarded']) lines.push(TABLE.discarded);
  if (reply['saved']) lines.push(paint(TABLE.saved(reply['saved'])));
  if (reply['snapshot']) lines.push(paint(TABLE.snapshotted(reply['snapshot'])));
  for (let [list, none] of [['workspaces', TABLE.noWorkspaces], ['snapshots', TABLE.noSnapshots]] as const) {
    if (!reply[list]) continue;
    if (!reply[list].length) lines.push(ink('dim', none));
    for (let item of reply[list]) lines.push(`${item.current || item.checkedOut ? ink('ok', '*') : ' '} ${ink('path', item.name)}${item.differs === undefined ? '' : '  ' + paint(TABLE.differs(item.differs))}`);
  }
  if (reply['starts']) {
    let width = Math.max(...reply['starts'].map((s: any) => s.name.length)) + 2;
    for (let s of reply['starts']) lines.push(`${ink('path', s.name.padEnd(width))}${s.title}. ${ink('dim', s.about)}`);
    lines.push('', paint(TABLE.starts));
  }
  if (reply['with']) lines.push(TABLE.with);
  for (let c of reply['with'] ?? []) lines.push(paintChange(c));
  if (reply['options']) lines.push(paint(TABLE.mesh(reply['options'].part, reply['options'].step, reply['options'].modes, reply['nodes'])));
  for (let [i, hz] of (reply['frequencies'] ?? []).entries()) lines.push(paint(TABLE.mode(i + 1, hz)));
  for (let warning of reply['warnings'] ?? []) lines.push(TABLE.warning(warning));
  for (let file of Object.values<string>(reply['files'] ?? {})) lines.push(paint(TABLE.wrote(file)));
  if (reply['skipped']?.length) lines.push(paint(TABLE.skipped(reply['skipped'])));
  if (reply['split']?.length) lines.push(paint(TABLE.split(reply['split'])));
  if (reply['seeded']) lines.push(TABLE.seededGraduation);
  if (reply['plate']) {
    for (let side of ['before', 'after'] as const) lines.push(paint(TABLE.readings(TABLE[side], reply[side].points, reply[side].min, reply[side].max)));
  }
  if (reply['between']) lines.push(paint(TABLE.between(reply['between'][0], reply['between'][1])));
  for (let c of reply['changes'] ?? []) lines.push(paintChange(c));
  for (let [list, role, label] of [['raised', 'fail', TABLE.raised], ['cleared', 'ok', TABLE.cleared]] as const) {
    for (let f of reply[list] ?? []) lines.push(`  ${ink(role, label)} ${ink('path', f.stage)}  ${f.message}`);
  }
  if (reply['differs'] !== undefined) lines.push(paint(TABLE.differs(reply['differs'])));
  if (reply['output']) lines.push(paint(TABLE.output(reply['output'])));
  for (let line of reply['params'] ?? []) lines.push(`${ink('path', line.path)}${line.unit ? `  ${ink('dim', line.unit)}` : ''}`, `    ${paint(line.means)}${line.allowed ? ' ' + paint(TABLE.allowed(line.allowed)) : ''}`);
  if (reply['section']) lines.push(...listSection(reply['section']));
  if ('value' in reply) {
    let { rows, shut } = paintParams(reply['value']);
    lines.push(...rows);
    if (shut) lines.push('', paint(TABLE.groups));
  }
  if (reply['stages']) {
    let width = Math.max(...Object.keys(reply['stages']).map(s => s.length)) + 2;
    for (let [stage, s] of Object.entries<any>(reply['stages'])) {
      let status = !s.seeded ? ink('dim', TABLE.notSeeded) : s.solves ? ink('ok', TABLE.solves) : ink('fail', TABLE.failures(s.failures));
      lines.push(ink('path', stage.padEnd(width)) + status);
    }
  }
  let listed = new Set<string>((reply['raised'] ?? []).map((f: any) => f.stage + f.message));
  for (let f of (reply['failures'] ?? []).filter((f: any) => !listed.has(f.stage + f.message))) lines.push(`  ${ink('fail', '✗')} ${ink('path', f.stage)}  ${f.message}`);
  if (reply['files'] === null) lines.push(TABLE.nothingWritten);
  let r = reply['readouts'];
  for (let side of ['top', 'back']) {
    let a = r?.arching?.[side];
    if (a) lines.push(paint(TABLE.plate(side, a.long.height, a.long.peak, r.graduation?.[side].points ?? 0, r.grams?.[side] ?? null)));
  }
  let at = r?.positions;
  if (at?.bridge || at?.soundPost || at?.bassBar) lines.push(ink('dim', TABLE.positions));
  if (at?.bridge) lines.push(paint(TABLE.bridge(at.bridge.y, at.bridge.bassEdge, at.bridge.trebleEdge)));
  if (at?.soundPost) lines.push(paint(TABLE.soundPost(at.soundPost.x, at.soundPost.y, at.soundPost.diameter)));
  if (at?.bassBar) lines.push(paint(TABLE.bassBar(at.bassBar.lowerEnd, at.bassBar.upperEnd)));
  console.log(lines.join('\n'));
}

function listSection(s: ReturnType<typeof readSection>): string[] {
  let lines = [paint(TABLE.cut(s.plate, s.cut)), paint(TABLE.peak(s.cut, s.peak.at, s.peak.height, s.fullness))];
  for (let [end, l] of Object.entries(s.landings ?? {})) lines.push(paint(TABLE.landing(s.cut, end, l.at, l.height, l.kink)));
  let row = (cells: string[]) => cells.map(cell => cell.padStart(11)).join('');
  lines.push('', ink('dim', row([s.cut === 'long' ? 'y' : 'x', ...TABLE.sectionColumns])));
  for (let q of s.points) lines.push(row([q.at, q.outside, q.inside, q.thickness].map(v => (v === null ? '-' : v.toFixed(2)))));
  return lines;
}

function isCommand(name: string | undefined): name is CommandName {
  return !!name && Object.hasOwn(HELP.commands, name);
}

function main(): number {
  let args = parseArgs(process.argv.slice(2));
  let table = !!process.stdout.isTTY;
  if (!args.command && !args.flags['help']) {
    printLanding();
    return 0;
  }
  if (args.command === 'help' || args.flags['help']) {
    let asked = args.command === 'help' ? args.positional[0] : args.command;
    // a word after `help` that is no command names a param
    if (args.command !== 'help' || !asked || isCommand(asked)) {
      printHelp(isCommand(asked) ? asked : undefined);
      return 0;
    }
  }
  try {
    checkFlags(args.flags);
    let reply = run(args);
    let failed = Array.isArray(reply['failures']) && reply['failures'].length > 0;
    if (table) printTable(reply);
    else console.log(JSON.stringify({ cremona: PROVENANCE, ...reply }));
    return failed ? 1 : 0;
  } catch (thrown) {
    let e = thrown instanceof CliError ? thrown : new CliError('unexpected', { reason: String((thrown as Error)?.message ?? thrown) });
    if (e !== thrown) console.error(thrown);
    let message = ERRORS[e.code](e.detail);
    if (table) console.error(`${ink('fail', '✗')} ${paint(message)}`);
    else console.log(JSON.stringify({ cremona: PROVENANCE, error: e.code, message: plain(message), ...e.detail }));
    return 2;
  }
}

process.exitCode = main();
