import Link from 'next/link';

/** Where a page is: the pages above it, then its own name. */
export const Crumbs = ({
  above,
  here,
}: {
  above: { href: string; title: string }[];
  here: string;
}) => (
  <nav aria-label="Breadcrumb">
    <ol className="crumbs">
      {above.map((p) => (
        <li key={p.href}>
          <Link href={p.href}>{p.title}</Link>
        </li>
      ))}
      <li aria-current="page">{here}</li>
    </ol>
  </nav>
);
