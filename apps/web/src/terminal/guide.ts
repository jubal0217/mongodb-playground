import type { DocmapEntry } from '@playground/docmap/schema';
import type { First, Goal, Scenario } from '@playground/scenarios';
import { goals, nextGoal, nextHint, question, stepCommands } from '@playground/scenarios';
import type { Playground } from '@playground/sim-core';
import type { Row } from '../lab/rows';
import { rowOf } from '../lab/rows';
import type { Progress } from '../settings/settings';
import type { Place } from './place';
import { key } from './place';

export type { Place };

/** The next thing to do, for the card of the step it belongs to. */
export interface Hint extends Place {
  first: First | null;
  text: string;
  /** The command that comes first, if one does. */
  move: Row | null;
  /** The step's commands still to type, in order. */
  type: Row[];
}

/** What the lab came to, once every step was done. */
export interface Built {
  /** Read from the servers when the last step was done. */
  proof: string;
  /** Commands typed until then. */
  commands: number;
}

export interface LabProgress extends Progress {
  /** The steps the lab needs. */
  count: number;
}

/** What the lab panel shows of the lab. */
export interface GuideView {
  /** The servers each step is done on, by the step's id. */
  done: Record<string, number[]>;
  /** The step to do next, of those the lab needs. Null once the lab is finished. */
  next: Place | null;
  progress: LabProgress;
  /** The hint for the next step. While an optional step is open, optional steps count too. */
  hint: Hint | null;
  /** The step whose card is open, and the server it is open for. */
  open: Place;
  /** The learner asked for the hint of the step that is open. */
  hinted: boolean;
  /** What was typed when each step got done, by `step@server`. */
  did: Record<string, string>;
  built: Built | null;
  /** The summary of the finished lab: null until then, and new until it has been in view. */
  summary: 'new' | 'open' | 'closed' | null;
}

/** What a guide can't read from the servers. */
export interface SavedGuide {
  open: Place;
  hinted: string | null;
  commands: number;
  line: string;
  lines: string[];
  did: Record<string, string>;
  built: Built | null;
  summary: GuideView['summary'];
}

/** Follows a learner through a scenario's steps. The card that is open changes only when asked. */
export class Guide {
  private readonly docmap: ReadonlyMap<string, DocmapEntry>;
  private goals: Goal[];
  private open: Place;
  /** The place whose hint was asked for. */
  private hinted: string | null = null;
  private commands = 0;
  private line = '';
  private lines: string[] = [];
  private did: Record<string, string> = {};
  private built: Built | null = null;
  private summary: GuideView['summary'] = null;

  constructor(
    private readonly sc: Scenario,
    docmap: readonly DocmapEntry[],
    private pg: Playground,
    saved: SavedGuide | null = null,
  ) {
    this.docmap = new Map(docmap.map((e) => [e.id, e]));
    if (saved) {
      this.hinted = saved.hinted;
      this.commands = saved.commands;
      this.line = saved.line;
      this.lines = [...saved.lines];
      this.did = { ...saved.did };
      this.built = saved.built;
      this.summary = saved.summary;
    }
    this.goals = this.goalsNow();
    const open = this.goals.find((g) => saved && key(g) === key(saved.open));
    const { step, server } = open ?? nextGoal(sc, pg, {}, this.goals) ?? this.goals[0]!;
    this.open = { step, server };
  }

  save(): SavedGuide {
    const { open, hinted, commands, line, lines, did, built, summary } = this;
    return { open, hinted, commands, line, lines: [...lines], did: { ...did }, built, summary };
  }

  private goalsNow(): Goal[] {
    const all = goals(this.sc, this.pg);
    // A finished lab stays finished, whatever the learner tries out in it.
    if (this.built) for (const g of all) if (!g.optional && g.status === 'todo') g.status = 'done';
    return all;
  }

  /** A command was typed at a prompt, or with `more` the next line of one that isn't finished. */
  typed(line: string, more: boolean): void {
    if (more) this.line += `\n${line}`;
    if (more || !line.trim()) return;
    this.line = line;
    this.lines.push(line);
    if (!this.built) this.commands++;
  }

  /**
   * The lab moved on, because of a command or, with `waited`, by the clock alone. Returns what
   * that did to the steps, in words.
   */
  update(pg: Playground, waited = false): string[] {
    const { pg: from, goals: before } = this;
    this.pg = pg;
    this.goals = this.goalsNow();
    // The card's commands name its server, so it follows the terminal to another one.
    if (pg.at !== from.at && pg.at !== null && this.serversOf(this.open.step).includes(pg.at)) {
      this.show({ step: this.open.step, server: pg.at });
    }
    const news = this.goals.filter((g, k) => g.status === 'done' && before[k]!.status === 'todo');
    for (const g of news) this.did[key(g)] = waited ? this.lastFor(g) : this.line;
    const said = news.map((g) => `Step done${this.on(g)}: ${g.title}.`);
    if (this.built || nextGoal(this.sc, pg, {}, this.goals)) return said;
    this.built = { proof: this.sc.proof(pg), commands: this.commands };
    this.summary = 'new';
    return [...said, 'Lab complete. The summary is at the top of the Steps tab.'];
  }

  /** Opens a step's card. Without a server, for the one the terminal is on if the step is for it. */
  show({ step, server }: { step: string; server?: number }): void {
    const servers = this.serversOf(step);
    const { at } = this.pg;
    const here = at !== null && servers.includes(at) ? at : servers[0]!;
    this.open = { step, server: server ?? here };
    if (this.hinted !== key(this.open)) this.hinted = null;
  }

  /** Shows the hint in the card of the step it is for. Returns it as lines for the terminal. */
  ask(): string[] {
    const { hint } = this.view();
    const waits = question(this.pg);
    if (hint) {
      if (key(hint) !== key(this.open)) this.show(hint);
      this.hinted = key(hint);
    }
    if (waits) return [waits.text];
    if (!hint) return ['Every step is done. The Steps tab has the summary.'];
    if (hint.first?.kind === 'server' && !hint.move) return [hint.first.text];
    const text = hint.first ? `${hint.first.text} ${hint.text}` : hint.text;
    const rows = hint.move ? [hint.move, ...hint.type] : hint.type;
    return [text, ...rows.flatMap((r) => r.text.split('\n')).map((l) => `  ${l}`)];
  }

  showSummary(open: boolean): void {
    this.summary = open ? 'open' : 'closed';
  }

  /** Each step counts once for each of its servers. */
  progress(): LabProgress {
    const needed = this.sc.steps.filter((s) => !s.read && !s.optional);
    const all = this.goals.filter((g) => needed.some((s) => s.id === g.step));
    const next = nextGoal(this.sc, this.pg, {}, this.goals);
    const done = all.filter((g) => g.status === 'done').length;
    const many = !!next && this.serversOf(next.step).length > 1;
    return {
      step: next && needed.findIndex((s) => s.id === next.step) + 1,
      ...(many && { server: this.pg.servers[next.server]!.name }),
      count: needed.length,
      percent: Math.floor((100 * done) / all.length),
    };
  }

  view(): GuideView {
    const { sc, pg, goals: all, open, built } = this;
    const optional = !!sc.steps.find((s) => s.id === open.step)!.optional;
    const next = nextGoal(sc, pg, {}, all);
    const h = nextHint(sc, pg, this.docmap, { optional }, all);
    const row = (text: string) => rowOf(this.docmap, text);
    const first = h?.first;
    const move = first?.type && first.kind !== 'question' ? row(first.type) : null;
    const hint = h && { ...h, move, type: h.type.map(row) };
    const done: Record<string, number[]> = {};
    for (const g of all) if (g.status === 'done') (done[g.step] ??= []).push(g.server);
    return {
      done,
      next: next && { step: next.step, server: next.server },
      progress: this.progress(),
      hint,
      open,
      hinted: !!hint && this.hinted === key(hint) && this.hinted === key(open),
      did: { ...this.did },
      built,
      summary: this.summary,
    };
  }

  /** The last of the step's own commands that was typed: the clock did the rest. */
  private lastFor({ step, server }: Place): string {
    const st = this.sc.steps.find((s) => s.id === step)!;
    const own = stepCommands(st, this.docmap, server).map((c) => c.text);
    return this.lines.findLast((l) => own.includes(l.trim())) ?? '';
  }

  private serversOf(step: string): number[] {
    return this.goals.filter((g) => g.step === step).map((g) => g.server);
  }

  private on(g: Goal): string {
    return this.serversOf(g.step).length > 1 ? ` on ${this.pg.servers[g.server]!.name}` : '';
  }
}
