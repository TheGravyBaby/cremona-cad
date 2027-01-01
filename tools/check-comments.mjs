// Fails when a file has more over-long comment blocks than tools/comment-baseline.json allows it.
//   npm run check:comments [-- --list <path prefix> | --update]
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const LIMIT = 2;
const CITED_LIMIT = 4;
const CITATION = /https?:\/\/|\(\d{4}\)/;

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const BASELINE = 'tools/comment-baseline.json';

function calcCommentRanges(file, src) {
  if (/\.(html|css)$/.test(file)) {
    const pattern = file.endsWith('.html') ? /<!--[\s\S]*?-->/g : /\/\*[\s\S]*?\*\//g;
    return [...src.matchAll(pattern)].map((m) => ({ pos: m.index, end: m.index + m[0].length }));
  }
  const source = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true);
  const ranges = new Map();
  const walk = (node) => {
    for (const r of ts.getLeadingCommentRanges(src, node.pos) ?? []) ranges.set(r.pos, r);
    for (const r of ts.getTrailingCommentRanges(src, node.end) ?? []) ranges.set(r.pos, r);
    for (const child of node.getChildren(source)) if (!ts.isJSDoc(child)) walk(child);
  };
  walk(source);
  return [...ranges.values()].sort((a, b) => a.pos - b.pos);
}

// comments on consecutive lines of their own count as one block
function calcLongBlocks(file) {
  const src = readFileSync(file, 'utf8');
  const blocks = [];
  for (const { pos, end } of calcCommentRanges(file, src)) {
    const first = src.slice(0, pos).split('\n').length;
    const last = src.slice(0, end).split('\n').length;
    const alone = src.slice(src.lastIndexOf('\n', pos) + 1, pos).trim() === '';
    const prev = blocks.at(-1);
    if (prev?.alone && alone && first === prev.last + 1) {
      prev.last = last;
      prev.text += '\n' + src.slice(pos, end);
    } else blocks.push({ first, last, alone, text: src.slice(pos, end) });
  }
  return blocks.filter(
    (b) => b.last - b.first + 1 > (CITATION.test(b.text) ? CITED_LIMIT : LIMIT),
  );
}

const files = execSync('git ls-files --cached --others --exclude-standard', { encoding: 'utf8' })
  .split('\n')
  .filter((f) => /\.(ts|mjs|js|html|css)$/.test(f) && existsSync(f));
const [flag, prefix = ''] = process.argv.slice(2);

if (flag === '--list') {
  for (const file of files.filter((f) => f.startsWith(prefix)))
    for (const b of calcLongBlocks(file)) console.log(`${file}:${b.first}-${b.last}`);
} else {
  const counts = {};
  for (const file of files) {
    const n = calcLongBlocks(file).length;
    if (n) counts[file] = n;
  }
  if (flag === '--update') {
    writeFileSync(BASELINE, JSON.stringify(counts, null, 2) + '\n');
  } else {
    const allowed = JSON.parse(readFileSync(BASELINE, 'utf8'));
    const over = Object.keys(counts).filter((f) => counts[f] > (allowed[f] ?? 0));
    for (const file of over) {
      console.error(`${file}: ${counts[file]} long comment blocks, ${allowed[file] ?? 0} allowed`);
      for (const b of calcLongBlocks(file)) console.error(`  lines ${b.first}-${b.last}`);
    }
    if (over.length) {
      console.error(`A comment is ${LIMIT} lines at most, ${CITED_LIMIT} with a citation.`);
      process.exit(1);
    }
  }
}
