import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <article className="prose">
      <h1>Page not found</h1>
      <p>There is no page at this address.</p>
      <p>
        <Link className="btn" href="/">
          Back to the home page
        </Link>
      </p>
    </article>
  );
}
