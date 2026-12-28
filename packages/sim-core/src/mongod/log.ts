import type { Server } from '../playground';

const iso = (ms: number) => new Date(ms).toISOString().replace('Z', '+00:00');

/** Adds a line to the server's mongod.log, when mongod logs to a file. */
export function mongodLog(
  sv: Server,
  ms: number,
  c: 'REPL' | 'ELECTION' | 'INITSYNC' | 'COMMAND' | 'ACCESS',
  id: number,
  ctx: string,
  msg: string,
  attr?: Record<string, unknown>,
): void {
  const path = sv.mongod?.options['systemLog.path'];
  if (!path || sv.mongod?.options['systemLog.destination'] !== 'file') return;
  const f = sv.fs.files[path];
  if (!f) return;
  const comp = `"c":"${c}",`.padEnd(15);
  const idf = `"id":${id},`.padEnd(14);
  f.content += `{"t":{"$date":"${iso(ms)}"},"s":"I",  ${comp} ${idf}"ctx":"${ctx}","msg":"${msg}"${attr ? `,"attr":${JSON.stringify(attr)}` : ''}}\n`;
  f.mtime = Math.floor(ms / 1000);
  delete f.size;
}
