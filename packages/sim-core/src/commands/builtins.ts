import { enterDir, logicalPath, resolvePath } from '../fs';
import { ulimit } from './settings';
import type { Cmd } from '../shell/run';
import { bash } from '../shell/run';

/** Backslash escapes as `echo -e` and printf read them. `stop` is set by `\c`. */
export function unescape(s: string, printf = false): { text: string; stop: boolean } {
  let text = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c !== '\\' || i + 1 >= s.length) {
      text += c;
      continue;
    }
    const n = s[++i]!;
    const simple: Record<string, string> = {
      n: '\n',
      t: '\t',
      r: '\r',
      a: '\x07',
      b: '\b',
      f: '\f',
      v: '\v',
      e: '\x1b',
      '\\': '\\',
    };
    if (printf) Object.assign(simple, { '"': '"', "'": "'" });
    const oct = printf ? /^[0-7]{1,3}/ : /^0[0-7]{0,3}/;
    const hex = /^x[0-9a-fA-F]{1,2}/.exec(s.slice(i));
    const octal = oct.exec(s.slice(i));
    if (Object.hasOwn(simple, n)) text += simple[n];
    else if (n === 'c') return { text, stop: true };
    else if (octal) {
      text += String.fromCharCode(parseInt(octal[0], 8) & 0xff);
      i += octal[0].length - 1;
    } else if (hex) {
      text += String.fromCharCode(parseInt(hex[0].slice(1), 16));
      i += hex[0].length - 1;
    } else text += '\\' + n;
  }
  return { text, stop: false };
}

export const echo: Cmd = (c) => {
  const args = c.argv.slice(1);
  let newline = true;
  let escapes = false;
  while (args[0] && /^-[neE]+$/.test(args[0])) {
    for (const f of args.shift()!.slice(1)) {
      if (f === 'n') newline = false;
      else escapes = f === 'e';
    }
  }
  let text = args.join(' ');
  if (escapes) {
    const r = unescape(text);
    text = r.text;
    if (r.stop) newline = false;
  }
  c.out(text + (newline ? '\n' : ''));
  return 0;
};

const pad = (s: string, width: number, left: boolean, fill = ' '): string =>
  left
    ? s.padEnd(width)
    : fill === '0' && /^[+-]/.test(s)
      ? s[0] + s.slice(1).padStart(width - 1, '0')
      : s.padStart(width, fill);

const DIRECTIVE = /^%([-+ #0]*)(\d*)(?:\.(\d*))?([sbdiucxXo%])/;

export const printf: Cmd = (c) => {
  const args = c.argv.slice(1);
  if (args[0] === '--') args.shift();
  const fmt = args.shift();
  if (fmt === undefined) {
    c.err(`${bash(c.s)}: printf: usage: printf [-v var] format [arguments]\n`);
    return 2;
  }
  let out = '';
  let status = 0;
  let used = 0;
  for (;;) {
    const before = used;
    for (let i = 0; i < fmt.length; i++) {
      if (fmt[i] === '\\') {
        const end = /^\\(?:[0-7]{1,3}|x[0-9a-fA-F]{1,2}|.)?/s.exec(fmt.slice(i))![0];
        out += unescape(end, true).text;
        i += end.length - 1;
        continue;
      }
      if (fmt[i] !== '%') {
        out += fmt[i];
        continue;
      }
      const d = DIRECTIVE.exec(fmt.slice(i));
      if (!d) {
        const bad = fmt[i + 1];
        c.out(out);
        c.err(
          bad
            ? `${bash(c.s)}: printf: \`${bad}': invalid format character\n`
            : `${bash(c.s)}: printf: \`%': missing format character\n`,
        );
        return 1;
      }
      i += d[0].length - 1;
      const [, flags = '', width = '', prec, conv] = d;
      if (conv === '%') {
        out += '%';
        continue;
      }
      const arg = args[used++] ?? '';
      let v: string;
      if (conv === 's') v = prec === undefined ? arg : arg.slice(0, Number(prec));
      else if (conv === 'b') {
        const r = unescape(arg);
        if (r.stop) {
          c.out(out + r.text);
          return status;
        }
        v = r.text;
      } else if (conv === 'c') v = arg.slice(0, 1);
      else {
        let n = 0;
        const num = /^([+-]?)(0x[0-9a-f]+|0[0-7]*|[1-9]\d*)$/i.exec(arg.trim());
        if (num) {
          const body = num[2]!;
          const base = /^0x/i.test(body) ? 16 : body.startsWith('0') ? 8 : 10;
          n = (num[1] === '-' ? -1 : 1) * parseInt(base === 16 ? body.slice(2) : body, base);
        } else if (/^['"]./.test(arg)) n = arg.codePointAt(1)!;
        else if (arg !== '') {
          c.err(`${bash(c.s)}: printf: ${arg}: invalid number\n`);
          status = 1;
        }
        n = Math.trunc(Number.isFinite(n) ? n : 0);
        const base = conv === 'x' || conv === 'X' ? 16 : conv === 'o' ? 8 : 10;
        v = (conv === 'u' && n < 0 ? BigInt.asUintN(64, BigInt(n)) : n).toString(base);
        if (conv === 'X') v = v.toUpperCase();
        if (base === 10 && n >= 0 && flags.includes('+')) v = '+' + v;
        else if (base === 10 && n >= 0 && flags.includes(' ')) v = ' ' + v;
      }
      const zero = flags.includes('0') && !flags.includes('-') && !'sbc'.includes(conv!);
      out += pad(v, Number(width), flags.includes('-'), zero ? '0' : ' ');
    }
    if (used >= args.length || used === before) break;
  }
  c.out(out);
  return status;
};

const pwd: Cmd = (c) => {
  const physical =
    c.argv
      .slice(1)
      .filter((a) => /^-[LP]$/.test(a))
      .pop() === '-P';
  c.out((physical ? resolvePath(c.s.host, '.') : c.s.host.shell.cwd) + '\n');
  return 0;
};

/** /usr/bin/pwd, which sudo runs. Unlike the builtin, it leaves symbolic links out. */
export const pwdProgram: Cmd = (c) => {
  const logical =
    c.argv
      .slice(1)
      .filter((a) => /^-[LP]$/.test(a))
      .pop() === '-L';
  c.out((logical ? c.s.host.shell.cwd : resolvePath(c.s.host, '.')) + '\n');
  return 0;
};

const cd: Cmd = (c) => {
  const sh = c.s.host.shell;
  const args = c.argv.slice(1);
  let physical = false;
  while (/^-[LPe]+$/.test(args[0] ?? '')) physical = /P[^L]*$/.test(args.shift()!);
  if (args[0] === '--') args.shift();
  if (args.length > 1) {
    c.err(`${bash(c.s)}: cd: too many arguments\n`);
    return 1;
  }
  const dash = args[0] === '-';
  const target = dash ? sh.oldCwd : (args[0] ?? sh.vars.HOME ?? sh.home);
  if (target === '') return 0;
  const real = resolvePath(c.s.host, logicalPath(c.s.host, target), true);
  const path = physical ? real : logicalPath(c.s.host, target);
  const e = enterDir(c.s.host, real, sh.user);
  if (e) {
    c.err(`${bash(c.s)}: cd: ${target}: ${e}\n`);
    return 1;
  }
  sh.oldCwd = sh.cwd;
  sh.cwd = path;
  if (dash) c.out(path + '\n');
  return 0;
};

/**
 * The two-line script bash's package has as /bin/cd. sudo finds it, so `sudo cd DIR` ends without
 * an error and leaves the learner's shell where it was, as recorded.
 */
export const cdProgram: Cmd = (c) => {
  const target = c.argv[1] ?? '~';
  const e = c.argv[1] ? enterDir(c.s.host, resolvePath(c.s.host, c.argv[1], true), c.user) : null;
  if (e) {
    c.err(`/bin/cd: line 2: cd: ${target}: ${e}\n`);
    return 1;
  }
  c.note(
    `cd changed directory in a process of its own, which ended right away, so your shell stays where it is. To work there as root, type sudo -i, then cd ${target}.`,
    'info',
  );
  return 0;
};

const exportCmd: Cmd = (c) => {
  const { shell } = c.s.host;
  const { vars } = shell;
  const args = c.argv.slice(1).filter((a) => a !== '-p');
  if (!args.length) {
    const names = Object.keys(vars).filter((k) => !shell.unexported?.includes(k));
    for (const k of names.sort()) c.out(`declare -x ${k}="${vars[k]}"\n`);
    return 0;
  }
  let status = 0;
  for (const a of args) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)(?:=(.*))?$/s.exec(a);
    if (!m) {
      c.err(`${bash(c.s)}: export: \`${a}': not a valid identifier\n`);
      status = 1;
    } else {
      if (m[2] !== undefined) vars[m[1]!] = m[2];
      shell.unexported = shell.unexported?.filter((n) => n !== m[1]);
    }
  }
  return status;
};

/** `exit` or Ctrl+D on the laptop. */
export const LAPTOP_EXIT =
  "(this is your laptop, outside the lab; there's no server session to close)";

const exit: Cmd = (c) => {
  if (c.s.host === c.s.playground.laptop) {
    c.info(LAPTOP_EXIT);
    return 0;
  }
  if (c.argv[0] === 'logout' && !c.s.host.shell.login) {
    c.err(`${bash(c.s)}: logout: not login shell: use \`exit'\n`);
    return 1;
  }
  const arg = c.argv[1];
  if (c.argv.length > 2 && /^[+-]?\d+$/.test(arg!)) {
    // bash says what it's leaving first, then stays, and forgets the rest of the line.
    if (c.argv[0] === 'exit') c.out(c.s.host.shell.login ? 'logout\n' : 'exit\n');
    c.err(`${bash(c.s)}: ${c.argv[0]}: too many arguments\n`);
    c.ctl.drop = true;
    return 1;
  }
  let code = c.s.host.shell.status;
  if (arg !== undefined) {
    if (/^[+-]?\d+$/.test(arg)) code = ((Number(arg) % 256) + 256) % 256;
    else {
      c.err(`${bash(c.s)}: ${c.argv[0]}: ${arg}: numeric argument required\n`);
      code = 2;
    }
  }
  c.ctl.exit = true;
  c.ctl.code = code;
  c.ctl.quiet = c.argv[0] === 'logout';
  return code;
};

const history: Cmd = (c) => {
  const lines = c.s.host.shell.history;
  const arg = c.argv[1];
  if (arg?.startsWith('-') && !/^-[cdanrwps]/.test(arg)) {
    c.err(
      `${bash(c.s)}: history: ${arg.slice(0, 2)}: invalid option\n` +
        'history: usage: history [-c] [-d offset] [n] or history -anrw [filename] or history -ps arg [arg...]\n',
    );
    return 2;
  }
  if (arg?.startsWith('-')) {
    c.info(`(history ${arg} isn't simulated yet)`);
    return 1;
  }
  if (arg !== undefined && !/^\d+$/.test(arg)) {
    c.err(`${bash(c.s)}: history: ${arg}: numeric argument required\n`);
    return 1;
  }
  const skip = arg === undefined ? 0 : Math.max(0, lines.length - Number(arg));
  lines.forEach((h, k) => {
    if (k >= skip) c.out(`${String(k + 1).padStart(5)}  ${h}\n`);
  });
  return 0;
};

export const trueCmd: Cmd = () => 0;
export const falseCmd: Cmd = () => 1;

export const BUILTINS = new Map<string, Cmd>([
  ['cd', cd],
  ['echo', echo],
  ['exit', exit],
  ['export', exportCmd],
  ['false', falseCmd],
  ['history', history],
  ['logout', exit],
  ['printf', printf],
  ['pwd', pwd],
  ['true', trueCmd],
  // settings.ts imports the shell runner, which imports this file: look it up when called.
  ['ulimit', (c) => ulimit(c)],
]);
