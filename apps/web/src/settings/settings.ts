/** How far a lab is. */
export interface Progress {
  /** The number of the step to do next. Null once the lab is complete. */
  step: number | null;
  percent: number;
}

/** What the learner chose in the Guide, and what the site has already shown them. */
export interface Settings {
  theme: 'system' | 'light' | 'dark';
  /** The computer's own setting counts too. */
  lessMotion: boolean;
  /** A command's output appears at once, however long the command takes. */
  atOnce: boolean;
  /** The names of the provenance icons show next to them. */
  iconNames: boolean;
  /** The tour is still to be offered, was refused, or was started. */
  tour: 'new' | 'skipped' | 'done';
  /** The learner needs no message about the Notes tab: they had a note in view, or said OK. */
  knowsNotes: boolean;
  /**
   * How far the labs with a saved copy are, by their id, the one saved last at the end. The copies
   * are in the browser's database.
   */
  saved: Record<string, Progress | 'unknown'>;
}

export const DEFAULTS: Settings = {
  theme: 'system',
  lessMotion: false,
  atOnce: false,
  iconNames: false,
  tour: 'new',
  knowsNotes: false,
  saved: {},
};

/** Their name in the browser's storage. */
export const KEY = 'mongodb-playground';

/**
 * Puts the settings on <html>, where the styles find them. The page's head runs a copy of this
 * function (`early`), so it can't use anything from outside itself.
 */
export function mark({ theme, lessMotion, iconNames, tour, saved }: Partial<Settings>): void {
  const put = (name: string, value: string | false) => {
    if (value) document.documentElement.dataset[name] = value;
    else delete document.documentElement.dataset[name];
  };
  put('theme', theme === 'light' || theme === 'dark' ? theme : false);
  put('motion', lessMotion ? 'reduce' : false);
  put('icons', iconNames ? 'named' : false);
  put('tour', tour ?? 'new');
  put('saved', Object.keys(saved ?? {}).length ? 'yes' : false);
}

/** A script for the page's head, so that the page is drawn with the settings from the start. */
export const early = () =>
  `{let s;try{s=JSON.parse(localStorage.getItem('${KEY}'))}catch{}(${mark})(s??{})}`;
