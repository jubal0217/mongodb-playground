import { NOT_INSTALLED, ON_IMAGE } from '../image';
import type { Call, Cmd } from '../shell/run';
import { BUILTINS, echo, falseCmd, printf, pwd, trueCmd } from './builtins';
import { cat, clear, tee } from './files';

/** Programs on the lab servers, looked up after the builtins. sudo sees only these. */
const PROGRAMS = new Map<string, Cmd>([
  ['cat', cat],
  ['clear', clear],
  ['echo', echo],
  ['false', falseCmd],
  ['printf', printf],
  ['pwd', pwd],
  ['sudo', (c) => sudo(c)],
  ['tee', tee],
  ['true', trueCmd],
]);

/** cloud-user has passwordless sudo (cloud-init's default), so there is no password prompt. */
function sudo(c: Call): number {
  const argv = c.argv.slice(1);
  if (!argv.length) {
    c.info('(sudo needs a command after it, as in the docs: sudo systemctl start mongod)');
    return 1;
  }
  return dispatch({ ...c, argv, root: true }, 'sudo');
}

/** Finds and runs `argv[0]`: a builtin, then a program, then the real error for a missing one. */
export function dispatch(c: Call, from: 'shell' | 'sudo'): number {
  const name = c.argv[0]!;
  const builtin = from === 'shell' ? BUILTINS.get(name) : undefined;
  if (builtin) return builtin(c);
  if (c.s.playground.at === null) return onLaptop(c, name);
  const prog = PROGRAMS.get(name);
  if (prog) return prog(c);

  const prefix = from === 'sudo' ? 'sudo: ' : '-bash: ';
  if (name.includes('/') && from === 'shell') {
    c.err(`-bash: ${name}: No such file or directory\n`);
    return 127;
  }
  if (ON_IMAGE.has(name)) {
    c.info(`(${name} is on RHEL 9, but the lab doesn't act it out yet)`);
    return 1;
  }
  c.err(`${prefix}${name}: command not found\n`);
  if (Object.hasOwn(NOT_INSTALLED, name)) {
    const tip = NOT_INSTALLED[name];
    c.note(`${name} isn't installed on this RHEL 9 image.${tip ? ' ' + tip : ''}`, 'info');
  }
  return from === 'sudo' ? 1 : 127;
}

function onLaptop(c: Call, name: string): number {
  if (name === 'clear') return clear(c);
  if (PROGRAMS.has(name) || ON_IMAGE.has(name)) {
    c.info("(the lab doesn't simulate your laptop's own tools; ssh to a server first)");
    return 1;
  }
  c.err(`bash: ${name}: command not found\n`);
  return 127;
}
