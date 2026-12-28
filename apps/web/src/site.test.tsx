import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import HomePage from './app/page';
import { Footer } from './components/Footer';
import { footerRedHat, siteConfig } from './site.config';

// The links to the labs ask for the router, which only a running app has.
vi.mock('next/navigation', () => ({ useRouter: () => ({}) }));

describe('site config', () => {
  it('has the expected values', () => {
    expect(siteConfig.name).toBe('mongodb-playground');
    expect(siteConfig.tagline).toBe('An unofficial practice lab for MongoDB® Community 9.0');
    expect(siteConfig.repository).toBe('https://github.com/jubal0217/mongodb-playground');
  });

  it('feeds the home page', () => {
    const html = renderToStaticMarkup(<HomePage />);
    expect(html).toContain(`<h1 id="h-home">${siteConfig.name}</h1>`);
    expect(html).toContain(siteConfig.tagline);
    expect(html).toContain('href="/play/replica-set"');
  });

  it('feeds the footer', () => {
    const html = renderToStaticMarkup(<Footer />);
    const text = html.replace(/<[^>]+>/g, '');
    expect(text).toContain('mongodb-playground is an independent, unofficial community project.');
    expect(html).toContain(`href="${siteConfig.licenseUrl}"`);
    expect(text).toContain(footerRedHat);
    expect(html).toContain(siteConfig.repository);
  });
});
