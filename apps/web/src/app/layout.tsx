import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import Link from 'next/link';
import '@fontsource/atkinson-hyperlegible-next/400.css';
import '@fontsource/atkinson-hyperlegible-next/600.css';
import '@fontsource/atkinson-hyperlegible-next/700.css';
import '@fontsource/atkinson-hyperlegible-mono/400.css';
import '@fontsource/barlow-semi-condensed/600.css';
import '@fontsource/barlow-semi-condensed/700.css';
import '../styles/globals.css';
import { Footer } from '../components/Footer';
import { Nav } from '../components/Nav';
import { siteConfig } from '../site.config';

export const metadata: Metadata = {
  title: { template: '%s · mongodb-playground', default: 'mongodb-playground' },
  description: siteConfig.tagline,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a className="skip" href="#main">
          Skip to main content
        </a>
        <header className="rail">
          <div className="wrap rail-in">
            <Link className="brand" href="/">
              <b>{siteConfig.name}</b>
              <span className="chip brand-tag">Unofficial</span>
            </Link>
            <Nav />
          </div>
        </header>
        <main className="wrap" id="main">
          {children}
        </main>
        <Footer />
      </body>
    </html>
  );
}
