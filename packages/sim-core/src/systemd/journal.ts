import { ellipsize, shortTime } from './format';

/** One journal entry. Times are milliseconds since 1970 (UTC). */
export interface JournalEntry {
  t: number;
  /** The machine's hostname when the entry was logged. */
  host: string;
  /** SYSLOG_IDENTIFIER and _PID: `systemd[1]`, `mongod[1234]`. */
  ident: string;
  pid: number;
  /** The unit the entry belongs to, for `journalctl -u`. */
  unit: string;
  msg: string;
  /** The catalog text `journalctl -x` adds after the line. */
  x?: Explain;
}

/** The catalog entries systemd attaches (catalog/systemd.catalog.in, RHEL 9.8). */
export type Explain =
  | { kind: 'start-begin' | 'start-done' | 'stop-begin'; job: number }
  | { kind: 'start-failed' | 'stop-done'; job: number; result: string }
  | { kind: 'success' }
  | { kind: 'failed'; result: string }
  | { kind: 'exited'; command: string; status: number };

const SUPPORT = 'https://access.redhat.com/support';

function explain(unit: string, x: Explain): [string, string[]] {
  switch (x.kind) {
    case 'start-begin':
      return [
        `A start job for unit ${unit} has begun execution`,
        [
          `A start job for unit ${unit} has begun execution.`,
          '',
          `The job identifier is ${x.job}.`,
        ],
      ];
    case 'start-done':
      return [
        `A start job for unit ${unit} has finished successfully`,
        [
          `A start job for unit ${unit} has finished successfully.`,
          '',
          `The job identifier is ${x.job}.`,
        ],
      ];
    case 'start-failed':
      return [
        `A start job for unit ${unit} has failed`,
        [
          `A start job for unit ${unit} has finished with a failure.`,
          '',
          `The job identifier is ${x.job} and the job result is ${x.result}.`,
        ],
      ];
    case 'stop-begin':
      return [
        `A stop job for unit ${unit} has begun execution`,
        [`A stop job for unit ${unit} has begun execution.`, '', `The job identifier is ${x.job}.`],
      ];
    case 'stop-done':
      return [
        `A stop job for unit ${unit} has finished`,
        [
          `A stop job for unit ${unit} has finished.`,
          '',
          `The job identifier is ${x.job} and the job result is ${x.result}.`,
        ],
      ];
    case 'success':
      return ['Unit succeeded', [`The unit ${unit} has successfully entered the 'dead' state.`]];
    case 'failed':
      return [
        'Unit failed',
        [`The unit ${unit} has entered the 'failed' state with result '${x.result}'.`],
      ];
    case 'exited':
      return [
        'Unit process exited',
        [
          `An ${x.command}= process belonging to unit ${unit} has exited.`,
          '',
          `The process' exit code is 'exited' and its exit status is ${x.status}.`,
        ],
      ];
  }
}

/** The `░░ ` block journalctl -x prints under an entry. */
export function catalogLines(e: JournalEntry): string[] {
  if (!e.x) return [];
  const [subject, body] = explain(e.unit, e.x);
  return [`Subject: ${subject}`, 'Defined-By: systemd', `Support: ${SUPPORT}`, '', ...body].map(
    (l) => `░░ ${l}`,
  );
}

/**
 * One entry in journalctl's short format. With `width` (systemctl status), a line that doesn't
 * fit is cut in the middle as logs-show.c's print_multiline() does; returns whether it was.
 */
export function shortLine(e: JournalEntry, width?: number): { text: string; cut: boolean } {
  const prefix = `${shortTime(e.t)} ${e.host} ${e.ident}[${e.pid}]: `;
  const len = e.msg.length;
  if (width === undefined || prefix.length + len + 1 < width) {
    return { text: prefix + e.msg, cut: false };
  }
  // Messages of 300 bytes or more are cut at the end, not in the middle (PRINT_CHAR_THRESHOLD).
  const tail = len + 1 >= 300;
  const room = width - prefix.length;
  if (room < 3) return { text: prefix + e.msg, cut: true };
  if (room > len + 3) return { text: prefix + e.msg + '...', cut: true };
  return { text: prefix + ellipsize(e.msg, room, tail ? 100 : 90), cut: true };
}
