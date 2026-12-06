import type { Metadata } from 'next';
import { siteConfig } from '../../site.config';

export const metadata: Metadata = { title: 'Licensing' };

export default function LicensingPage() {
  return (
    <article className="prose">
      <h1>Licensing</h1>
      <p className="lede">The code and the content have different licences.</p>

      <h2>Code</h2>
      <p>
        The source code is released under the MIT licence. You can read the full text in the{' '}
        <a href={`${siteConfig.repository}/blob/main/LICENSE`} target="_blank" rel="noopener">
          LICENSE file
        </a>
        .
      </p>

      <h2>Content</h2>
      <p>
        The documentation map (<code>content/docmap</code>) and the lesson text (
        <code>content/en</code>) are released under{' '}
        <a href={siteConfig.licenseUrl} target="_blank" rel="noopener">
          CC BY-NC-SA 3.0 US
        </a>
        . This is the same licence as the MongoDB documentation they are based on.
      </p>

      <h2>Attribution</h2>
      <p>
        Commands, file contents and config values are copied or adapted from the MongoDB
        documentation, © MongoDB, Inc. 2008-2025. Adapted blocks say what changed, and each step
        links to its source page.
      </p>
      <p>
        MongoDB, Mongo, and the leaf logo are registered trademarks of MongoDB, Inc. This project is
        independent and unofficial.
      </p>
    </article>
  );
}
