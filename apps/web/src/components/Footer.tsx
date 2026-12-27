import { Fragment } from 'react';
import Link from 'next/link';
import { footerNotice, footerRedHat, siteConfig } from '../site.config';

// The name has a hyphen, and a line break after it reads as two words.
function keepName(text: string) {
  return text.split(siteConfig.name).map((part, i) => (
    <Fragment key={i}>
      {i > 0 && <span className="nowrap">{siteConfig.name}</span>}
      {part}
    </Fragment>
  ));
}

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="wrap">
        <p>
          {keepName(footerNotice[0])}
          <a className="nowrap" href={siteConfig.licenseUrl}>
            {footerNotice[1]}
          </a>
          {footerNotice[2]}
        </p>
        <div>
          <p>{keepName(footerRedHat)}</p>
          <ul className="footer-links" role="list">
            <li>
              <a href={siteConfig.repository}>Source code on GitHub</a>
            </li>
            <li>
              <Link href="/licensing">Licensing</Link>
            </li>
            <li>
              <Link href="/privacy">Privacy</Link>
            </li>
          </ul>
        </div>
      </div>
    </footer>
  );
}
