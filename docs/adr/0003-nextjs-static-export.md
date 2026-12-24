# 0003. Next.js with static export

Status: Accepted

Date: 2026-12-06

## Context

The site needs lessons, a playground and shared motion between pages. Two options were compared: Next.js (App Router) exported as static files, and Astro with React islands. Both can do the motion with CSS transitions, a little JavaScript and the browser's View Transitions. They differ in where React runs. Astro keeps lesson pages as plain HTML and loads React only for interactive parts. Next.js loads React on every page.

## Decision

Use Next.js with the App Router, exported as static files and deployed to Vercel. A shared layout keeps the playground alive across pages, and View Transitions handle route changes.

## Consequences

React loads on every page, including plain lessons, which costs some JavaScript. Lesson pages have a budget of 160 kB gzipped and the playground page 480 kB, which the browser tests check. The first budgets, 100 kB and 300 kB, were set before measuring: Next.js alone is about 140 kB. The simulator engine, the scenarios and the doc map do not depend on the framework, so switching early would stay cheap. One known gap: exit animations across routes with Motion's AnimatePresence. View Transitions are the suggested way instead.
