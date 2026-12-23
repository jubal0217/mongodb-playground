import type { Metadata } from 'next';
import { siteConfig } from '../../site.config';

export const metadata: Metadata = { title: 'Licensing' };

export default function LicensingPage() {
  return (
    <article className="page page-3">
      <header className="page-head wide">
        <h1>Licensing</h1>
        <p className="lede">The code and the content have different licences.</p>
      </header>

      <section>
        <h2>Code</h2>
        <p>
          The source code is released under the MIT licence. You can read the full text in the{' '}
          <a href={`${siteConfig.repository}/blob/main/LICENSE`}>LICENSE file</a>.
        </p>
        <p>
          The terminal is drawn by xterm.js, and the site runs on Next.js and React. All three are
          under the MIT licence. Their notices, and the fonts&apos; licences, are in{' '}
          <a href="/licenses.txt">licenses.txt</a>.
        </p>
      </section>

      <section>
        <h2>Content</h2>
        <p>
          The documentation map (<code>content/docmap</code>) and the lesson text (
          <code>content/en</code>) are released under{' '}
          <a className="nowrap" href={siteConfig.licenseUrl}>
            CC BY-NC-SA 3.0 US
          </a>
          . This is the same licence as the MongoDB documentation they are based on.
        </p>
      </section>

      <section>
        <h2>Attribution</h2>
        <p>
          Commands, file contents and config values are copied or adapted from the MongoDB
          documentation, © 2026 MongoDB, Inc. Adapted blocks say what changed, and each step links
          to its source page.
        </p>
        <p>
          MongoDB, Mongo, and the leaf logo are registered trademarks of MongoDB, Inc. This project
          is independent and unofficial.
        </p>
      </section>
    </article>
  );
}
