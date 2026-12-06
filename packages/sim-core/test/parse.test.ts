import { describe, expect, it } from 'vitest';
import { parse } from '../src';

const kind = (src: string) => parse(src).kind;

describe('parse', () => {
  it('waits for more input the way bash shows its > prompt', () => {
    for (const src of [
      "echo 'a",
      'echo "a',
      'echo a |',
      'true &&',
      'false ||',
      'echo a\\',
      'cat <<EOF',
      'cat <<EOF\nbody',
      'echo $(date',
      'echo ${HOME',
    ])
      expect(kind(src), src).toBe('incomplete');
  });

  it('reports the token bash names in its syntax errors', () => {
    expect(parse('| cat')).toEqual({ kind: 'error', token: '|' });
    expect(parse('echo a ;; echo b')).toEqual({ kind: 'error', token: ';' });
    expect(parse('echo >')).toEqual({ kind: 'error', token: 'newline' });
    expect(parse('echo > |')).toEqual({ kind: 'error', token: '|' });
  });

  it('says so for features the lab leaves out', () => {
    expect(parse('sleep 5 &')).toEqual({ kind: 'unsupported', what: 'background jobs' });
    expect(parse('(cd /tmp)')).toEqual({ kind: 'unsupported', what: 'subshells' });
  });

  it('splits assignments from command words', () => {
    const r = parse('A=1 B="two words" env');
    expect(r.kind).toBe('ok');
    if (r.kind !== 'ok') return;
    const cmd = r.script[0]!.first[0]!;
    expect(cmd.assigns.map((a) => a.name)).toEqual(['A', 'B']);
    expect(cmd.words).toHaveLength(1);
  });

  it('reads redirects with and without fd numbers', () => {
    const r = parse('cmd 2>&1 >out <in 2>>err &>all');
    if (r.kind !== 'ok') throw new Error(r.kind);
    const ops = r.script[0]!.first[0]!.redirects.map((x) => `${x.fd}${x.op}`);
    expect(ops).toEqual(['2>&', '1>', '0<', '2>>', '1>', '2>&']);
  });

  it('treats a quoted heredoc delimiter as "no expansion"', () => {
    const quoted = parse("cat <<'X'\n$HOME\nX");
    const plain = parse('cat <<X\n$HOME\nX');
    if (quoted.kind !== 'ok' || plain.kind !== 'ok') throw new Error('parse failed');
    expect(quoted.script[0]!.first[0]!.redirects[0]!.target).toEqual([
      { t: 'lit', v: '$HOME\n', q: true },
    ]);
    expect(plain.script[0]!.first[0]!.redirects[0]!.target[0]).toEqual({
      t: 'var',
      name: 'HOME',
      q: true,
    });
  });

  it('strips leading tabs with <<-', () => {
    const r = parse('cat <<-X\n\t\tindented\n\tX');
    if (r.kind !== 'ok') throw new Error(r.kind);
    expect(r.script[0]!.first[0]!.redirects[0]!.target).toEqual([
      { t: 'lit', v: 'indented\n', q: true },
    ]);
  });
});
