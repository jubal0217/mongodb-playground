'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const links = [
  { href: '/', label: 'Home' },
  { href: '/modules', label: 'Modules' },
  { href: '/play/install', label: 'Playground' },
  { href: '/about/', label: 'About' },
  { href: '/licensing/', label: 'Licensing' },
  { href: '/privacy/', label: 'Privacy' },
];

export function Nav() {
  const path = usePathname() ?? '/';
  const norm = (p: string) => (p.length > 1 ? p.replace(/\/$/, '') : p);
  // The modules and the playground are one place each, whichever lesson or lab is open.
  const here = (href: string) =>
    /^\/(play|modules)\b/.test(href)
      ? path.split('/')[1] === href.split('/')[1]
      : norm(path) === norm(href);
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
