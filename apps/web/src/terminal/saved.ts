import type { Scenario } from '@playground/scenarios';
import type { Playground } from '@playground/sim-core';
import { SCHEMA_VERSION } from '@playground/sim-core';
import type { SavedGuide } from './guide';
import type { LabNote } from './session';

/** Bumped whenever a saved lab can no longer be read as is, apart from its playground. */
export const FORMAT = 1;

/** A terminal: its lines with their colours, and what the line being typed starts with. */
export interface SavedPane {
  /** Null for the laptop. */
  server: number | null;
  lines: string[];
  lead: string;
}

/** A lab as it was left, in plain JSON. */
export interface SavedLab {
  format: typeof FORMAT;
  pg: Playground;
  /** How far the lab's clock is ahead of real time, in seconds. */
  ahead: number;
  panes: SavedPane[];
  /** Newest first. */
  notes: LabNote[];
  fresh: number | null;
  guide: SavedGuide | null;
}

/** Whether this version of the site can go on with a saved lab. */
export const readable = (saved: SavedLab, { nodes }: Scenario): boolean =>
  saved.format === FORMAT &&
  saved.pg.schemaVersion === SCHEMA_VERSION &&
  saved.pg.servers.length === nodes.length;
