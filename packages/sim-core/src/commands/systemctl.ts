import type { Host, Server } from '../playground';
import { makeShell } from '../playground';
import { parse } from '../shell/parse';
import { imageStatus } from './settings';
import type { Call, Cmd, Session } from '../shell/run';
import { runScript } from '../shell/run';
import { bytes, relative, timespan, timestamp } from '../systemd/format';
import { shortLine, shownReasons } from '../systemd/journal';
import type { JobHooks } from '../systemd/jobs';
import { reloadUnit, startUnit, stopUnit } from '../systemd/jobs';
import type { Unit } from '../systemd/manager';
import {
  IMAGE_UNITS,
  changedOnDisk,
  daemonReload,
  enabledState,
  exitName,
  hasCommand,
  loadUnit,
  newJob,
  setting,
  settings,
  unitName,
  unitState,
  wantsLink,
} from '../systemd/manager';
import { switchProfile, tunedState } from '../tuned';
import { getopt } from './getopt';
import { restart } from './oschecks';

/**
 * systemctl from systemd 252 (RHEL 9.8: 252-67.el9_8.6). Every systemctl message here was seen
 * on a real RHEL 9.8 systemd in a container or read from its source (redhat-plumbers/systemd-rhel9
 * v252-67.6); see fixtures/reference/systemd-252.
 */

const MS = 1000;
const COLUMNS = 80;

/** What each verb asks polkit for when it runs without root. */
const POLKIT: Record<
  string,
  { action: string; message: (unit: string) => string; error: (unit: string) => string }
> = {
  start: unitAction('start'),
  stop: unitAction('stop'),
  restart: unitAction('restart'),
  'try-restart': unitAction('restart'),
  reload: unitAction('reload'),
  'reset-failed': unitAction('reset-failed'),
  enable: fileAction('enable'),
  disable: fileAction('disable'),
  'daemon-reload': {
    action: 'org.freedesktop.systemd1.reload-daemon',
    message: () => 'Authentication is required to reload the systemd state.',
    error: () => 'Failed to reload daemon: Access denied\n',
  },
  reboot: {
    action: 'org.freedesktop.login1.reboot',
    message: () => 'Authentication is required to reboot the system.',
    error: () => 'Call to Reboot failed: Access denied\n',
  },
};

function unitAction(verb: string) {
  return {
    action: 'org.freedesktop.systemd1.manage-units',
    message: (unit: string) => `Authentication is required to ${verb} '${unit}'.`,
    error: (unit: string) =>
      `Failed to ${verb} ${unit}: Access denied\n` +
      `See system logs and 'systemctl status ${unit}' for details.\n`,
  };
}

function fileAction(verb: string) {
  return {
    action: 'org.freedesktop.systemd1.manage-unit-files',
    message: () => 'Authentication is required to manage system service or unit files.',
    error: () => `Failed to ${verb} unit: Access denied\n`,
  };
}

/** polkit's text agent (pkttyagent) asking for an administrator; root is the only one here. */
export function polkitPrompt(verb: string, unit: string): string {
  const p = POLKIT[verb]!;
  return (
    `==== AUTHENTICATING FOR ${p.action} ====\n` +
    `${p.message(unit)}\n` +
    'Authenticating as: root\n' +
    'Password: '
  );
}

/** After the password: root has none on a cloud image, so PAM always says no. */
export function answerPolkit(c: Call, verb: string, unit: string): number {
  c.s.playground.clock += 2;
  c.out(
    'polkit-agent-helper-1: pam_authenticate failed: Authentication failure\n' +
      '==== AUTHENTICATION FAILED ====\n',
  );
  c.err(POLKIT[verb]!.error(unit));
  c.note(
    verb === 'reboot'
      ? 'Restarting the server needs root: sudo reboot'
      : 'Starting, stopping or enabling a service needs root: put sudo in front of systemctl.',
  );
  return ['enable', 'disable', 'daemon-reload', 'reboot'].includes(verb) ? 1 : 4;
}

const ms = (c: Call) => (c.s.playground.start + c.s.playground.clock) * MS;

/** RHEL's 90-default.preset enables firewalld; MongoDB's packages aren't in it. */
const PRESET: Record<string, string> = { 'firewalld.service': 'enabled' };

/** What a running service uses, for status. Illustrative. */
const USAGE: Record<string, { mem: number; grow: number; cpu: number; per: number }> = {
  'firewalld.service': { mem: 41, grow: 0, cpu: 390, per: 60_000 },
  default: { mem: 165, grow: 9, cpu: 620, per: 250 },
};
const server = (c: Call) => c.s.host as Server;

export const systemctl: Cmd = (c) => {
  const p = getopt(
    'systemctl',
    c.argv.slice(1),
    'hlqn:t:a',
    {
      help: ['h', 0],
      full: ['l', 0],
      quiet: ['q', 0],
      lines: ['n', 1],
      type: ['t', 1],
      all: ['a', 0],
      'no-pager': ['P', 0],
      now: ['N', 0],
      'no-ask-password': ['A', 0],
      'no-legend': ['L', 0],
    },
    false,
  );
  if ('error' in p) {
    c.err(p.error);
    return 1;
  }
  const has = (k: string) => p.opts.some(([o]) => o === k);
  const lines = Number([...p.opts].reverse().find(([o]) => o === 'n')?.[1] ?? 10);
  const [verb, ...args] = p.operands;
  if (!verb || verb === 'list-units' || verb === 'list-unit-files') {
    c.info("(the lab doesn't list every unit; name one: systemctl status mongod)");
    return 0;
  }
  const names = args.map(unitName);
  const sv = server(c);
  const root = c.user === 'root';

  if (POLKIT[verb] && !root) {
    if (has('A')) {
      c.err(
        POLKIT[verb]!.error(names[0] ?? '').replace(
          'Access denied',
          'Interactive authentication required',
        ),
      );
      return verb === 'daemon-reload' ? 1 : 4;
    }
    c.ctl.ask = {
      ask: { kind: 'polkit', verb, unit: names[0] ?? '' },
      prompt: polkitPrompt(verb, names[0] ?? ''),
    };
    return 0;
  }

  if (verb === 'daemon-reload') {
    daemonReload(sv);
    return 0;
  }
  if (verb === 'reboot') return restart(c);
  if (verb === 'poweroff' || verb === 'halt') {
    c.info("(the lab's servers don't stay off: sudo reboot restarts one)");
    return 1;
  }
  if (!names.length && verb === 'status') {
    c.info(
      "(the lab doesn't show the whole system's status; name a unit: systemctl status mongod)",
    );
    return 0;
  }
  if (!names.length) {
    c.err(`Too few arguments.\n`);
    return 1;
  }

  const hooks: JobHooks = { sh: (script) => runAsRoot(c, sv, script) };
  let status = 0;
  for (const name of names.length ? names : []) {
    if (IMAGE_UNITS.has(name)) {
      status = Math.max(status, imageUnit(c, verb, name));
      continue;
    }
    status = Math.max(status, one(c, sv, verb, name, { has, lines, hooks }));
  }
  return status;
};

interface Flags {
  has(k: string): boolean;
  lines: number;
  hooks: JobHooks;
}

function warnChanged(c: Call, sv: Server, name: string): void {
  if (changedOnDisk(sv, name)) {
    c.err(
      `Warning: The unit file, source configuration file or drop-ins of ${name} changed on disk. ` +
        "Run 'systemctl daemon-reload' to reload units.\n",
    );
  }
}

function one(c: Call, sv: Server, verb: string, name: string, f: Flags): number {
  const pg = c.s.playground;
  // Jobs run one after another: a second command on the same line starts after the first ends.
  const last = sv.systemd.journal[sv.systemd.journal.length - 1]?.t ?? 0;
  const now = Math.max(ms(c), last + 5);
  switch (verb) {
    case 'status': {
      const u = loadUnit(sv, name);
      if (!u) {
        c.err(`Unit ${name} could not be found.\n`);
        return 4;
      }
      warnChanged(c, sv, name);
      c.out(status(sv, u, now, f.has('l') ? undefined : COLUMNS, f.lines));
      return unitState(sv, name).active === 'active' ? 0 : 3;
    }
    case 'is-active':
    case 'is-failed': {
      const u = loadUnit(sv, name);
      const st = u ? unitState(sv, name) : null;
      const state = st?.active ?? 'inactive';
      if (!f.has('q')) c.out(state + '\n');
      if (verb === 'is-active') return state === 'active' ? 0 : 3;
      return state === 'failed' ? 0 : 1;
    }
    case 'is-enabled': {
      const u = loadUnit(sv, name);
      if (!u) {
        c.err(`Failed to get unit file state for ${name}: No such file or directory\n`);
        return 1;
      }
      const state = enabledState(sv, u);
      if (!f.has('q')) c.out(state + '\n');
      return state === 'disabled' ? 1 : 0;
    }
    case 'cat': {
      const u = loadUnit(sv, name);
      if (!u) {
        c.err(`No files found for ${name}.\n`);
        return 1;
      }
      warnChanged(c, sv, name);
      const file = sv.fs.files[u.path]!;
      c.out(`# ${u.path}\n${file.content}`);
      return 0;
    }
    case 'enable':
    case 'disable': {
      const u = loadUnit(sv, name);
      if (!u) {
        c.err(`Failed to ${verb} unit: Unit file ${name} does not exist.\n`);
        return 1;
      }
      const targets = [
        ...settings(u, 'Install', 'WantedBy'),
        ...settings(u, 'Install', 'RequiredBy'),
      ]
        .flatMap((t) => t.split(/\s+/))
        .filter(Boolean);
      const aliases = settings(u, 'Install', 'Alias')
        .flatMap((t) => t.split(/\s+/))
        .filter(Boolean)
        .map((a) => `/etc/systemd/system/${a}`);
      const wants = targets.map((t) => wantsLink(t, name));
      // systemctl creates the aliases first and removes them last.
      const links = verb === 'enable' ? [...aliases, ...wants] : [...wants, ...aliases];
      for (const link of links) {
        const dir = link.slice(0, link.lastIndexOf('/'));
        if (verb === 'enable' && sv.fs.files[link]?.link === undefined) {
          sv.fs.dirs[dir] ??= { owner: 'root', group: 'root', mode: 0o755 };
          sv.fs.files[link] = {
            content: '',
            owner: 'root',
            group: 'root',
            mode: 0o777,
            link: u.path,
          };
          c.err(`Created symlink ${link} → ${u.path}.\n`);
        } else if (verb === 'disable' && sv.fs.files[link]) {
          delete sv.fs.files[link];
          c.err(`Removed "${link}".\n`);
        }
      }
      daemonReload(sv);
      if (f.has('N')) return one(c, sv, verb === 'enable' ? 'start' : 'stop', name, f);
      return 0;
    }
    case 'start':
    case 'stop':
    case 'restart':
    case 'try-restart':
    case 'reload': {
      let u = loadUnit(sv, name);
      if (u && !hasCommand(u)) {
        // systemd reads a file it refused again, without a daemon-reload.
        delete sv.systemd.loaded[name];
        u = loadUnit(sv, name);
      }
      if (!u || (verb === 'stop' && !hasCommand(u))) {
        const loaded = verb === 'stop' ? 'not loaded' : 'not found';
        c.err(
          `Failed to ${verb === 'try-restart' ? 'try-restart' : verb} ${name}: Unit ${name} ${loaded}.\n`,
        );
        return 5;
      }
      warnChanged(c, sv, name);
      if (verb === 'reload') {
        if (!setting(u, 'Service', 'ExecReload')) {
          c.err(`Failed to reload ${name}: Job type reload is not applicable for unit ${name}.\n`);
          return 1;
        }
        if (unitState(sv, name).active !== 'active') {
          c.err(`${name} is not active, cannot reload.\n`);
          return 1;
        }
        reloadUnit(pg, sv, u, now, newJob(sv));
        return 0;
      }
      const job = newJob(sv);
      const st = unitState(sv, name);
      if (verb === 'try-restart' && st.active !== 'active') return 0;
      // systemctl waits for the job: a replica set member's quiesce holds the prompt.
      const took = verb !== 'start' ? stopUnit(sv, u, now, job, pg) : 0;
      if (took >= 1000) pg.clock += took / 1000;
      if (verb === 'stop') return 0;
      const r = startUnit(
        pg,
        sv,
        u,
        now + (verb === 'start' ? 0 : took >= 1000 ? took + 40 : 40),
        job,
        f.hooks,
      );
      if (!r.ok) {
        c.err(
          verb === 'start' ? r.message : r.message.replace('Failed to start', 'Failed to restart'),
        );
        return 1;
      }
      return 0;
    }
    case 'reset-failed': {
      const st = unitState(sv, name);
      if (st.active === 'failed') Object.assign(st, { active: 'inactive', sub: 'dead' });
      st.result = 'success';
      st.starts = [];
      return 0;
    }
    default:
      c.err(`Unknown command verb ${verb}.\n`);
      return 1;
  }
}

function imageUnit(c: Call, verb: string, name: string): number {
  const shown = verb === 'status' ? imageStatus(c, name) : null;
  if (shown !== null) {
    c.out(shown);
    return 0;
  }
  if (verb === 'is-active') {
    c.out('active\n');
    return 0;
  }
  if (verb === 'is-enabled') {
    c.out('enabled\n');
    return 0;
  }
  if (name === 'tuned.service' && verb === 'restart') {
    const sv = server(c);
    switchProfile(sv, tunedState(sv).profiles);
    return 0;
  }
  c.info(`(${name} runs on the RHEL 9 image, but the lab doesn't act it out yet)`);
  return 0;
}

/**
 * `systemctl status` (systemctl-show.c's print_status_info()) for the parts a service shows.
 * `width` cuts journal lines to the terminal as systemctl does on a terminal; -l passes none.
 */
export function status(
  sv: Server,
  u: Unit,
  now: number,
  width: number | undefined,
  n: number,
): string {
  const st = unitState(sv, u.name);
  const dot = st.active === 'active' ? '●' : st.active === 'failed' ? '×' : '○';
  const desc = setting(u, 'Unit', 'Description');
  const out: string[] = [`${dot} ${u.name}${desc ? ` - ${desc}` : ''}`];
  out.push(
    !hasCommand(u)
      ? `     Loaded: bad-setting (Reason: Unit ${u.name} has a bad unit file setting.)`
      : `     Loaded: loaded (${u.path}; ${enabledState(sv, u)}; preset: ${PRESET[u.name] ?? 'disabled'})`,
  );
  let active = `     Active: ${st.active}${st.active === st.sub ? '' : ` (${st.sub})`}`;
  if (st.result !== 'success') active += ` (Result: ${st.result})`;
  const since = st.active === 'active' ? st.activeEnter : st.inactiveEnter;
  if (since !== null) {
    out.push(`${active} since ${timestamp(since)}; ${relative(now, since)}`);
    if (st.active !== 'active' && st.activeEnter !== null && st.activeExit !== null) {
      out.push(`   Duration: ${timespan((st.activeExit - st.activeEnter) * MS, MS)}`);
    }
  } else out.push(active);
  const docs = settings(u, 'Unit', 'Documentation').flatMap((d) => d.split(/\s+/));
  docs.forEach((d, k) => out.push(`${k ? '             ' : '       Docs: '}${d}`));
  const exec = setting(u, 'Service', 'ExecStart')?.replace(/^[-@:+!]+/, '');
  if (st.pid !== null && st.exitStatus !== null && st.active !== 'active') {
    const code = `status=${st.exitStatus}${suffix(st.exitStatus)}`;
    out.push(`    Process: ${st.pid} ExecStart=${exec} (code=exited, ${code})`);
    out.push(`   Main PID: ${st.pid} (code=exited, ${code})`);
  }
  if (st.active === 'active' && st.reloadPid !== undefined) {
    const reload = setting(u, 'Service', 'ExecReload')?.replace(/^[-@:+!]+/, '');
    out.push(`    Process: ${st.reloadPid} ExecReload=${reload} (code=exited, status=0/SUCCESS)`);
  }
  if (st.active === 'active' && st.sub === 'running' && st.pid !== null) {
    const comm = st.comm ?? st.cmdline.split(/\s+/)[0]!.split('/').pop()!;
    const up = Math.max(0, now - (st.activeEnter ?? now));
    const use = USAGE[u.name] ?? USAGE.default!;
    out.push(`   Main PID: ${st.pid} (${comm})`);
    // Illustrative: mongod once WiredTiger has opened, firewalld once its rules are in.
    out.push(`     Memory: ${bytes(use.mem * 1024 * 1024 + Math.min(up, 3_600_000) * use.grow)}`);
    out.push(
      `        CPU: ${timespan((use.cpu + Math.floor(up / use.per) + (st.pid % 97)) * MS, MS)}`,
    );
    out.push(`     CGroup: /system.slice/${u.name}`);
    out.push(`             └─${st.pid} ${st.cmdline}`);
  }
  const entries = sv.systemd.journal.filter((e) => e.unit === u.name).slice(-n);
  let cut = false;
  if (entries.length && n > 0) {
    shownReasons(sv, entries);
    out.push('');
    for (const e of entries) {
      const l = shortLine(e, width);
      cut ||= l.cut;
      out.push(l.text);
    }
  }
  if (cut) out.push('Hint: Some lines were ellipsized, use -l to show in full.');
  return out.join('\n') + '\n';
}

/** exit_status_to_string() as status prints it: libc and systemd names only. */
const suffix = (s: number) => {
  const n = exitName(s, false);
  return n ? `/${n}` : '';
};

/**
 * systemd runs `ExecStart=/bin/sh -c '...'` as root in /, its output going to the journal. The
 * lab drops the output.
 */
export function runAsRoot(c: Call, sv: Server, script: string): number {
  const r = parse(script);
  if (r.kind !== 'ok') return 2;
  const saved: Pick<Host, 'shell' | 'outer'> = { shell: sv.shell, outer: sv.outer };
  sv.shell = makeShell(
    'root',
    '/root',
    '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin',
    false,
    '/',
  );
  sv.outer = [];
  const sub: Session = { ...c.s, host: sv, inline: true, depth: c.s.depth + 1 };
  const ctl = { exit: false, code: 0 };
  const discard = () => {};
  try {
    const st = runScript(sub, r.script, { stdin: '', out: discard, err: discard }, ctl);
    return ctl.exit ? ctl.code : st;
  } finally {
    Object.assign(sv, saved);
  }
}
