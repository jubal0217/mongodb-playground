# 0001. Project name

Status: Accepted

Date: 2026-12-06

## Context

The project is a practice lab for MongoDB. MongoDB's Trademark Standards say its marks may not be part of a product, website, domain or handle name, and may not be combined with other words or hyphenated. Our reading, which is not legal advice, is that the name mongodb-playground could conflict with those items.

## Decision

Keep the name mongodb-playground. The site and the README say plainly that the project is unofficial and that its steps reference the MongoDB documentation. The notice appears in the home tagline, the footer and the About page. Our own name and logo stay more prominent than MongoDB's, and the project uses no leaf shape. The name lives in one file, `apps/web/src/site.config.ts`.

## Consequences

A rename is cheap if MongoDB asks for one, and GitHub keeps redirects after a repository rename. Until then the project accepts some trademark risk. The code uses the package scope `@playground/*`.
