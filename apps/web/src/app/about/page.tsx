import type { Metadata } from 'next';
import { ProvIcon } from '../../components/ProvIcon';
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
          <span className="nowrap">{siteConfig.name}</span> is a practice lab for MongoDB Community
          9.0. You work on simulated servers that run Red Hat Enterprise Linux (RHEL) 9.8, in a
          terminal that lives in your browser.
        </p>
        <p>
          Nothing here touches a real machine. You can type a wrong command, see what happens and
          try again.
        </p>
      </section>

      <section>
        <h2>Where the steps come from</h2>
        <p>
          Each step follows a page of the MongoDB documentation. The commands, file contents and
          config values are copied or adapted from those pages. Every step links to its source page,
          and an adapted block says what changed.
        </p>
      </section>

      <section className="wide">
        <h2>The three icons</h2>
        <p>A small icon next to a step tells you where it comes from.</p>
        <ul className="icon-key" role="list">
          <li>
            <ProvIcon kind="official" showLabel />
            <span>The step is in the MongoDB docs. The icon links to the page.</span>
          </li>
          <li>
            <ProvIcon kind="extra" showLabel />
            <span>
              The command comes from another source, such as Red Hat&apos;s documentation or a man
              page. The step names it.
            </span>
          </li>
          <li>
            <ProvIcon kind="lab" showLabel />
            <span>
              The lab does this differently from the docs, on purpose. The step says what the docs
              recommend, so you know what to do on a real server.
            </span>
          </li>
        </ul>
        <p>
          The shape and the border style differ for each icon, so you do not need to tell the
          colours apart.
        </p>
      </section>

      <section>
        <h2>Your progress</h2>
        <p>
          When the playground is ready, your progress will stay in your browser. See the privacy
          page for details.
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
