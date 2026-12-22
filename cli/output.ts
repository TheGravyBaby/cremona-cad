// Where a command's files go and what they are called, the same for every command that writes them:
// into the folder the caller names, under the name they give, never over a file already there unless
// told to. The folder a workspace remembers is kept by workspace.ts.

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CliError } from './design';
import { NAME } from './workspace';

export interface Output {
  dir: string;
  // stands in for the name a command would give its files
  name?: string;
  force: boolean;
}

// `--output`, then the folder remembered, then the one the command was run in
export function readOutput(flags: Record<string, string | boolean>, remembered: string | null = null): Output {
  let name = flags['name'] as string | undefined;
  if (name !== undefined && !NAME.test(name)) throw new CliError('badFileName', { name });
  return { dir: resolve((flags['output'] as string | undefined) ?? remembered ?? '.'), name, force: flags['force'] === true };
}

// refuses the first file already there; a slow command asks before it starts
export function checkFree(out: Output, names: string[]): void {
  let taken = names.map(name => join(out.dir, name)).find(file => existsSync(file));
  if (taken && !out.force) throw new CliError('outputExists', { file: taken });
}

// writes the texts by file name, none of them if one is in the way, and returns their paths in order
export function writeOutput(out: Output, texts: [name: string, text: string][]): string[] {
  checkFree(out, texts.map(([name]) => name));
  return texts.map(([name, text]) => {
    let file = join(out.dir, name);
    try {
      mkdirSync(out.dir, { recursive: true });
      writeFileSync(file, text, { flag: out.force ? 'w' : 'wx' });
    } catch (e) {
      throw new CliError((e as NodeJS.ErrnoException).code === 'EEXIST' && existsSync(file) ? 'outputExists' : 'cannotWriteFile', { file });
    }
    return file;
  });
}
