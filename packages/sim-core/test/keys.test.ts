import { describe, expect, it } from 'vitest';
import { complete, endOfInput, exec, focusServer, interrupt, prompt } from '../src';
import type { ExecResult, Playground } from '../src';
import { PLAYGROUNDS } from './playgrounds';

/**
 * What the keys do besides typing: Tab, Ctrl+C, Ctrl+D, `!!` and pasting. The expected text is in
 * fixtures/reference/rhel-9.8-everyday: tab, keys, history, paste, hostname and mongosh-keys.
 */

const one = () => PLAYGROUNDS['one-server']!();
const ready = () => PLAYGROUNDS['three-servers-replset-ready']!();
const run = (pg: Playground, ...lines: string[]) =>
  lines.reduce((at, line) => exec(at, line).playground, pg);
const text = (r: ExecResult) => r.output.map((l) => l.text);
const typed = (pg: Playground, line: string) => text(exec(pg, line));

describe('Tab', () => {
  const pg = run(
    one(),
    'mkdir -p tt/alpha tt/alps tt/Dir/sub "tt/two words"; cd tt; touch apple.txt .hidden "it\'s" \'do$x\'',
    'echo x > .hidden; cp /etc/hosts "a file"; mkdir ../out; ls /lib > /dev/null',
  );
  const tab = (line: string) => {
    const c = complete(pg, line);
    return c && [line.slice(0, c.from) + c.text, ...c.options];
  };

  it.each([
    ['cat /etc/yum.re', 'cat /etc/yum.repos.d/'],
    ['ls two', 'ls two\\ words/'],
    ['ls "two', 'ls "two words"/'],
    ["ls 'two", "ls 'two words'/"],
    ['ls "tw', 'ls "two words"/'],
    ['cd app', 'cd apple.txt '],
    ['ls it', "ls it\\'s "],
    ['ls do', 'ls do\\$x '],
    ['ls .h', 'ls .hidden '],
    ['ls ~/tt/ap', 'ls ~/tt/apple.txt '],
    ['ls ~clo', 'ls ~cloud-user/'],
    ['ls ~cloud-user/tt/ap', 'ls ~cloud-user/tt/apple.txt '],
    ['ls $HOME/tt/ap', 'ls $HOME/tt/apple.txt '],
    ['ls "$HOME/tt/tw', 'ls "$HOME/tt/two words"/'],
    ['ls ../ou', 'ls ../out/'],
    ['ls /bin/hostnamec', 'ls /bin/hostnamectl '],
    ['/usr/bin/hostnamec', '/usr/bin/hostnamectl '],
    ['./Di', './Dir/'],
    ['hostnamec', 'hostnamectl '],
    ['echo hi; hostnamec', 'echo hi; hostnamectl '],
    ['ls | hostnamec', 'ls | hostnamectl '],
    ['echo $(hostnamec', 'echo $(hostnamectl '],
    ['A=1 hostnamec', 'A=1 hostnamectl '],
    ['A=ap', 'A=apple.txt '],
    ['echo hi > ap', 'echo hi > apple.txt '],
    ['dd if=ap', 'dd if=apple.txt '],
    ['echo x:ap', 'echo x:apple.txt '],
    ['echo $HOM', 'echo $HOME/'],
    ['echo ${HOM', 'echo ${HOME}/'],
    ['echo "$HOM', 'echo "$HOME"/'],
    ['echo $USE', 'echo $USER '],
  ])('completes %s', (line, want) => {
    expect(tab(line)).toEqual([want]);
  });

  it('goes as far as the matches agree, and lists them', () => {
    expect(tab('ls al')).toEqual(['ls alp', 'alpha/', 'alps/']);
    expect(tab('cd a')).toEqual(['cd a', 'a file', 'alpha/', 'alps/', 'apple.txt']);
    expect(tab("ls 'a")).toEqual(["ls 'a", 'a file', 'alpha/', 'alps/', 'apple.txt']);
    expect(tab('host')).toEqual(['host', 'hostid', 'hostname', 'hostnamectl']);
    expect(tab('ls .')).toEqual(['ls .', './', '../', '.hidden']);
    expect(tab('./')).toEqual(['./', 'alpha/', 'alps/', 'Dir/', 'two words/']);
    expect(tab('echo $HO')).toEqual(['echo $HO', '$HOME', '$HOSTNAME']);
    expect(tab('')!.length).toBeGreaterThan(800);
  });

  it('finds nothing in what the image cannot complete', () => {
    for (const line of ['zzz', 'ls -', 'sudo systemc', 'hostnamectl set-h', 'ls /root/n'])
      expect(tab(line), line).toBeNull();
    expect(complete(run(pg, 'sudo -i', 'touch notes', 'cd /'), 'ls /root/n')?.text).toBe('notes ');
  });

  it('completes in the middle of a line, and in a line that goes on', () => {
    expect(complete(pg, 'ls app more', 6)).toEqual({ from: 3, text: 'apple.txt', options: [] });
    expect(complete(run(pg, 'echo "a'), 'b" ap')).toMatchObject({ from: 3, text: 'apple.txt ' });
    expect(complete(run(pg, 'ls &&'), 'hostnamec')?.text).toBe('hostnamectl ');
  });

  it.each([
    ['cat "/etc/os-relea|"', 'cat "/etc/os-release|"'],
    ["cat '/etc/os-relea|'", "cat '/etc/os-release|'"],
    ['cat "/etc/os-relea|" more', 'cat "/etc/os-release|" more'],
    ['ls "/etc/yum.re|"', 'ls "/etc/yum.repos.d/|"'],
    ['ls "$HOM|"', 'ls "$HOME|"'],
    ['hostnamec|"x"', 'hostnamectl|"x"'],
    ['echo $PW|', 'echo $PWD/|'],
  ])('minds what follows the cursor in %s', (line, want) => {
    const [before = '', after] = line.split('|');
    const c = complete(pg, before + after, before.length)!;
    expect(`${before.slice(0, c.from)}${c.text}|${after}`).toBe(want);
  });

  it('knows a program once its package is there', () => {
    expect(complete(one(), 'mongod')).toBeNull();
    expect(complete(ready(), 'mongosh')?.text).toBe('mongosh ');
  });

  it('knows ssh on the laptop, and does nothing in mongosh or a question', () => {
    expect(complete({ ...one(), at: null }, 'ss')?.text).toBe('ssh ');
    expect(complete(run(ready(), 'mongosh --quiet'), 'db.')).toBeNull();
    expect(complete(run(one(), 'su -'), 'l')).toBeNull();
  });
});

describe('Ctrl+C', () => {
  it('drops the line, or an unfinished command', () => {
    const r = interrupt(run(one(), 'echo "open'), true);
    expect(text(r)).toEqual(['^C']);
    expect(prompt(r.playground)).toMatch(/\$ $/);
    expect(typed(r.playground, 'echo $?')).toEqual(['130']);
  });

  it('ends a question, and the rest of its line', () => {
    const asked = run(one(), 'touch f; rm -i f; echo next');
    const r = interrupt(asked, false);
    expect(text(r)).toEqual(['^C']);
    expect(typed(r.playground, 'echo $? *')).toEqual(['130 f']);
  });

  it('keeps an unfinished command in the history', () => {
    const r = interrupt(run(one(), 'echo "b', 'c'), false);
    expect(r.playground.servers[0]!.shell.history).toEqual(['echo "b\nc']);
  });

  it('is an answer to dnf, which ends by itself', () => {
    const r = interrupt(run(one(), 'sudo yum install make; echo next $?'), false);
    expect(text(r)).toEqual(['^COperation aborted.', 'next 1']);
  });

  it('is not echoed where a password goes', () => {
    const r = interrupt(run(one(), 'su -'), true);
    expect(text(r)).toEqual(['']);
    expect(r).toMatchObject({ secret: false, playground: { ask: null } });
  });

  it('leaves mongosh the second time, on an empty line', () => {
    const LEAVE = '(To exit, press Ctrl+C again or Ctrl+D or type .exit)';
    const open = run(ready(), 'mongosh --quiet', 'let c = {');
    const back = interrupt(open, false);
    expect(prompt(back.playground)).toBe('test> ');
    const first = interrupt(back.playground, false);
    expect(text(first)).toEqual(['', LEAVE]);
    expect(prompt(interrupt(first.playground, false).playground)).toMatch(/^\[cloud-user@/);
    const between = interrupt(run(first.playground, 'db'), false);
    expect(text(between)).toEqual(['', LEAVE]);
    expect(text(interrupt(interrupt(first.playground, true).playground, false))[1]).toBe(LEAVE);
  });
});

describe('Ctrl+D', () => {
  it('leaves the shell with its last status', () => {
    const r = endOfInput(run(one(), 'sudo -i', 'false'));
    expect(text(r)).toEqual(['', 'logout']);
    expect(typed(r.playground, 'echo $?')).toEqual(['1']);
    const out = endOfInput(r.playground);
    expect(text(out)).toEqual(['', 'logout', 'Connection to 10.0.0.10 closed.']);
    expect(text(endOfInput(out.playground))[1]).toContain('this is your laptop');
  });

  it('ends a heredoc with a warning, and runs it', () => {
    const r = endOfInput(run(one(), 'cat <<EOF', 'body'));
    expect(text(r)).toEqual([
      '',
      "-bash: warning: here-document at line 1 delimited by end-of-file (wanted `EOF')",
      'body',
    ]);
  });

  it('leaves the heredoc in the history as it was typed', () => {
    const r = endOfInput(run(one(), 'cat <<EOF', 'body'));
    expect(r.playground.servers[0]!.shell.history).toEqual(['cat <<EOF\nbody\n']);
  });

  it('after a backslash, bash still reads the line', () => {
    const r = endOfInput(run(one(), 'echo a\\'));
    expect(text(r)).toEqual(['']);
    expect(prompt(r.playground)).toBe('> ');
  });

  it.each([
    ['echo "open', '"'],
    ["echo 'open", "'"],
    ['echo $(echo a', ')'],
    ['echo `echo a', '`'],
  ])('finds %s unfinished, and stays', (line, quote) => {
    const r = endOfInput(run(one(), line));
    expect(text(r)).toEqual([
      '',
      `-bash: unexpected EOF while looking for matching \`${quote}'`,
      '-bash: syntax error: unexpected end of file',
    ]);
    expect(typed(r.playground, 'echo $?')).toEqual(['2']);
  });

  it('after && it is the end of the shell too', () => {
    expect(text(endOfInput(run(one(), 'echo hi &&')))).toEqual([
      '',
      '-bash: syntax error: unexpected end of file',
      'logout',
      'Connection to 10.0.0.10 closed.',
    ]);
  });

  it('is no answer to a question', () => {
    const no = (...lines: string[]) => text(endOfInput(run(one(), ...lines)));
    expect(no('sudo yum install make; echo $?')).toEqual(['Operation aborted.', '1']);
    expect(no('touch f; rm -i f; ls')).toEqual(['f']);
    expect(no('su -; echo $?')).toEqual(['', 'su: Authentication failure', '1']);
  });

  it('leaves mongosh, but not while a line goes on', () => {
    const pg = run(ready(), 'mongosh --quiet; echo left $?');
    expect(text(endOfInput(pg))).toEqual(['', 'left 0']);
    expect(prompt(endOfInput(run(pg, 'let d = {')).playground)).toBe('| ');
  });
});

describe('pasted lines', () => {
  it('run in order, each with its own line in the history', () => {
    const r = exec(one(), '  echo lead\n\n# note\necho $? "a\nb"\nfoo(\necho end');
    expect(text(r).filter((l) => !l.startsWith('('))).toEqual(['lead', '0 a', 'b', 'end']);
    expect(typed(r.playground, 'history | wc -l')).toEqual(['7']);
  });

  it('wait for a question, and go on whatever the answer is', () => {
    const asked = run(one(), 'sudo yum install make\necho next');
    expect(typed(asked, 'n')).toEqual(['Operation aborted.', 'next']);
    expect(text(interrupt(asked, false))).toEqual(['^COperation aborted.', 'next']);
    const rm = run(one(), 'touch f; rm -i f; echo same\necho pasted');
    expect(text(interrupt(rm, false))).toEqual(['^C', 'pasted']);
  });

  it('wait for the shell one of them opens', () => {
    const inner = run(one(), 'sudo -i\nwhoami\necho hi');
    expect(typed(inner, 'whoami')).toEqual(['root']);
    expect(typed(inner, 'exit')).toEqual(['logout', 'cloud-user', 'hi']);
  });

  it('can end in an unfinished command', () => {
    const { playground, output } = exec(one(), 'echo a\necho b &&');
    expect(output.map((l) => l.text)).toEqual(['a']);
    expect(prompt(playground)).toBe('> ');
    expect(typed(playground, 'echo c')).toEqual(['b', 'c']);
  });

  it('lose only the line whose ! finds nothing', () => {
    expect(typed(one(), 'echo "a\n!nope\nb"\necho d')).toEqual([
      '-bash: !nope: event not found',
      'a',
      'b',
      'd',
    ]);
    expect(typed(one(), '!nope\necho after').at(-1)).toBe('after');
    const open = exec(one(), 'echo "a\n!nope').playground;
    expect(typed(open, 'b"')).toEqual(['a', 'b']);
  });

  it('are one program in mongosh', () => {
    expect(typed(run(ready(), 'mongosh --quiet'), 'let a = 1\na + 1')).toEqual(['2']);
  });
});

describe('history expansion', () => {
  const said = (history: string[], line: string) => typed(run(one(), ...history), line);

  it.each([
    [['echo a b c'], '!!', 'echo a b c'],
    [['echo a b c'], '!ec', 'echo a b c'],
    [['echo a b c'], 'echo !$', 'echo c'],
    [['echo hello world'], 'echo !^ !* !:1 !!:$', 'echo hello hello world hello world'],
    [['echo hello world'], 'echo !!:0', 'echo echo'],
    [['echo a b c'], 'echo !:1-2 !:2-$', 'echo a b b c'],
    [['whoami', 'pwd'], '!-2', 'whoami'],
    [['whoami', 'pwd'], '!1', 'whoami'],
    [['echo "one two" x', 'pwd'], '!?two?', 'echo "one two" x'],
    [['echo "one two" x'], 'echo !:1', 'echo "one two"'],
    [['whoami'], 'sudo !!', 'sudo whoami'],
    [['whoami'], '^who^sudo who', 'sudo whoami'],
    [["echo 'x!!'"], 'echo "say !!"', 'echo "say echo \'x!!\'"'],
    [['ls;pwd'], 'echo !:2', 'echo pwd'],
  ])('after %j, %s', (history, line, want) => {
    expect(said(history, line)[0]).toBe(want);
  });

  it('leaves other uses of ! alone', () => {
    const lines = ['echo "x!"', "echo 'x!!'", 'echo hi!', 'echo a != b', 'echo \\!\\!'];
    const shown = lines.map((l) => said(['pwd'], l));
    expect(shown).toEqual([['x!'], ['x!!'], ['hi!'], ['a != b'], ['!!']]);
    expect(said(['pwd'], 'echo $! ok')).toEqual(['ok']);
    const quoted = run(one(), 'pwd', "echo '!!");
    expect(typed(quoted, "!!'")).toEqual(['!!', '!!']);
  });

  it('leaves heredocs and comments alone', () => {
    const script = "cat > s.sh <<'EOF'\n#!/bin/bash\nname=Hello!world\necho !!\nEOF";
    const body = ['#!/bin/bash', 'name=Hello!world', 'echo !!'];
    expect(typed(run(one(), script), 'cat s.sh')).toEqual(body);
    expect(typed(run(one(), ...script.split('\n')), 'cat s.sh')).toEqual(body);
    expect(said([], 'echo one # !nope')).toEqual(['one']);
    expect(said([], '# !nope')).toEqual([]);
    expect(said([], 'echo one#!nope')).toEqual(['-bash: !nope: event not found']);
  });

  it('says what it cannot find, and runs nothing', () => {
    expect(said([], '!nope')).toEqual(['-bash: !nope: event not found']);
    for (const line of ['echo !;', 'echo !|cat', 'echo !&&pwd'])
      expect(said(['pwd'], line), line).toEqual(['-bash: !: event not found']);
    expect(said(['pwd'], '!99')).toEqual(['-bash: !99: event not found']);
    expect(said(['pwd'], '^nope^x')).toEqual(['-bash: :s^nope^x: substitution failed']);
    expect(said(['pwd'], 'echo !:5')).toEqual(['-bash: :5: bad word specifier']);
    expect(said(['pwd'], '!pwd:p')[0]).toContain("the lab doesn't run history modifiers");
    expect(exec(one(), '!nope').playground.servers[0]!.shell.history).toEqual([]);
  });

  it('joins a line that ends in a backslash to the next one', () => {
    const r = exec(one(), 'echo line1 \\\n  more');
    expect(text(r)).toEqual(['line1 more']);
    expect(r.playground.servers[0]!.shell.history).toEqual(['echo line1   more']);
  });

  it('goes in the history as what it stood for', () => {
    expect(said(['whoami', 'sudo !!'], 'history')).toEqual([
      '    1  whoami',
      '    2  sudo whoami',
      '    3  history',
    ]);
  });
});

describe('the name in the prompt', () => {
  const named = exec(one(), 'sudo hostnamectl set-hostname play.example');

  it('stays what it was when the shell started', () => {
    expect(prompt(named.playground)).toBe('[cloud-user@mongodb0 ~]$ ');
    expect(named.notes[0]?.text).toContain('To see play there');
    expect(typed(named.playground, 'echo $HOSTNAME; hostname')).toEqual([
      'mongodb0.example.net',
      'play.example',
    ]);
  });

  it('is new in a new shell, and so is $HOSTNAME in a login shell', () => {
    const inner = run(named.playground, 'bash');
    expect(prompt(inner)).toBe('[cloud-user@play ~]$ ');
    expect(typed(inner, 'echo $HOSTNAME')).toEqual(['mongodb0.example.net']);
    expect(typed(inner, 'exit')).toEqual(['exit']);
    const root = run(named.playground, 'sudo -i');
    expect(prompt(root)).toBe('[root@play ~]# ');
    expect(typed(root, 'echo $HOSTNAME')).toEqual(['play.example']);
    const again = run(named.playground, 'exit', 'ssh cloud-user@10.0.0.10', 'yes');
    expect(prompt(again)).toBe('[cloud-user@play ~]$ ');
  });

  it('is not mentioned when the prompt shows the same name', () => {
    const same = exec(one(), 'sudo hostnamectl set-hostname mongodb0.example.org');
    expect(same.notes).toEqual([]);
  });

  it('is each server its own', () => {
    const pg = focusServer(ready(), 1);
    expect(prompt(run(pg, 'sudo hostnamectl set-hostname other'))).toMatch(/@mongodb1 /);
  });
});

describe('bash on its own', () => {
  it('opens a shell with the same directory and exported variables', () => {
    const pg = run(one(), 'X=1; Y=2; export Y; export Z=3; cd /etc', 'A=5 bash');
    expect(typed(pg, 'echo "[$X$Y$Z$A]"; pwd; whoami')).toEqual(['[235]', '/etc', 'cloud-user']);
    expect(typed(run(one(), 'X=1'), 'export | grep -c X=')).toEqual(['0']);
    expect(typed(run(one(), 'sudo bash'), 'whoami')).toEqual(['root']);
  });

  it('runs no scripts, and says so', () => {
    for (const line of [
      'bash x.sh',
      'echo ls | bash',
      'bash <<EOF\nls\nEOF',
      'bash < /etc/hosts',
    ]) {
      const r = exec(one(), line);
      expect(text(r)[0], line).toContain('the lab starts bash only on its own');
      expect(prompt(r.playground), line).toBe('[cloud-user@mongodb0 ~]$ ');
    }
  });
});

describe('the time a command takes', () => {
  it('shows in the lines around the wait', () => {
    const r = exec(one(), 'echo a; sleep 5; echo b', 0);
    expect(r.output.map((l) => l.at - r.began)).toEqual([0, 5]);
  });
});
