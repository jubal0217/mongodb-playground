import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { exec, focusServer, prompt, queries } from '../src';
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

  it('on the laptop, waits for the session it opened, not for another terminal', () => {
    const { pg } = type({ ...ready(), at: null }, 'ssh cloud-user@10.0.0.10; echo back', 'yes');
    const other = type(focusServer(pg, 1), 'exit');
    expect(other.last).not.toContain('back');
    // The next line typed there takes the terminal, so the old one is over.
    expect(
      type(other.pg, 'ssh -o StrictHostKeyChecking=no cloud-user@10.0.0.11', 'exit').out,
    ).not.toContain('back');
  });

  it('ends with the shell when the rest is exit', () => {
    const { pg } = type(one(), 'sudo -i; exit', 'exit');
    expect(pg.at).toBeNull();
  });
});

describe('a question from a command with redirects', () => {
  it('writes what follows the answer to the same files', () => {
    const { last } = type(one(), 'touch a; rm -iv a > log', 'y', 'cat log');
    expect(last).toEqual(["removed 'a'"]);
    expect(type(one(), 'touch a; rm -iv a > log', 'y').last).toEqual([]);
  });

  it("notes where a question went when it isn't on the screen", () => {
    const r = exec(one(), 'touch a; rm -i a 2> err');
    expect(r.output).toEqual([]);
    expect(r.notes[0]!.text).toContain('went to /home/cloud-user/err');
    expect(type(r.playground, 'y', 'cat err; ls').last[0]).toMatch(/^rm: remove .*'a'\? err$/);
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
  // The recording made b read-only with chmod, which the lab doesn't have.
  const recorded = readFileSync(
    new URL('../fixtures/reference/rhel-9.8-everyday/locked.txt', import.meta.url),
    'utf8',
  );
  const mode = "'b', overriding mode 0444 (r--r--r--)? ";
  it.each([
    ['mv a b', `mv: replace ${mode}`],
    ['mv -i a b', `mv: replace ${mode}`],
    ['cp -i a b', "cp: unwritable 'b' (mode 0444, r--r--r--); try anyway? "],
  ])('%s', (line, question) => {
    const { pg, last } = type(locked(), line);
    expect(last).toEqual([question]);
    expect(recorded).toContain(`$ ${line}\n${question}`);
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
  it('rm -r LINK/ empties the directory, and mv LINK/ is refused', () => {
    const pg = type(one(), 'mkdir d; touch d/x').pg;
    pg.servers[0]!.fs.files['/home/cloud-user/l'] = {
      content: '',
      link: 'd',
      owner: 'cloud-user',
      group: 'cloud-user',
      mode: 0o777,
    };
    // Recorded on RHEL 9.8, 2026-12-22.
    expect(type(pg, 'mv l/ m; rm l/; rm -r l/; echo $?; ls . d').last).toEqual([
      "mv: cannot move 'l/' to 'm': Not a directory",
      "rm: cannot remove 'l/': Is a directory",
      "rm: cannot remove 'l/': Not a directory",
      '1',
      '.:',
      'd  l',
      '',
      'd:',
    ]);
    expect(type(pg, 'rm -rf l/; echo $?; ls d').last).toEqual(['0']);
  });

  it('a file is written through a link to it', () => {
    const { last } = type(
      one(),
      'echo vm.swappiness = 1 | sudo tee -a /etc/sysctl.d/99-sysctl.conf > /dev/null; tail -n 1 /etc/sysctl.conf; ls /etc/sysctl.d/99-sysctl.conf',
    );
    expect(last).toEqual(['vm.swappiness = 1', '/etc/sysctl.d/99-sysctl.conf']);
  });

  it('reads sets of characters in a pattern as bash does', () => {
    const { last } = type(
      one(),
      "mkdir g; cd g; touch a b c ']'",
      'echo [z-a] []a] [!a-b] [!]a] [^bc] [a\\-c] [a-b]* [a',
    );
    expect(last).toEqual(['[z-a] ] a ] c b c ] a a c a b [a']);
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
  it('knows what is on the image, and what a package installed', () => {
    const onImage = (n: string) => `(${n} is on this server, but the lab doesn't act it out yet)`;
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
    expect(type(one(), 'mongodump').last).toEqual(['-bash: mongodump: command not found']);
    for (const line of ['mongodump', '/usr/bin/mongodump', 'iptables', '/usr/sbin/iptables -L']) {
      expect(type(ready(), line).last).toEqual([onImage(line.replace(/^.*\/| .*$/g, ''))]);
    }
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

  it.each([
    ['echo ${x:-y}', '${...} with more than a name in it'],
    ['echo $((1 + 1))', 'arithmetic'],
    ['cat <<< x', 'here strings'],
    ['echo "[$(if true; then echo a; fi)]"', 'if statements'],
  ])('%s', (line, what) => {
    expect(type(one(), line).last[0]).toBe(`(the lab doesn't run ${what})`);
  });

  it('a reserved word is an ordinary word anywhere else', () => {
    expect(type(one(), 'echo for if; "for" x').last).toEqual([
      'for if',
      '-bash: for: command not found',
    ]);
  });
});

describe('sleep', () => {
  it('leaves whole seconds in date and file times', () => {
    const { last } = type(one(), 'sleep 0.5; date +%s; touch a; date -r a +%s');
    expect(last.every((l) => /^\d+$/.test(l))).toBe(true);
  });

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
  it('counts what worked, also in a shell that has exited', () => {
    const ran = (pg: Playground, re: RegExp) => queries.ranInShell(pg.servers[0]!, re);
    let { pg } = type(one(), 'sudo -i', 'getenforce');
    expect(ran(pg, /^getenforce/)).toBe(true);
    pg = type(pg, 'exit').pg;
    expect(ran(pg, /^getenforce/)).toBe(true);
    expect(ran(pg, /^mongod/)).toBe(false);
    // mongod isn't installed, so this one fails.
    pg = type(pg, 'mongod --version', 'whoami').pg;
    expect(ran(pg, /^mongod/)).toBe(false);
    expect(ran(pg, /^whoami/)).toBe(true);
  });

  it('is kept when ssh takes the place of an open terminal', () => {
    const { pg } = type(one(), 'echo first', 'sudo -i', 'echo second');
    const { out } = type({ ...pg, at: null }, 'ssh cloud-user@10.0.0.10', 'yes', 'history');
    expect(out.slice(-3)).toEqual(['    1  echo first', '    2  sudo -i', '    3  history']);
    expect(pg.servers[0]!.fs.files['/root/.bash_history']).toBeUndefined();
    const closed = type({ ...pg, at: null }, 'ssh cloud-user@10.0.0.10', 'yes').pg;
    expect(closed.servers[0]!.fs.files['/root/.bash_history']!.content).toBe('echo second\n');
    expect(type(pg, 'exit').pg.servers[0]!.fs.files['/root/.bash_history']!.content).toBe(
      'echo second\nexit\n',
    );
  });
});

describe('odd lines that once broke the lab', () => {
  it.each([
    ['sudo sed -i s/x/y/ /proc/version', /^sed: couldn't open temporary file \/proc\/sed/],
    ['sudo sed -i s/x/y/ /dev/null', /^sed: couldn't edit \/dev\/null: not a regular file$/],
    ['sudo mv / /tmp/x', /^mv: cannot move '\/' to a subdirectory of itself/],
    ['ulimit -n constructor', /^-bash: ulimit: constructor: invalid number$/],
    [
      'sudo cp /etc/hosts /sys/kernel/mm/transparent_hugepage/enabled',
      /^cp: error writing .*: Invalid argument$/,
    ],
  ])('%s', (line, said) => {
    const r = type(one(), line);
    expect(r.last[0]).toMatch(said);
    expect(JSON.parse(JSON.stringify(r.pg))).toEqual(r.pg);
  });

  it('mkdir -p names each directory as far as it was typed', () => {
    const { last } = type(
      one(),
      "mkdir -pv p/q; touch f; mkdir -p f/x; mkdir -p ''; mkdir -p /lib",
    );
    expect(last).toEqual([
      "mkdir: created directory 'p'",
      "mkdir: created directory 'p/q'",
      'mkdir: cannot create directory ‘f’: Not a directory',
      'mkdir: cannot create directory ‘’: No such file or directory',
    ]);
  });

  it('a copy into something deep inside itself ends', () => {
    const { last } = type(one(), 'mkdir -p a/b; cp -r a a/b/c; ls a/b/c; ls a/b/c/b');
    expect(last).toEqual(["cp: cannot copy a directory, 'a', into itself, 'a/b/c'", 'b']);
  });

  it.each(['x=5 | top -bn1', '> f | ps', 'sudo rm -rf /usr/lib; sudo firewall-cmd --reload'])(
    '%s',
    (line) => {
      expect(() => type(ready(), line, 'ls')).not.toThrow();
    },
  );

  it('a log the lab adds to has its real size', () => {
    const { last } = type(ready(), 'sudo cat /var/log/mongodb/mongod.log | wc -c');
    const { last: ls } = type(ready(), 'sudo ls -l /var/log/mongodb/mongod.log');
    expect(ls[0]!.split(/ +/)[4]).toBe(last[0]);
    expect(Number(last[0])).toBeGreaterThan(1000);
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
