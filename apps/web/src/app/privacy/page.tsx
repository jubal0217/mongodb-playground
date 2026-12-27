import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Privacy' };

export default function PrivacyPage() {
  return (
    <article className="page page-2">
      <header className="page-head wide">
        <h1>Privacy</h1>
      </header>

      <section>
        <p className="lede">This site collects nothing about you.</p>
        <ul>
          <li>There are no accounts.</li>
          <li>The site holds no personal data.</li>
          <li>It sets no cookies.</li>
          <li>It has no tracking.</li>
        </ul>
      </section>

      <section>
        <h2>What stays in your browser</h2>
        <p>
          Your labs run in the page you have open. Nothing you type is sent to a server. The site
          doesn&apos;t save your labs yet, so reloading or closing the page deletes them.
        </p>
        <p>
          The browser keeps your settings from the Guide, and remembers whether you have seen the
          offer of the tour and the tip about notes. Clearing this site&apos;s data in the browser
          deletes them.
        </p>
      </section>
    </article>
  );
}
