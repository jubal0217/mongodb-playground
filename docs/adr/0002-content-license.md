# 0002. Content license

Status: Accepted

Date: 2026-12-06

## Context

Lessons copy commands, file contents and config values from the MongoDB documentation, so they stay exact. The MongoDB docs are licensed CC BY-NC-SA 3.0 US, (c) MongoDB, Inc. Lessons mix our explanations with copied blocks on every page, so splitting them into two licenses would give little freedom and add risk.

## Decision

The content in `content/docmap/` and `content/en/` is licensed CC BY-NC-SA 3.0 US, with attribution on every lesson and in `LICENSE-content`. Code stays under the MIT License, except `content/`. The site states that the project is unofficial and that its content references the MongoDB docs.

## Consequences

Charging for the content would need permission from MongoDB, or the copied material taken out. The license fits Vercel's free Hobby plan, which is for non-commercial use. Short shell commands may not be copyrightable at all, but that is a legal question to settle with someone who knows licensing before launch. A weekly job re-checks the copyright years on the docs.
