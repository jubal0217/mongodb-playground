import type { Progress } from '../settings/settings';
import { change, settings } from '../settings/store';
import type { Running } from './start';
import { remove } from './storage';

/** The labs of this tab. The pages that only list them load this without the simulator. */
export const running = new Map<string, Running>();

/** Ends a lab in this tab. Opened again, it goes on from its saved copy. */
export function endLab(id: string): void {
  running.get(id)?.dispose();
  running.delete(id);
}

/** Ends a lab and deletes its saved copy. Opened again, it starts from the beginning. */
export function deleteLab(id: string): void {
  endLab(id);
  remove(id).catch(console.error);
  list(id, null);
}

/** Reset in the lab itself. A copy that couldn't be read is not the lab the learner sees. */
export const resetLab = (id: string): void => (running.get(id)?.saves ? deleteLab(id) : endLab(id));

/** Keeps the settings' list of saved labs, which a page can read before it is drawn. */
export function list(id: string, progress: Progress | 'unknown' | null): void {
  const saved = { ...settings().saved };
  delete saved[id];
  if (progress) saved[id] = progress;
  const same = JSON.stringify(saved) === JSON.stringify(settings().saved);
  if (!same) change({ saved });
}
