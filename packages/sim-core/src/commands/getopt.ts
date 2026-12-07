/** Long options: the short letter each stands for, and 0 no argument, 1 required, 2 optional. */
export type LongOpts = Record<string, [string, 0 | 1 | 2]>;

export interface Parsed {
  opts: [string, string | undefined][];
  operands: string[];
  /** `VAR=value` words before the command, for sudo. */
  env: string[];
}

/**
 * glibc's getopt_long, with its error messages. `stop` is the `+` mode: options end at the first
 * operand, as in sudo and su. Without it, options and operands can mix, as in coreutils.
 */
export function getopt(
  prog: string,
  argv: string[],
  short: string,
  long: LongOpts,
  stop: boolean,
  envar = false,
): Parsed | { error: string } {
  const res: Parsed = { opts: [], operands: [], env: [] };
  const takes = (ch: string): 0 | 1 | 2 => {
    const k = short.indexOf(ch);
    if (short[k + 1] !== ':') return 0;
    return short[k + 2] === ':' ? 2 : 1;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--') {
      res.operands.push(...argv.slice(i + 1));
      break;
    }
    if (a.startsWith('--')) {
      const [name, value] = a.includes('=')
        ? [a.slice(2, a.indexOf('=')), a.slice(a.indexOf('=') + 1)]
        : [a.slice(2), undefined];
      const hits = Object.hasOwn(long, name)
        ? [name]
        : Object.keys(long).filter((k) => k.startsWith(name));
      if (hits.length > 1) {
        return {
          error: `${prog}: option '${a}' is ambiguous; possibilities:${hits.map((h) => ` '--${h}'`).join('')}\n`,
        };
      }
      const full = hits[0];
      if (!full) return { error: `${prog}: unrecognized option '${a}'\n` };
      const [key, arg] = long[full]!;
      if (arg === 0 && value !== undefined) {
        return { error: `${prog}: option '--${full}' doesn't allow an argument\n` };
      }
      if (arg === 1 && value === undefined) {
        if (i + 1 >= argv.length)
          return { error: `${prog}: option '--${full}' requires an argument\n` };
        res.opts.push([key, argv[++i]]);
      } else res.opts.push([key, value]);
      continue;
    }
    if (a.startsWith('-') && a.length > 1) {
      for (let j = 1; j < a.length; j++) {
        const ch = a[j]!;
        if (ch === ':' || !short.includes(ch))
          return { error: `${prog}: invalid option -- '${ch}'\n` };
        const arg = takes(ch);
        const rest = a.slice(j + 1);
        if (arg === 0) {
          res.opts.push([ch, undefined]);
          continue;
        }
        if (rest || arg === 2) res.opts.push([ch, rest || undefined]);
        else if (i + 1 < argv.length) res.opts.push([ch, argv[++i]]);
        else return { error: `${prog}: option requires an argument -- '${ch}'\n` };
        break;
      }
      continue;
    }
    if (envar && /^[A-Za-z_][A-Za-z0-9_]*=/.test(a)) res.env.push(a);
    else if (stop) {
      res.operands.push(...argv.slice(i));
      break;
    } else res.operands.push(a);
  }
  return res;
}

/** How coreutils quotes a name in a UTF-8 locale (gnulib's quote()). RHEL 9 images run in one. */
export const quote = (s: string): string => `‘${s}’`;
