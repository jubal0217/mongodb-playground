import { readFile, resolvePath, writeFile } from '../fs';
import type { Cmd } from '../shell/run';

export const cat: Cmd = (c) => {
  const files = c.argv.slice(1);
  const opts = files.filter((f) => f.startsWith('-') && f !== '-');
  if (opts.length) {
    c.info(`(cat ${opts.join(' ')} isn't simulated yet)`);
    return 1;
  }
  if (!files.length) files.push('-');
  let status = 0;
  for (const f of files) {
    if (f === '-') {
      c.out(c.stdin);
      continue;
    }
    const r = readFile(c.s.host, resolvePath(c.s.host, f), c.user);
    if ('error' in r) {
      c.err(`cat: ${f}: ${r.error}\n`);
      if (r.error === 'Permission denied') {
        c.note(`${c.user} can't read ${f}. Read it as root: sudo cat ${f}`, 'info');
      }
      status = 1;
    } else c.out(r.content);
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
  for (const f of files) {
    const e = writeFile(c.s.host, resolvePath(c.s.host, f), c.stdin, append, c.user);
    if (e) {
      c.err(`tee: ${f}: ${e}\n`);
      if (e === 'Permission denied') {
        c.note(
          `${c.user} can't write to ${f}. Put sudo before tee: ... | sudo tee ${append ? '-a ' : ''}${f}`,
        );
      }
      status = 1;
    }
  }
  c.out(c.stdin);
  return status;
};

export const clear: Cmd = (c) => {
  c.s.screen.lines = [];
  c.s.screen.open = false;
  c.s.cleared = true;
  return 0;
};
