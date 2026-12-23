import { collate } from '../collate';
import { commandNames, programsIn } from '../commands';
import { children, isDir, resolvePath } from '../fs';
import type { Host, Playground } from '../playground';
import { currentHost } from '../playground';
import { allowed, R, users, X } from '../users';

export interface Completion {
  /** Where the text to replace starts in the line. It ends at the cursor. */
  from: number;
  text: string;
  /** With more than one match, the names bash lists when Tab is pressed again. */
  options: string[];
}

/** The words bash knows itself, from `compgen -k`. */
const KEYWORDS =
  'if then else elif fi case esac for select while until do done in function time { } ! [[ ]] coproc';

/**
 * What Tab does at `cursor`, as bash does it without the bash-completion package, which the RHEL
 * image leaves out: commands, then files, `~users` and variables, but no options or subcommands.
 * Null when nothing matches. Only a bash prompt completes: not mongosh or a question.
 */
export function complete(pg: Playground, line: string, cursor = line.length): Completion | null {
  const host = currentHost(pg);
  if (pg.ask || host.mongosh) return null;
  const before = pg.pending ? pg.pending.join('\n') + '\n' : '';
  const word = wordAt(before + line.slice(0, cursor));
  const from = word.start - before.length;
  if (from < 0) return null;
  const { raw, quote } = word;
  // What follows the cursor already, a space or the closing quote, is not added again.
  const next = line[cursor] ?? '';
  const after = /^[\s'"]/.test(next) ? '' : ' ';
  const closing = next === quote ? '' : quote;

  const variable = quote !== "'" && /\$(\{?)([A-Za-z_][A-Za-z0-9_]*)?$/.exec(raw);
  if (variable) {
    const [typed, brace = '', name = ''] = variable;
    const close = brace && '}';
    const { vars, cwd, oldCwd } = host.shell;
    const value = (n: string) => ({ PWD: cwd, OLDPWD: oldCwd })[n] ?? vars[n] ?? '';
    const names = [...new Set([...Object.keys(vars), 'PWD', 'OLDPWD'])].sort(collate);
    return build(
      from + raw.length - typed.length,
      typed,
      names.filter((n) => n.startsWith(name)).map((n) => `$${brace}${n}${close}`),
      (n) => {
        const folder = isDir(host, value(n.replace(/[${}]/g, ''))) && closing === quote;
        return n + closing + (folder ? '/' : after);
      },
    );
  }

  const slash = raw.lastIndexOf('/');
  if (raw.startsWith('~') && slash < 0) {
    const names = users(host).map((u) => `~${u.name}`);
    return build(from, raw, names.filter((n) => n.startsWith(raw)).sort(collate), (n) => `${n}/`);
  }
  if (word.command && slash < 0) {
    const typed = unquote(host, raw);
    const names = [...new Set([...commandNames(host), ...KEYWORDS.split(' ')])];
    const found = names.filter((n) => n.startsWith(typed)).sort(collate);
    return build(from, raw, found, (n) => n + closing + after);
  }

  // The directory stays as it was typed. The quote still open, if any, may start in either part.
  const dir = raw.slice(0, slash + 1);
  const base = raw.slice(slash + 1);
  const opens = quote && !wordAt(dir).quote ? quote : '';
  const path = resolvePath(host, unquote(host, dir) || '.', true);
  const node = host.fs.dirs[path];
  const { user } = host.shell;
  if (!node || !allowed(host, node, user, R)) return null;
  const typed = unquote(host, base);
  const full = (n: string) => resolvePath(host, `${path}/${n}`, true);
  const programs = /^\/usr\/s?bin$/.test(path) ? programsIn(host, path) : null;
  const runs = (n: string) => {
    if (programs) return true;
    const f = host.fs.files[full(n)];
    return isDir(host, full(n)) || (f !== undefined && allowed(host, f, user, X));
  };
  const names = [
    ...(typed.startsWith('.') ? ['.', '..'] : []),
    ...(programs ?? children(host, path)),
  ]
    .filter((n) => n.startsWith(typed) && (!word.command || runs(n)))
    .sort(collate)
    .map((n) => (isDir(host, full(n)) ? `${n}/` : n));
  return build(
    from + dir.length,
    base,
    names,
    (n) => {
      const folder = n.endsWith('/');
      return opens + escape(folder ? n.slice(0, -1) : n, quote) + closing + (folder ? '/' : after);
    },
    (common) => opens + escape(common.replace(/\/$/, ''), quote),
    typed,
  );
}

/** One match goes in whole. Several put in what they all start with. */
function build(
  from: number,
  typed: string,
  matches: string[],
  whole: (match: string) => string,
  part: (common: string) => string = (common) => common,
  plain = typed,
): Completion | null {
  if (!matches.length) return null;
  if (matches.length === 1) return { from, text: whole(matches[0]!), options: [] };
  let common = matches[0]!;
  for (const m of matches) while (!m.startsWith(common)) common = common.slice(0, -1);
  return { from, text: common.length > plain.length ? part(common) : typed, options: matches };
}

/** Backslashes for the characters bash would read as its own, as its completion puts them in. */
function escape(name: string, quote: string): string {
  if (quote === "'") return name.replaceAll("'", "'\\''");
  return quote
    ? name.replace(/["$`\\]/g, '\\$&')
    : name.replace(/[\s'"\\|&;()<>!{}*[\]?^$`,]/g, '\\$&').replace(/^[#~]/, '\\$&');
}

/** The text a partly typed word stands for: quotes off, `~` and `$NAME` filled in. */
function unquote(host: Host, raw: string): string {
  const { home, vars, cwd } = host.shell;
  let text = '';
  let quote = '';
  const tilde = /^~([^/]*)(?=\/)/.exec(raw);
  if (tilde) {
    const user = tilde[1] ? users(host).find((u) => u.name === tilde[1])?.home : home;
    text = user ?? tilde[0];
    raw = raw.slice(tilde[0].length);
  }
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (ch === quote) quote = '';
    else if (!quote && (ch === '"' || ch === "'")) quote = ch;
    else if (ch === '\\' && quote !== "'") text += raw[++i] ?? '';
    else if (ch === '$' && quote !== "'") {
      const m = /^\$(?:\{(\w+)\}|(\w+))/.exec(raw.slice(i));
      if (m) {
        const name = m[1] ?? m[2]!;
        text += name === 'PWD' ? cwd : (vars[name] ?? '');
        i += m[0].length - 1;
      } else text += ch;
    } else text += ch;
  }
  return text;
}

interface TypedWord {
  start: number;
  raw: string;
  /** The quote still open where it ends. */
  quote: '' | '"' | "'";
  /** The first word of a command, where bash looks for a program. */
  command: boolean;
}

/** The word `src` ends in. Like readline, it also starts a new one after `=` and `:`. */
function wordAt(src: string): TypedWord {
  let start = 0;
  let quote: TypedWord['quote'] = '';
  let command = true;
  /** The word so far is NAME=..., so a command can still follow it. */
  let assigns = false;
  const outer: { quote: TypedWord['quote']; command: boolean }[] = [];
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (ch === '\\' && quote !== "'") i++;
    else if (ch === quote) quote = '';
    else if (quote === "'") continue;
    else if (src.startsWith('$(', i)) {
      outer.push({ quote, command });
      quote = '';
      command = true;
      start = ++i + 1;
    } else if (quote) continue;
    else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === ')' && outer.length) ({ quote, command } = outer.pop()!);
    else if (/[;&|\n(`]/.test(ch)) {
      command = true;
      assigns = false;
      start = i + 1;
    } else if (/[\s<>]/.test(ch)) {
      if (assigns) command = true;
      else if (start < i || ch === '<' || ch === '>') command = false;
      assigns = false;
      start = i + 1;
    } else if (ch === '=' && command && /^[A-Za-z_]\w*$/.test(src.slice(start, i))) {
      assigns = true;
      command = false;
      start = i + 1;
    } else if ((ch === '=' || ch === ':') && !command) start = i + 1;
  }
  return { start, raw: src.slice(start), quote, command };
}
