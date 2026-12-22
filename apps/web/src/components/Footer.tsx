import { Fragment } from 'react';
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
          <p>
            <a href={siteConfig.repository}>Source code on GitHub</a>
          </p>
        </div>
      </div>
    </footer>
  );
}
