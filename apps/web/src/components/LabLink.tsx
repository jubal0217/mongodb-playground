'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ComponentProps } from 'react';

/**
 * A link to a lab. The lab's own code loads once the learner points at the link or reaches it with
 * the keyboard, and not for every lab a page lists.
 */
export function LabLink({
  lab,
  ...rest
}: Omit<ComponentProps<typeof Link>, 'href'> & { lab: string }) {
  const router = useRouter();
  const href = `/play/${lab}`;
  const load = () => router.prefetch(href);
  return <Link {...rest} href={href} prefetch={false} onPointerEnter={load} onFocus={load} />;
}
