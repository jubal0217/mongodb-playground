import type { Metadata } from 'next';
import { IconKey } from '../../components/IconKey';
import { siteConfig } from '../../site.config';

export const metadata: Metadata = { title: 'About' };

export default function AboutPage() {
  return (
    <article className="page page-2">
      <header className="page-head wide">
        <h1>About</h1>
      </header>

      <section>
        <p className="lede">
          <span className="nowrap">{siteConfig.name}</span> is an unofficial practice lab for
          MongoDB Community 9.0. You work on simulated servers that run Red Hat Enterprise Linux
          (RHEL) 9.8, in a terminal in your browser.
        </p>
        <p>
          Nothing here touches a real machine. You can type a wrong command, see what happens and
          try again.
        </p>
      </section>

      <section>
        <h2>Where the steps come from</h2>
        <p>
          Most steps follow a page of the MongoDB documentation, and their commands, file contents
          and config values are copied or adapted from it. Where the docs give no command, the lab
          uses another source or its own. Every step links to its source and says what was changed.
        </p>
      </section>

      <section className="wide">
        <h2>The three icons</h2>
        <p>A small icon next to each step and command tells you where it comes from.</p>
        <IconKey />
        <p>
          Each icon has a different shape, so you do not need to tell the colours apart. Point at an
          icon in a lab, or reach it with the keyboard, to see its name and source. The Guide at the
          top of every page has this list too.
        </p>
      </section>

      <section>
        <h2>Your labs</h2>
        <p>
          Your browser saves a lab after each command, and nothing is sent to a server. You can
          close the page and continue another day. The lab&apos;s servers keep running while you are
          away, as real ones would.
        </p>
      </section>

      <section>
        <h2>Source code</h2>
        <p>
          The project is open source. The code is on <a href={siteConfig.repository}>GitHub</a>.
        </p>
      </section>
    </article>
  );
}
