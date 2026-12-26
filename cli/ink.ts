// The terminal's colours: one per kind of syntax, so a flag reads as a flag wherever it appears, and
// one each for a stage that draws, a failure and what is secondary. Messages mark syntax with
// backticks and never name a colour; this file reads the marks. Colour only reaches a terminal:
// never JSON, never a pipe unless FORCE_COLOR asks, never with NO_COLOR set.

import { HEADER, HELP } from './messages';

// 256-colour SGR codes
const ROLES = {
  command: '1;38;5;75',
  flag: '38;5;179',
  placeholder: '3;38;5;146',
  path: '38;5;80',
  value: '38;5;213',
  file: '4;38;5;152',
  ok: '38;5;114',
  fail: '38;5;203',
  dim: '38;5;244',
  heading: '1',
};

export type Role = keyof typeof ROLES;

// the header's letters run gold to brown down its rows, as a varnish does; its hairlines are darker
const HEADER_RAMP = [222, 214, 208, 166];
const HEADER_SHADOW = 94;

const env = process.env;
export const COLOUR = !env['NO_COLOR'] && (env['FORCE_COLOR'] !== undefined ? env['FORCE_COLOR'] !== '0' : !!process.stdout.isTTY);

export function ink(role: Role, text: string): string {
  return COLOUR ? `\x1b[${ROLES[role]}m${text}\x1b[0m` : text;
}

// the words of a message without its marks, for JSON
export function plain(message: string): string {
  return message.replace(/`([^`]+)`/g, '$1');
}

// a message with each marked span coloured by what it holds
export function paint(message: string): string {
  return message.replace(/`([^`]+)`/g, (_, span: string) => paintSyntax(span));
}

const COMMANDS = new Set<string>(['cremona', ...Object.keys(HELP.commands)]);

// a run of syntax, word by word: what a usage line is throughout, and a marked span within prose
export function paintSyntax(span: string): string {
  return span.split(/(\s+)/).map(word => (/^\s*$/.test(word) ? word : paintWord(word))).join('');
}

function paintWord(word: string): string {
  let optional = word.match(/^\[(.*)\]$/);
  if (optional) return ink('dim', '[') + paintWord(optional[1]) + ink('dim', ']');
  if (word.length > 1 && word.endsWith(',')) return paintWord(word.slice(0, -1)) + ink('dim', ',');
  if (/^-[a-z-]/i.test(word)) {
    let [flag, value] = word.split(/=(.*)/s);
    return value === undefined ? ink('flag', flag) : ink('flag', flag) + ink('dim', '=') + paintWord(value);
  }
  if (/^<.*>$/.test(word)) return ink('placeholder', word);
  if (COMMANDS.has(word)) return ink('command', word);
  let assignment = word.match(/^([^=]+)=(.*)$/s);
  if (assignment) return ink('path', assignment[1]) + ink('dim', '=') + paintWord(assignment[2]);
  if (/\.json$|\//.test(word)) return ink('file', word);
  if (/[.[]/.test(word) && !/^-?[\d.]+%?$/.test(word)) return ink('path', word);
  return ink('value', word);
}

export function paintHeader(): string[] {
  let width = HEADER[0].length;
  if ((process.stdout.columns ?? (Number(env['COLUMNS']) || width)) < width) return [];
  return HEADER.map((row, i) => row.replace(/[█▀▄▌▐▖▗▘▝▙▛▜▟◆]+|[^█▀▄▌▐▖▗▘▝▙▛▜▟◆ ]+/g, run => shade(/^[█▀▄▌▐▖▗▘▝▙▛▜▟◆]/.test(run) ? HEADER_RAMP[i] : HEADER_SHADOW, run)));
}

function shade(colour: number, run: string): string {
  return COLOUR ? `\x1b[38;5;${colour}m${run}\x1b[0m` : run;
}

// a value laid out as JSON for people: keys as paths, leaves as values, punctuation dim
export function paintJson(value: unknown, indent = ''): string {
  let inner = indent + '  ';
  if (Array.isArray(value)) {
    if (!value.length) return ink('dim', '[]');
    return ink('dim', '[') + '\n' + value.map(v => inner + paintJson(v, inner)).join(ink('dim', ',') + '\n') + '\n' + indent + ink('dim', ']');
  }
  if (value !== null && typeof value === 'object') {
    let entries = Object.entries(value);
    if (!entries.length) return ink('dim', '{}');
    let lines = entries.map(([k, v]) => inner + ink('path', JSON.stringify(k)) + ink('dim', ': ') + paintJson(v, inner));
    return ink('dim', '{') + '\n' + lines.join(ink('dim', ',') + '\n') + '\n' + indent + ink('dim', '}');
  }
  return ink('value', JSON.stringify(value) ?? 'undefined');
}

function calcColumns(): number {
  return process.stdout.columns ?? (Number(env['COLUMNS']) || 80);
}

// a message broken to the terminal's width, its lines after the first set in by `indent`. Its marks
// take no room, and stay for paint()
export function wrap(message: string, indent: number): string {
  let room = Math.max(calcColumns() - indent, 30);
  let rows = [''];
  for (let word of message.split(' ')) {
    let row = rows[rows.length - 1];
    if (row && (row + ' ' + word).replaceAll('`', '').length > room) rows.push(word);
    else rows[rows.length - 1] = row ? `${row} ${word}` : word;
  }
  return rows.join('\n' + ' '.repeat(indent));
}

// a design at a glance: each group's name, then its own values run on across the terminal, to two
// decimals, and the groups inside it named and left shut
export function paintGroups(params: object): string[] {
  let columns = calcColumns();
  let entries = Object.entries(params);
  let margin = Math.max(...entries.map(([name]) => name.length)) + 2;
  return entries.flatMap(([name, group]) => {
    let rows = [''];
    let used = margin;
    for (let [key, value] of Object.entries(group)) {
      let shut = value !== null && typeof value === 'object';
      let text = shut ? '…' : JSON.stringify(typeof value === 'number' ? Math.round(value * 100) / 100 : value);
      let width = key.length + 1 + text.length + 2;
      if (used + width > columns && used > margin) {
        rows.push('');
        used = margin;
      }
      rows[rows.length - 1] += `${key} ${ink(shut ? 'dim' : 'value', text)}  `;
      used += width;
    }
    return rows.map((row, i) => ink('path', (i ? '' : name).padEnd(margin)) + row.trimEnd());
  });
}
