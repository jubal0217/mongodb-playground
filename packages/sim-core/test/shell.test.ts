import { describe, expect, it } from 'vitest';
import { exec, prompt, queries } from '../src';
import type { Playground } from '../src';
import { PLAYGROUNDS } from './playgrounds';

/** How a typed line runs: what comes after a question or an inner shell, pipes, links, history. */

const one = () => PLAYGROUNDS['one-server']!();
const ready = () => PLAYGROUNDS['three-servers-replset-ready']!();

function type(pg: Playground, ...lines: string[]) {
  const out: string[] = [];
  let last: string[] = [];
  for (const line of lines) {
    const r = exec(pg, line);
    pg = r.playground;
    last = r.output.map((l) => l.text);
    out.push(...last);
  }
  return { pg, out, last };
}

describe('the rest of the line', () => {
  it('waits for a question, then runs with its answer', () => {
    const asked = type(one(), 'sudo yum install make && echo yes || echo no; echo end');
    expect(asked.last.at(-1)).toBe('Is this ok [y/N]: ');
    expect(type(asked.pg, 'y').last.slice(-2)).toEqual(['yes', 'end']);
    expect(type(asked.pg, 'n').last.slice(-2)).toEqual(['no', 'end']);
  });

  it('stops at the next question on the line', () => {
    const { pg } = type(one(), 'touch a b; rm -i a; rm -i b; echo end', 'y');
    expect(pg.ask).toMatchObject({ kind: 'rm' });
    expect(type(pg, 'n').last).toEqual(['end']);
  });

  it('waits for su, which refuses every password here', () => {
    const { last } = type(one(), 'su - && echo in || echo refused', 'guess');
    expect(last).toEqual(['su: Authentication failure', 'refused']);
  });

  it('waits for mongosh', () => {
    const { pg, last } = type(ready(), 'mongosh --quiet && echo left', 'db.version()', 'exit');
    expect(last).toEqual(['left']);
    expect(prompt(pg)).toMatch(/^\[cloud-user@/);
  });

  it('waits for ssh, on the laptop', () => {
    const pg = { ...one(), at: null };
    const { out } = type(pg, 'ssh cloud-user@10.0.0.10; echo back', 'yes', 'exit 3');
    expect(out.at(-1)).toBe('back');
    expect(type(pg, 'ssh cloud-user@10.0.0.10 && echo back', 'yes', 'exit 3').out.at(-1)).toBe(
      'Connection to 10.0.0.10 closed.',
    );
  });

  it('ends with the shell when the rest is exit', () => {
    const { pg } = type(one(), 'sudo -i; exit', 'exit');
    expect(pg.at).toBeNull();
  });
});

describe('questions without a terminal', () => {
  it('dnf, rm and cp read answers from a pipe', () => {
    expect(type(one(), 'echo y | sudo yum install make > /dev/null; rpm -q make').last).toEqual([
      'make-4.3-8.el9.x86_64',
    ]);
    expect(type(one(), 'echo 1 > a; echo 2 > b; echo y | cp -i a b; cat b').last).toEqual([
      "cp: overwrite 'b'? 1",
    ]);
    // End of input is no answer, so dnf takes its default.
    expect(type(one(), 'sudo yum install make < /dev/null').last.at(-1)).toBe(
      'Is this ok [y/N]: Operation aborted.',
    );
  });

  it('a pipe, $(...) or ssh HOST COMMAND says it cannot ask, and goes on', () => {
    const info = /^\(the lab asks questions and opens shells only for a command typed on its own/;
    for (const line of ['touch a; rm -i a | cat; echo on', 'x=$(sudo -i); echo on']) {
      const { pg, last } = type(one(), line);
      expect(last.at(-1)).toBe('on');
      expect(last.at(-2)).toMatch(info);
      expect(pg.ask).toBeNull();
    }
    const { last } = type(
      { ...one(), at: null },
      'ssh cloud-user@10.0.0.10 true',
      'yes',
      "ssh cloud-user@10.0.0.10 'rm -i .bashrc; ls -a .bashrc; rm /etc/hosts'",
    );
    expect(last[0]).toMatch(info);
    // Without a terminal, rm doesn't ask about a file the user can't write.
    expect(last.slice(1)).toEqual(['.bashrc', "rm: cannot remove '/etc/hosts': Permission denied"]);
  });

  it('sudo -i COMMAND asks as root', () => {
    const { pg } = type(one(), 'sudo -i rm -i /etc/passwd /etc/hosts', 'n', 'y');
    expect(pg.servers[0]!.fs.files['/etc/hosts']).toBeUndefined();
  });
});

describe('cp and mv ask about a file the user cannot write', () => {
  const locked = () => {
    const { pg } = type(one(), 'echo 1 > a; echo 2 > b');
    pg.servers[0]!.fs.files['/home/cloud-user/b']!.mode = 0o444;
    return pg;
  };
  // Recorded on RHEL 9.8 with a file chmod made 0444; the lab has no chmod.
  const mode = "'b', overriding mode 0444 (r--r--r--)? ";
  it.each([
    ['mv a b', `mv: replace ${mode}`],
    ['mv -i a b', `mv: replace ${mode}`],
    ['cp -i a b', "cp: unwritable 'b' (mode 0444, r--r--r--); try anyway? "],
  ])('%s', (line, question) => {
    const { pg, last } = type(locked(), line);
    expect(last).toEqual([question]);
    const done = type(pg, 'y', 'cat b');
    expect(done.out).toEqual(
      line.startsWith('mv')
        ? ['1']
        : ["cp: cannot create regular file 'b': Permission denied", '2'],
    );
    expect(type(pg, 'n', 'cat b').out).toEqual(['2']);
  });

  it('mv -f and cp -f replace it without asking', () => {
    expect(type(locked(), 'mv -f a b; cat b').last).toEqual(['1']);
    expect(type(locked(), 'cp -f a b; cat b').last).toEqual(['1']);
    expect(type(locked(), 'cp a b').last).toEqual([
      "cp: cannot create regular file 'b': Permission denied",
    ]);
  });
});

describe('symbolic links on the way', () => {
  it('a file is written through a link to it', () => {
    const { last } = type(
      one(),
      'echo vm.swappiness = 1 | sudo tee -a /etc/sysctl.d/99-sysctl.conf > /dev/null; tail -n 1 /etc/sysctl.conf; ls /etc/sysctl.d/99-sysctl.conf',
    );
    expect(last).toEqual(['vm.swappiness = 1', '/etc/sysctl.d/99-sysctl.conf']);
  });

  it('lists, matches and copies into a directory through a link', () => {
    const { out } = type(
      ready(),
      'cd /lib/systemd/system; ls mongo*; ls /lib/systemd/system/mongod.*',
      'ls /lib; echo x > /tmp/f; sudo cp /tmp/f /lib; ls -d /usr/lib/f',
    );
    expect(out.slice(0, 2)).toEqual(['mongod.service', '/lib/systemd/system/mongod.service']);
    expect(out[2]).toMatch(/\bsystemd\b/);
    expect(out.at(-1)).toBe('/usr/lib/f');
  });

  it('a loop is an error', () => {
    const pg = one();
    const node = { content: '', owner: 'root', group: 'root', mode: 0o777 };
    Object.assign(pg.servers[0]!.fs.files, {
      '/tmp/a': { ...node, link: 'b' },
      '/tmp/b': { ...node, link: 'a' },
    });
    const loop = 'Too many levels of symbolic links';
    expect(type(pg, 'cat /tmp/a; cat /tmp/a/x; cd /tmp/a; echo x > /tmp/b').last).toEqual([
      `cat: /tmp/a: ${loop}`,
      `cat: /tmp/a/x: ${loop}`,
      `-bash: cd: /tmp/a: ${loop}`,
      `-bash: /tmp/b: ${loop}`,
    ]);
  });
});

describe('commands the lab does not act out', () => {
  it('every command on the image is known, and nothing else', () => {
    const onImage = (n: string) => `(${n} is on RHEL 9, but the lab doesn't act it out yet)`;
    for (const name of ['test', 'seq', 'umask', 'subscription-manager', 'fdisk']) {
      expect(type(one(), name).last).toEqual([onImage(name)]);
    }
    expect(type(one(), 'sudo umask; sudo set').last).toEqual([
      onImage('umask'),
      'sudo: set: command not found',
    ]);
    expect(type(one(), '/usr/sbin/ls').last).toEqual([
      '-bash: /usr/sbin/ls: No such file or directory',
    ]);
    expect(type(one(), '/usr/bin/mongod --version').last).toEqual([
      '-bash: /usr/bin/mongod: No such file or directory',
    ]);
    expect(type(ready(), '/usr/bin/mongod --version').last[0]).toMatch(/^db version v9\./);
  });

  it.each([
    ['for i in 1 2; do echo $i; done', 'loops'],
    ['while true; do ls; done', 'loops'],
    ['if true; then ls; fi', 'if statements'],
    ['[[ -f /etc/hosts ]] && ls', '[[ ]] tests'],
    ['! ls', 'commands with ! in front'],
  ])('%s', (line, what) => {
    expect(type(one(), line).last).toEqual([`(the lab doesn't run ${what})`]);
  });

  it('a reserved word is an ordinary word anywhere else', () => {
    expect(type(one(), 'echo for if; "for" x').last).toEqual([
      'for if',
      '-bash: for: command not found',
    ]);
  });
});

describe('sleep', () => {
  it('moves the lab clock on, at most a day at a time', () => {
    const start = type(one(), 'true').pg;
    const cost = type(start, 'true').pg.clock - start.clock;
    expect(type(start, 'sleep 1m 30s').pg.clock - start.clock - cost).toBe(90);
    for (const line of ['sleep infinity', 'sleep 2d']) {
      const r = type(start, line);
      expect(r.last).toEqual([
        '(the lab sleeps a day at most, as nothing here could stop it earlier)',
      ]);
      expect(r.pg.clock - start.clock - cost).toBe(0);
    }
  });
});

describe('history', () => {
  it('counts what was typed in a shell that has exited', () => {
    const ran = (pg: Playground, re: RegExp) => queries.ranInShell(pg.servers[0]!, re);
    let { pg } = type(one(), 'sudo -i', 'getenforce');
    expect(ran(pg, /^getenforce/)).toBe(true);
    pg = type(pg, 'exit').pg;
    expect(ran(pg, /^getenforce/)).toBe(true);
    expect(ran(pg, /^mongod/)).toBe(false);
    pg = type(pg, 'mongod --version', 'exit').pg;
    expect(ran(pg, /^mongod/)).toBe(true);
  });

  it('is kept when ssh takes the place of an open terminal', () => {
    const { pg } = type(one(), 'echo first', 'sudo -i', 'echo second');
    const { out } = type({ ...pg, at: null }, 'ssh cloud-user@10.0.0.10', 'yes', 'history');
    expect(out.slice(-3)).toEqual(['    1  echo first', '    2  sudo -i', '    3  history']);
    expect(pg.servers[0]!.fs.files['/root/.bash_history']).toBeUndefined();
    expect(type(pg, 'exit').pg.servers[0]!.fs.files['/root/.bash_history']!.content).toBe(
      'echo second\nexit\n',
    );
  });
});

describe('rpm -qa', () => {
  it("lists RHEL's packages the lab knows, with MongoDB's", () => {
    const { last } = type(one(), "sudo yum install -y -q make; rpm -qa 'ma*' 'checkpolicy'");
    expect(last.slice(-3)).toEqual([
      'checkpolicy-3.6-1.el9.x86_64',
      'make-4.3-8.el9.x86_64',
      "(the lab's rpm -qa leaves out most of the image's own packages)",
    ]);
  });
});
