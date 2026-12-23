import { isFile, readFile, writeFile } from '../fs';
import type { Host, ShellState } from '../playground';

/** bash's own history file. Lines typed reach it when the shell exits. */
export const HISTORY_FILE = '.bash_history';
const historyPath = (sh: ShellState) => `${sh.home === '/' ? '' : sh.home}/${HISTORY_FILE}`;

/** What bash does as `sh` starts: read its user's history file. */
export function loadHistory(host: Host, sh: ShellState): void {
  const r = readFile(host, historyPath(sh), sh.user);
  sh.history = 'content' in r ? r.content.split('\n').filter(Boolean) : [];
  sh.saved = sh.history.length;
}

/** What bash does as `sh` exits: add the lines typed since it started. */
export function saveHistory(host: Host, sh: ShellState): void {
  const lines = sh.history.slice(sh.saved ?? 0);
  if (!lines.length) return;
  const path = historyPath(sh);
  const fresh = !isFile(host, path);
  if (writeFile(host, path, lines.join('\n') + '\n', true, sh.user)) return;
  if (fresh) host.fs.files[path]!.mode = 0o600;
  sh.saved = sh.history.length;
}

/** `!`, the event (`?part?`, or `!`, a number or the start of a line), then which of its words. */
const EVENT =
  /^!(?:\?([^?\n]+)\??|(!|-?\d+|[^\s:;&()|<>"$^*!][^\s:;&()|<>"]*))?(:?[$^*]|:\d+(?:-(?:\d+|\$))?)?/;

/**
 * Replaces `!!`, `!$`, `!sudo` and the like in a typed line with what they stand for, as bash
 * does before it reads the line. `before` is what was typed so far of an unfinished command: a
 * single quote opened there still protects the `!`.
 */
export function expandHistory(
  history: string[],
  line: string,
  before = '',
): { text: string } | { error: string } | { unsupported: string } {
  const last = history[history.length - 1] ?? '';
  const quick = before ? null : /^\^([^^]+)\^([^^]*)\^?$/.exec(line);
  if (quick) {
    const [, from = '', to = ''] = quick;
    if (!last.includes(from)) return { error: `:s^${from}^${to}: substitution failed` };
    return { text: last.replace(from, () => to) };
  }
  let quote = '';
  let text = '';
  const all = before + line;
  for (let i = 0; i < all.length;) {
    const ch = all[i]!;
    if (ch === '\\' && quote !== "'") {
      text += all.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (ch === "'" && quote !== '"') quote = quote ? '' : ch;
    if (ch === '"' && quote !== "'") quote = quote ? '' : ch;
    // A comment, up to the end of the line.
    if (ch === '#' && !quote && /^$|[\s;&()|<>]/.test(all[i - 1] ?? '')) {
      const end = all.indexOf('\n', i);
      const comment = end < 0 ? all.slice(i) : all.slice(i, end);
      text += comment;
      i += comment.length;
      continue;
    }
    const next = all[i + 1] ?? ' ';
    const plain =
      ch !== '!' ||
      i < before.length ||
      quote === "'" ||
      /[\s=(]/.test(next) ||
      (quote === '"' && next === '"') ||
      // $!, ${!name} and [!a] are bash's own.
      /[$[{]/.test(all[i - 1] ?? '');
    const m = plain ? null : EVENT.exec(all.slice(i))!;
    if (!m) {
      text += ch;
      i++;
      continue;
    }
    const [typed, part, event = '!', spec] = m;
    if (typed === '!') return { error: '!: event not found' };
    i += typed.length;
    if (/^:[a-z&]/.test(all.slice(i))) return { unsupported: 'history modifiers' };
    const found =
      part !== undefined
        ? history.findLast((h) => h.includes(part))
        : event === '!'
          ? history.at(-1)
          : /^-?\d+$/.test(event)
            ? history[Number(event) < 0 ? history.length + Number(event) : Number(event) - 1]
            : history.findLast((h) => h.startsWith(event));
    if (found === undefined) return { error: `${typed}: event not found` };
    const words = spec === undefined ? found : pick(found, spec.replace(':', ''));
    if (words === undefined) return { error: `${spec}: bad word specifier` };
    text += words;
  }
  return { text: text.slice(before.length) };
}

/** The words of a history line that `$`, `^`, `*`, `2` or `2-4` name. Word 0 is the command. */
function pick(line: string, spec: string): string | undefined {
  const words =
    line.match(/(?:"(?:[^"\\]|\\.)*"|'[^']*'|\\.|[^\s;&|<>()"'])+|&&|\|\||>>|<<|[;&|<>()]/gs) ?? [];
  if (spec === '*') return words.slice(1).join(' ');
  const end = words.length - 1;
  const at = (w: string) => (w === '$' ? end : w === '^' ? 1 : Number(w));
  const [from = '', to = from] = spec.split('-');
  return at(to) > end || at(from) > at(to)
    ? undefined
    : words.slice(at(from), at(to) + 1).join(' ');
}
