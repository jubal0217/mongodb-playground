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
          Your labs run in the page you have open. Nothing you type is sent to a server. The browser
          saves a lab after each command, with what you typed and what the terminal showed, so you
          can go on another day. Reset in the lab deletes its saved copy.
        </p>
        <p>
          The browser keeps your settings from the Guide. It also remembers your answer to the offer
          of the tour, and that you no longer need the message about the Notes tab. Clearing this
          site&apos;s data in the browser deletes all of this. Safari does that by itself when you
          haven&apos;t used the site for seven days.
        </p>
      </section>
    </article>
  );
}
