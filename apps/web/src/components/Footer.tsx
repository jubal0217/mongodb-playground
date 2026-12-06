import { footerNotice, footerRedHat, siteConfig } from '../site.config';

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="wrap">
        <p>
          {footerNotice[0]}
          <a href={siteConfig.licenseUrl} target="_blank" rel="noopener">
            {footerNotice[1]}
          </a>
          {footerNotice[2]}
        </p>
        <p>{footerRedHat}</p>
        <p>
          <a href={siteConfig.repository} target="_blank" rel="noopener">
            Source code on GitHub
          </a>
        </p>
      </div>
    </footer>
  );
}
