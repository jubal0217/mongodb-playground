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
