import { reload as reloadFirewalld, startFirewalld, stopFirewalld } from '../firewalld/daemon';
import { startMongod, stopMongod } from '../mongod/process';
import { onStart, onStop } from '../replset/set';
import type { Playground, Server } from '../playground';
import { timespan } from './format';
import type { Unit } from './manager';
import { exitName, hasCommand, journal, newPid, sdLog, setting, unitState } from './manager';

/**
 * Start and stop jobs, with the journal entries systemd 252 writes for them, as recorded on
 * RHEL 9.8's systemd. `sh` runs an `ExecStart=/bin/sh -c '...'` script as root on the server.
 */
export interface JobHooks {
  sh(script: string): number;
}

export type JobResult = { ok: true } | { ok: false; message: string };

const MS = 1000;

/** What systemctl prints when a job fails (bus-wait-for-jobs.c). */
export function jobFailed(name: string, result: string): string {
  const why: Record<string, string> = {
    'exit-code': 'the control process exited with error code',
    timeout: 'a timeout was exceeded',
    signal: 'a fatal signal was delivered to the control process',
  };
  const see = `See "systemctl status ${name}" and "journalctl -xeu ${name}" for details.`;
  return why[result]
    ? `Job for ${name} failed because ${why[result]}.\n${see}\n`
    : `Job for ${name} failed.\n${see}\n`;
}

const description = (u: Unit) => setting(u, 'Unit', 'Description') ?? u.name;

/** CPU time a process used, for "Consumed ... CPU time". Illustrative. */
function cpuMs(pid: number, ranMs: number): number {
  return ranMs < 1000 ? 15 + (pid % 23) : 600 + Math.floor(ranMs / 250) + (pid % 97);
}

const consumed = (server: Server, t: number, name: string, ms: number) =>
  sdLog(server, t, name, `${name}: Consumed ${timespan(ms * MS, MS)} CPU time.`);

/** Python programs: the process runs as python3 with the script as its argument. */
const PYTHON: Record<string, string> = { '/usr/sbin/firewalld': '/usr/bin/python3 -s' };

/** The command line of `ExecStart=`, with `$OPTIONS` from `Environment=`. */
function commandLine(u: Unit): string {
  const exec = (setting(u, 'Service', 'ExecStart') ?? '').replace(/^[-@:+!]+/, '');
  const env: Record<string, string> = {};
  for (const [k, v] of u.sections.Service ?? []) {
    if (k !== 'Environment') continue;
    for (const m of v.matchAll(/"([^=]+)=([^"]*)"|(\S+?)=(\S*)/g))
      env[m[1] ?? m[3]!] = m[2] ?? m[4]!;
  }
  return exec.replace(/\$\{?(\w+)\}?/g, (_, n: string) => env[n] ?? '').trim();
}

export function startUnit(
  pg: Playground,
  server: Server,
  u: Unit,
  t: number,
  job: number,
  hooks: JobHooks,
): JobResult {
  const name = u.name;
  const st = unitState(server, name);
  if (st.active === 'active') return { ok: true };
  if (!hasCommand(u)) {
    const why = 'Service has no ExecStart=, ExecStop=, or SuccessAction=. Refusing.';
    sdLog(server, t, name, `${name}: ${why}`);
    const message = `Failed to start ${name}: Unit ${name} has a bad unit file setting.\nSee system logs and 'systemctl status ${name}' for details.\n`;
    return { ok: false, message };
  }
  st.starts = st.starts.filter((s) => t - s < 10 * MS);
  if (st.starts.length >= 5) {
    // unit_test_start_limit(): a failure result from before is kept, else start-limit-hit.
    sdLog(server, t, name, `${name}: Start request repeated too quickly.`);
    if (st.result === 'success') st.result = 'start-limit-hit';
    sdLog(server, t, name, `${name}: Failed with result '${st.result}'.`, {
      kind: 'failed',
      result: st.result,
    });
    sdLog(server, t, name, `Failed to start ${description(u)}.`, {
      kind: 'start-failed',
      job,
      result: 'failed',
    });
    Object.assign(st, { active: 'failed', sub: 'failed', inactiveEnter: t });
    return { ok: false, message: jobFailed(name, st.result) };
  }
  st.starts.push(t);
  st.result = 'success';
  const type = setting(u, 'Service', 'Type') ?? 'simple';
  const cmd = commandLine(u);
  const pid = newPid(server);

  if (type === 'oneshot') {
    sdLog(server, t, name, `Starting ${description(u)}...`, { kind: 'start-begin', job });
    const m = /^\/(?:usr\/)?bin\/(?:ba)?sh -c (?:'([^']*)'|"([^"$\\]*)")$/.exec(cmd);
    const status = m ? hooks.sh(m[1] ?? m[2]!) : 0;
    const te = t + 6;
    if (status === 0) {
      const remain = /^(yes|true|1|on)$/.test(setting(u, 'Service', 'RemainAfterExit') ?? '');
      if (remain) {
        Object.assign(st, { active: 'active', sub: 'exited', activeEnter: te, pid, exitStatus: 0 });
      } else {
        sdLog(server, te, name, `${name}: Deactivated successfully.`, { kind: 'success' });
        Object.assign(st, {
          active: 'inactive',
          sub: 'dead',
          activeEnter: null,
          activeExit: null,
          inactiveEnter: null,
          pid: null,
          exitStatus: null,
        });
      }
      sdLog(server, te, name, `Finished ${description(u)}.`, { kind: 'start-done', job });
      consumed(server, te, name, cpuMs(pid, 0));
      return { ok: true };
    }
    processExited(server, te, name, status);
    sdLog(server, te, name, `Failed to start ${description(u)}.`, {
      kind: 'start-failed',
      job,
      result: 'failed',
    });
    consumed(server, te, name, cpuMs(pid, 0));
    Object.assign(st, {
      active: 'failed',
      sub: 'failed',
      result: 'exit-code',
      pid,
      exitStatus: status,
      activeEnter: null,
      inactiveEnter: te,
    });
    return { ok: false, message: jobFailed(name, 'exit-code') };
  }

  // Type=dbus: systemd waits for the bus name, about a quarter of a second for firewalld.
  const dbus = type === 'dbus';
  const program = cmd.split(/\s+/)[0]!;
  if (dbus) sdLog(server, t, name, `Starting ${description(u)}...`, { kind: 'start-begin', job });
  const up = dbus ? t + 257 : t;
  Object.assign(st, {
    active: 'active',
    sub: 'running',
    activeEnter: up,
    activeExit: null,
    pid,
    exitStatus: null,
    cmdline: PYTHON[program] ? `${PYTHON[program]} ${cmd}` : cmd,
    comm: PYTHON[program] ? program.split('/').pop() : undefined,
    reloadPid: undefined,
  });
  sdLog(server, up, name, `Started ${description(u)}.`, { kind: 'start-done', job });
  if (program === '/usr/sbin/firewalld') startFirewalld(server, pid);
  if (/^\/usr\/bin\/mongod(\s|$)/.test(cmd)) {
    const r = startMongod(pg, server, t, pid);
    for (const [off, line] of r.lines) journal(server, t + off, 'mongod', pid, name, line);
    if (!r.exit) onStart(pg, server, t + 400);
    if (r.exit) {
      const te = t + r.exit.after;
      processExited(server, te, name, r.exit.status);
      consumed(server, te, name, cpuMs(pid, r.exit.after));
      Object.assign(st, {
        active: 'failed',
        sub: 'failed',
        result: 'exit-code',
        exitStatus: r.exit.status,
        activeExit: te,
        inactiveEnter: te,
      });
    }
  }
  return { ok: true };
}

function processExited(server: Server, t: number, name: string, status: number): void {
  sdLog(
    server,
    t,
    name,
    `${name}: Main process exited, code=exited, status=${status}/${exitName(status, true)}`,
    { kind: 'exited', command: 'ExecStart', status },
  );
  sdLog(server, t, name, `${name}: Failed with result 'exit-code'.`, {
    kind: 'failed',
    result: 'exit-code',
  });
}

/** Returns how long the stop took, in ms. */
export function stopUnit(server: Server, u: Unit, t: number, job: number, pg?: Playground): number {
  const name = u.name;
  const st = unitState(server, name);
  if (st.active !== 'active') return 0;
  sdLog(server, t, name, `Stopping ${description(u)}...`, { kind: 'stop-begin', job });
  let after = 3;
  if (server.firewalld && st.pid === server.firewalld.pid) {
    stopFirewalld(server);
    after = 98;
  }
  if (server.mongod && st.pid === server.mongod.pid) {
    // A replica set member hands over if it is primary, then waits out its quiesce.
    const quiesce = pg ? onStop(pg, server, t) : 0;
    const r = stopMongod(server, t + quiesce);
    after = quiesce + r.after;
    for (const [off, line] of r.lines) journal(server, t + off, 'mongod', st.pid, name, line);
  }
  const te = t + after;
  sdLog(server, te, name, `${name}: Deactivated successfully.`, { kind: 'success' });
  sdLog(server, te, name, `Stopped ${description(u)}.`, {
    kind: 'stop-done',
    job,
    result: 'done',
  });
  consumed(server, te, name, cpuMs(st.pid ?? 0, te - (st.activeEnter ?? te)));
  Object.assign(st, {
    active: 'inactive',
    sub: 'dead',
    result: 'success',
    activeExit: te,
    inactiveEnter: te,
    exitStatus: 0,
  });
  return after;
}

/**
 * mongod stops by itself, asked to in mongosh. systemd sees the process end well and leaves the
 * service stopped: Restart= isn't set in the package's unit.
 */
export function shutdownMongod(pg: Playground, server: Server, t: number, conn: number): void {
  const name = 'mongod.service';
  const st = unitState(server, name);
  const quiesce = onStop(pg, server, t);
  const { after, lines } = stopMongod(server, t + quiesce, conn);
  const te = t + quiesce + after;
  for (const [off, line] of lines) journal(server, t + off, 'mongod', st.pid ?? 0, name, line);
  sdLog(server, te, name, `${name}: Deactivated successfully.`, { kind: 'success' });
  consumed(server, te, name, cpuMs(st.pid ?? 0, te - (st.activeEnter ?? te)));
  Object.assign(st, {
    active: 'inactive',
    sub: 'dead',
    result: 'success',
    activeExit: te,
    inactiveEnter: te,
    exitStatus: 0,
  });
  if (quiesce) pg.clock += quiesce / 1000;
}

/** `systemctl reload`: ExecReload= runs; for firewalld that is a SIGHUP, which reloads it. */
export function reloadUnit(pg: Playground, server: Server, u: Unit, t: number, job: number): void {
  const st = unitState(server, u.name);
  if (st.active !== 'active') return;
  sdLog(server, t, u.name, `Reloading ${description(u)}...`, { kind: 'reload-begin', job });
  st.reloadPid = newPid(server);
  if (server.firewalld && st.pid === server.firewalld.pid) {
    try {
      reloadFirewalld({ sv: server, t: t + 1, now: pg.clock });
    } catch {
      // The daemon logged it; kill -HUP itself succeeded.
    }
  }
  sdLog(server, t + 2, u.name, `Reloaded ${description(u)}.`, { kind: 'reload-done', job });
}
