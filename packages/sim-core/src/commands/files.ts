import { readFile, resolvePath, writeFile } from '../fs';
import type { Cmd } from '../shell/run';
import { quoteIfNeeded } from './fileops';

export const cat: Cmd = (c) => {
  const files = c.argv.slice(1);
  const opts = files.filter((f) => f.startsWith('-') && f !== '-');
  const number = opts.length > 0 && opts.every((o) => o === '-n' || o === '--number');
  if (opts.length && !number) {
    c.info(`(cat ${opts.join(' ')} isn't simulated yet)`);
    return 1;
  }
  const names = files.filter((f) => !opts.includes(f));
  if (!names.length) names.push('-');
  let status = 0;
  let line = 0;
  // cat -n numbers lines across all the files, right-aligned in 6 columns and a tab.
  const out = (text: string) =>
    c.out(
      number
        ? text.replace(
            /^(?=.)|(?<=\n)(?=.)|^(?=\n)|(?<=\n)(?=\n)/gs,
            () => `${String(++line).padStart(6)}\t`,
          )
        : text,
    );
  for (const f of names) {
    if (f === '-') {
      out(c.stdin);
      continue;
    }
    const r = readFile(c.s.host, resolvePath(c.s.host, f), c.user);
    if ('error' in r) {
      c.err(`cat: ${quoteIfNeeded(f)}: ${r.error}\n`);
      if (r.error === 'Permission denied') {
        c.note(`${c.user} can't read ${f}. Read it as root: sudo cat ${f}`, 'info');
      }
      status = 1;
    } else out(r.content);
  }
  return status;
};

export const tee: Cmd = (c) => {
  let append = false;
  const files: string[] = [];
  for (const a of c.argv.slice(1)) {
    if (a === '-a' || a === '--append') append = true;
    else if (a.startsWith('-') && a !== '-') {
      c.info(`(tee ${a} isn't simulated yet)`);
      return 1;
    } else files.push(a);
  }
  let status = 0;
  // A file that doesn't open is reported at once; a setting the kernel refuses, after the output.
  const late: string[] = [];
  for (const f of files) {
    const e = writeFile(c.s.host, resolvePath(c.s.host, f), c.stdin, append, c.user);
    if (e) {
      if (e === 'Invalid argument' || e === 'Input/output error') late.push(`tee: ${f}: ${e}\n`);
      else c.err(`tee: ${f}: ${e}\n`);
      if (e === 'Permission denied') {
        c.note(
          `${c.user} can't write to ${f}. Put sudo before tee: ... | sudo tee ${append ? '-a ' : ''}${f}`,
        );
      }
      status = 1;
    }
  }
  c.out(c.stdin);
  late.forEach((line) => c.err(line));
  return status;
};

export const clear: Cmd = (c) => {
  c.s.screen.lines = [];
  c.s.screen.open = false;
  c.s.cleared = true;
  return 0;
};
