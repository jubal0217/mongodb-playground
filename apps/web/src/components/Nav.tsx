'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const links = [
  { href: '/', label: 'Home' },
  { href: '/play/install', label: 'Playground' },
  { href: '/about/', label: 'About' },
  { href: '/licensing/', label: 'Licensing' },
  { href: '/privacy/', label: 'Privacy' },
];

export function Nav() {
  const path = usePathname() ?? '/';
  const norm = (p: string) => (p.length > 1 ? p.replace(/\/$/, '') : p);
  // The playground is one place, whichever lab is open in it.
  const here = (href: string) =>
    href.startsWith('/play/') ? path.startsWith('/play/') : norm(path) === norm(href);
  return (
    <nav aria-label="Main">
      <ul className="nav">
        {links.map((l) => (
          <li key={l.href}>
            <Link href={l.href} aria-current={here(l.href) ? 'page' : undefined}>
              {l.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
