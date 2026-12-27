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
          saves a lab after each command, and you can continue it another day. The saved copy has
          the lab&apos;s servers, your steps and notes, what you typed and what the terminal showed.
          An answer to a password question isn&apos;t in it, but a password inside a command is.
          Reset, in the lab or under Playground, deletes the copy.
        </p>
        <p>
          The browser also keeps the step you are at in each lab, your settings from the Guide, your
          answer to the offer of the tour, and that you no longer need the message about the Notes
          tab. For each lab you opened it keeps a random code for the tab that opened or reset it
          last.
        </p>
        <p>
          Clearing this site&apos;s data in the browser deletes all of this. Safari does that by
          itself when you haven&apos;t used the site for seven days. A private window loses its labs
          when you close it.
        </p>
      </section>
    </article>
  );
}
