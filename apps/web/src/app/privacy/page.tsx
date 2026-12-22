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
          Your progress and your labs are stored in your browser only. They are never sent to a
          server. If you clear the site data for this page, they are deleted.
        </p>
        <p>Export and import will come later, so you can move your progress to another browser.</p>
      </section>
    </article>
  );
}
