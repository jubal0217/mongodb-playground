'use client';

import type { ReactNode } from 'react';
import { useRef } from 'react';
import type { Settings } from '../settings/settings';
import { change, useSettings } from '../settings/store';
import { CloseIcon } from './Icons';
import { IconKey } from './IconKey';
import { useTour } from './tour';

const THEMES: { id: Settings['theme']; label: string }[] = [
  { id: 'system', label: 'Same as this computer' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
];

/** The button in the header of every page, and the window it opens. */
export function GuideWindow() {
  const dialog = useRef<HTMLDialogElement>(null);
  const { theme, lessMotion, atOnce, iconNames } = useSettings();
  const { start } = useTour();
  const close = () => dialog.current!.close();
  return (
    <>
      <button
        type="button"
        className="btn secondary small-btn"
        aria-haspopup="dialog"
        onClick={() => dialog.current!.showModal()}
      >
        Guide
      </button>
      {/* The keyboard has Esc for a click beside the window. */}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions */}
      <dialog
        ref={dialog}
        className="dialog guide"
        aria-labelledby="h-guide"
        onClick={(e) => e.target === e.currentTarget && close()}
      >
        <div className="guide-in">
          <div className="dialog-head">
            <h2 id="h-guide">Guide</h2>
            <button type="button" className="icon-btn" aria-label="Close the Guide" onClick={close}>
              <CloseIcon />
            </button>
          </div>

          <section aria-labelledby="h-guide-icons">
            <h3 id="h-guide-icons">The icons and boxes</h3>
            <IconKey />
            <p>
              In the replica set lab, most steps have three boxes: 0 for mongodb0, 1 for mongodb1
              and 2 for mongodb2. A box turns into a tick when the step is done on that server.
            </p>
          </section>

          <section aria-labelledby="h-guide-keys">
            <h3 id="h-guide-keys">In the terminal</h3>
            <dl className="guide-keys">
              <Keys name={<kbd>hint</kbd>}>
                Type this word to see the current step&apos;s hint.
              </Keys>
              <Keys name={<kbd>Tab</kbd>}>
                Completes a command or a path at the server&apos;s prompt. Press it twice to see the
                choices.
              </Keys>
              <Keys
                name={
                  <>
                    <kbd>Up</kbd> <kbd>Down</kbd>
                  </>
                }
              >
                Goes through the commands you typed before.
              </Keys>
              <Keys name={<kbd>Ctrl+C</kbd>}>Drops the line you typed, or cancels a question.</Keys>
              <Keys name={<kbd>Ctrl+L</kbd>}>Clears the screen.</Keys>
              <Keys name={<kbd>Space</kbd>}>Shows the rest of a slow command&apos;s output.</Keys>
              <Keys
                name={
                  <>
                    <kbd>Esc</kbd> <kbd>Tab</kbd>
                  </>
                }
              >
                Leaves the terminal. Press one after the other.
              </Keys>
            </dl>
          </section>

          <section aria-labelledby="h-guide-settings">
            <h3 id="h-guide-settings">Settings</h3>
            <fieldset>
              <legend>Colours</legend>
              {THEMES.map((t) => (
                <label key={t.id}>
                  <input
                    type="radio"
                    name="theme"
                    checked={theme === t.id}
                    onChange={() => change({ theme: t.id })}
                  />
                  {t.label}
                </label>
              ))}
            </fieldset>
            <Switch on={lessMotion} set={(lessMotion) => change({ lessMotion })}>
              Reduce motion <span className="muted">(output then shows at once too)</span>
              <span className="os-still">This computer already asks for it.</span>
            </Switch>
            <Switch on={atOnce} set={(atOnce) => change({ atOnce })}>
              Show terminal output at once
            </Switch>
            <Switch on={iconNames} set={(iconNames) => change({ iconNames })}>
              Show the names beside the icons
            </Switch>
            <p className="muted small">Your settings stay in this browser.</p>
          </section>

          <button
            type="button"
            className="btn secondary small-btn"
            onClick={() => {
              close();
              start();
            }}
          >
            Take the tour
          </button>
        </div>
      </dialog>
    </>
  );
}

const Keys = ({ name, children }: { name: ReactNode; children: ReactNode }) => (
  <div>
    <dt>{name}</dt>
    <dd>{children}</dd>
  </div>
);

const Switch = ({
  on,
  set,
  children,
}: {
  on: boolean;
  set: (on: boolean) => void;
  children: ReactNode;
}) => (
  <label>
    <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
    <span>{children}</span>
  </label>
);
