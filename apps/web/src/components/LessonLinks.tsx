import Link from 'next/link';

export interface LessonLink {
  href: string;
  title: string;
}

/** The lessons that explain a lab. */
export const LessonLinks = ({ lessons }: { lessons: readonly LessonLink[] }) => (
  <ul className="toc" role="list">
    {lessons.map((l) => (
      <li key={l.href}>
        <Link href={l.href}>{l.title}</Link>
      </li>
    ))}
  </ul>
);
