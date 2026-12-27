import type { ReactNode } from 'react';

/** Small line icons in the style of the provenance icons. They repeat words that are next to them. */
const Icon = ({ children }: { children: ReactNode }) => (
  <svg
    viewBox="0 0 16 16"
    width="16"
    height="16"
    aria-hidden="true"
    focusable="false"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    {children}
  </svg>
);

export const CheckIcon = () => (
  <Icon>
    <path d="M3 8.6l3.2 3.2L13 5" strokeWidth="2" />
  </Icon>
);
export const CloseIcon = () => (
  <Icon>
    <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
  </Icon>
);
export const CopyIcon = () => (
  <Icon>
    <path d="M5.5 5.5h8v8h-8zM10.5 5.5v-3h-8v8h3" />
  </Icon>
);
export const ReadIcon = () => (
  <Icon>
    <path d="M8 4.2C6.6 3.1 4.6 2.7 2 2.8v9.6c2.6-.1 4.6.3 6 1.4 1.4-1.1 3.4-1.5 6-1.4V2.8c-2.6-.1-4.6.3-6 1.4zM8 4.2v9.6" />
  </Icon>
);
export const CapIcon = () => (
  <Icon>
    <path d="M1.5 6.2L8 3.2l6.5 3L8 9.2zM4.2 7.6v3.3c1 .9 2.3 1.4 3.8 1.4s2.8-.5 3.8-1.4V7.6M14.5 6.2v3.6" />
  </Icon>
);
