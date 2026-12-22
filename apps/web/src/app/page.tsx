import { ProvIcon } from '../components/ProvIcon';
import { siteConfig } from '../site.config';

export default function HomePage() {
  return (
    <div className="stack">
      <section className="intro-text" aria-labelledby="h-home">
        <h1 id="h-home">{siteConfig.name}</h1>
        <p className="tagline">{siteConfig.tagline}</p>
        <p className="lede">
          Practice installing MongoDB 9.0 and deploying a replica set. You follow the official docs
          step by step in a simulated terminal.
        </p>
        <p className="note">
          The playground is being built. You can follow the work on{' '}
          <a href={siteConfig.repository}>GitHub</a>.
        </p>
      </section>

      <section aria-labelledby="h-how">
        <div className="section-head">
          <h2 id="h-how">How it works</h2>
        </div>
        <ol className="how">
          <li>
            <h3>SSH into a server</h3>
            <p className="muted">Its card lights up, so you know where you are.</p>
          </li>
          <li>
            <h3>Follow one step at a time</h3>
            <p className="muted">In the docs&apos; order, with a hint inside each step.</p>
          </li>
          <li>
            <h3>Check where a command comes from</h3>
            <ul className="keys" role="list">
              <li>
                <ProvIcon kind="official" showLabel />
              </li>
              <li>
                <ProvIcon kind="extra" showLabel />
              </li>
              <li>
                <ProvIcon kind="lab" showLabel />
              </li>
            </ul>
          </li>
        </ol>
      </section>
    </div>
  );
}
