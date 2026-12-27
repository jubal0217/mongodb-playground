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
import { GuideWindow } from '../components/GuideWindow';
import { Nav } from '../components/Nav';
import { Preload } from '../components/Preload';
import { Tip } from '../components/Tip';
import { TourProvider, Welcome } from '../components/tour';
import { early } from '../settings/settings';
import { siteConfig } from '../site.config';

export const metadata: Metadata = {
  title: { template: '%s · mongodb-playground', default: 'mongodb-playground' },
  description: siteConfig.tagline,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // The script in the head adds the learner's settings to this element before React sees it.
    <html lang="en" suppressHydrationWarning>
      <head>
        <Preload fonts={['body', 'display600', 'display700']} />
        <script dangerouslySetInnerHTML={{ __html: early() }} />
      </head>
      <body>
        <a className="skip" href="#main">
          Skip to main content
        </a>
        <TourProvider>
          <header className="rail">
            <div className="wrap rail-in">
              <Link className="brand" href="/">
                {siteConfig.name}
              </Link>
              <Nav />
              <GuideWindow />
            </div>
          </header>
          <Welcome />
          <main className="wrap" id="main" tabIndex={-1}>
            {children}
          </main>
        </TourProvider>
        <Footer />
        <Tip />
      </body>
    </html>
  );
}
