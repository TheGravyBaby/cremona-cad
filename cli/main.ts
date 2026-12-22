// The CLI's entry: reads the command line, runs one command, prints one reply: a table in a
// terminal, JSON anywhere else, either forced with `--table` or `--json`. Exit 0 when it ran clean,
// 1 when the design has failures, 2 when the command itself could not run. Its words are in
// messages.ts, its colours in ink.ts.
// the panels carry Angular decorators; with the JIT compiler loaded they are declared, never built
import '@angular/compiler';
import { Args, parseArgs } from './args';
import { calcProvenance, CliError, loadDesign, valueAtPath } from './design';
import { inspectDesign } from './inspect';
import { CommandName, ERRORS, HELP, TABLE, tagline } from './messages';
import { ink, paint, paintHeader, paintJson, paintSyntax, plain } from './ink';

function designFlag(args: Args): string {
  let d = args.flags['design'];
  if (typeof d !== 'string') throw new CliError('needsDesign');
  return d;
}

function run(args: Args): { reply: Record<string, unknown>; failed: boolean } {
  switch (args.command) {
    case 'inspect': {
      let design = designFlag(args);
      let result = inspectDesign(loadDesign(design).params);
      return { reply: { design, ...result }, failed: result.failures.length > 0 };
    }
    case 'get': {
      let path = args.positional[0];
      if (!path) throw new CliError('needsPath');
      let design = designFlag(args);
      return { reply: { design, path, value: valueAtPath(loadDesign(design).params, path) }, failed: false };
    }
    default:
      throw new CliError('unknownCommand', { command: args.command });
  }
}

function printHelp(version: string, command: CommandName | undefined): void {
  if (command) {
    let c = HELP.commands[command];
    console.log(`${paintSyntax(`cremona ${c.usage}`)}\n\n  ${paint(c.summary)}`);
    return;
  }
  let lines = [...paintHeader(), paint(tagline(version)), ''];
  lines.push(ink('heading', HELP.headings.usage), `  ${paintSyntax(HELP.usage)}`, '');
  lines.push(ink('heading', HELP.headings.commands));
  for (let c of Object.values(HELP.commands)) lines.push(`  ${paintSyntax(c.usage)}`, `      ${paint(c.summary)}`);
  lines.push('', ink('heading', HELP.headings.options));
  let width = Math.max(...Object.keys(HELP.options).map(o => o.length));
  for (let [option, text] of Object.entries(HELP.options)) lines.push(`  ${paintSyntax(option)}${' '.repeat(width - option.length + 3)}${paint(text)}`);
  console.log(lines.join('\n'));
}

function printTable(reply: Record<string, any>): void {
  if (!reply['stages']) {
    console.log(paintJson(reply['value']));
    return;
  }
  let lines: string[] = [];
  let width = Math.max(...Object.keys(reply['stages']).map(s => s.length)) + 2;
  for (let [stage, s] of Object.entries<any>(reply['stages'])) {
    let status = !s.seeded ? ink('dim', TABLE.notSeeded) : s.solves ? ink('ok', TABLE.solves) : ink('fail', TABLE.failures(s.failures));
    lines.push(ink('path', stage.padEnd(width)) + status);
  }
  for (let f of reply['failures']) lines.push(`  ${ink('fail', '✗')} ${ink('path', f.stage)}  ${f.message}`);
  let r = reply['readouts'];
  for (let side of ['top', 'back']) {
    let a = r.arching?.[side];
    if (a) lines.push(paint(TABLE.plate(side, a.long.height, a.long.peak, r.graduation?.[side].points ?? 0, r.grams?.[side] ?? null)));
  }
  console.log(lines.join('\n'));
}

function isCommand(name: string | undefined): name is CommandName {
  return !!name && Object.hasOwn(HELP.commands, name);
}

function main(): number {
  let args = parseArgs(process.argv.slice(2));
  let provenance = calcProvenance();
  let table = args.flags['table'] === true || (args.flags['json'] !== true && !!process.stdout.isTTY);
  if (args.flags['version']) {
    console.log(table ? paint(`\`${provenance.version}\` ${provenance.commit ?? ''}`) : JSON.stringify(provenance));
    return 0;
  }
  if (args.command === 'help' || args.flags['help'] || !args.command) {
    let asked = args.command === 'help' ? args.positional[0] : args.command;
    printHelp(provenance.version, isCommand(asked) ? asked : undefined);
    return 0;
  }
  try {
    let { reply, failed } = run(args);
    if (table) printTable(reply);
    else console.log(JSON.stringify({ cremona: provenance, ...reply }));
    return failed ? 1 : 0;
  } catch (e) {
    if (!(e instanceof CliError)) throw e;
    let message = ERRORS[e.code](e.detail);
    if (table) console.error(`${ink('fail', '✗')} ${paint(message)}`);
    else console.log(JSON.stringify({ cremona: provenance, error: e.code, message: plain(message), ...e.detail }));
    return 2;
  }
}

process.exitCode = main();
