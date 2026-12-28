import type { ReactNode } from 'react';
import type { DocmapEntry } from '@playground/docmap/schema';
import type { Docmap, Scenario } from '@playground/scenarios';
import {
  forMongosh,
  inOrder,
  serversOf,
  stepCommands,
  triesConnection,
} from '@playground/scenarios';
import { Blocks, Words } from '../components/Words';
import { plain } from '../content/markdown';
import type { Row } from './rows';
import { linkOf, rowFrom, sectionOf, sourceOf } from './rows';
import type { LabText } from './text';

/** Where a step comes from: a section of the docs, or another source. */
export interface Source {
  kind: Row['kind'];
  name: string;
  href?: string;
  /** What the lab changed or added. */
  note?: string;
  /** The docs' own text, when the step's command writes it another way. */
  quote?: string;
}

/** What a step's card shows whatever the learner does. */
export interface StepInfo {
  id: string;
  title: string;
  /** Its number among the steps the lab needs, or null for the others. */
  number: number | null;
  /** The name of the group of optional steps it is in. */
  group: string | null;
  servers: number[];
  say: ReactNode;
  /** The same without markup, for a screen reader's announcement. */
  spoken: string;
  why: ReactNode;
  sources: Source[];
  /** The commands on each server, by the server's index. */
  rows: Record<number, Row[]>;
}

function sourceFrom(e: DocmapEntry): Source {
  const kind = e.kind;
  const own = e.method && e.method.kind !== kind;
  return {
    kind,
    name: kind === 'extra' ? sourceOf(e) : sectionOf(e),
    href: linkOf(e),
    note:
      kind === 'official' && e.method
        ? own
          ? 'The command is written for this lab.'
          : `Adapted: ${e.method.source}.`
        : undefined,
    quote: own ? e.exact : undefined,
  };
}

export function stepInfos(sc: Scenario, docmap: Docmap, text: LabText): StepInfo[] {
  let number = 0;
  return sc.steps.map((st) => {
    const servers = serversOf(sc, st);
    const rows = (k: number) =>
      st.read ? [] : stepCommands(st, docmap, k).map((c) => rowFrom(docmap.get(c.docs)!, c.text));
    const { say, why } = text.steps[st.id]!;
    return {
      id: st.id,
      title: st.title,
      number: st.read || st.optional ? null : ++number,
      group: st.group ?? null,
      servers,
      say: <Words text={say} />,
      spoken: plain(say),
      why: <Blocks blocks={why} />,
      sources: st.docs.map((id) => sourceFrom(docmap.get(id)!)),
      rows: Object.fromEntries(servers.map((k) => [k, rows(k)])),
    };
  });
}

/**
 * The commands of a lab without its mistakes, to do it again on real servers. A command for the
 * shell comes after an exit when mongosh is open on that server, and a comment in mongosh is one
 * that JavaScript reads.
 */
export function script(sc: Scenario, docmap: Docmap): string {
  const open = new Set<number>();
  return inOrder(sc)
    .flatMap(({ step, server }) => {
      const st = sc.steps.find((s) => s.id === step)!;
      if (st.onPurpose) return [];
      const where = sc.nodes.length > 1 ? `On ${sc.nodes[server]!.name}: ` : '';
      const commands = stepCommands(st, docmap, server).map(({ text }) => text);
      const lines: string[] = [];
      const comment = (text: string) => lines.push(`${open.has(server) ? '//' : '#'} ${text}`);
      if (open.has(server) && !forMongosh(commands[0]!)) {
        lines.push('exit');
        open.delete(server);
      }
      comment(where + st.title);
      for (const text of commands) {
        if (!forMongosh(text) && open.delete(server)) lines.push('exit');
        if (text.startsWith('ssh ')) comment('On your own computer, once the server is back:');
        lines.push(text);
        if (triesConnection(text)) lines.push('exit');
        else if (/^mongosh\b(?!.*--(?:eval|version))/.test(text)) open.add(server);
      }
      return [lines.join('\n')];
    })
    .join('\n\n');
}
