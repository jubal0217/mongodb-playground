# 0012. Lessons are plain Markdown

Status: Accepted

Date: 2026-12-26

## Context

A lesson needs more than Markdown has: quotes from the doc map, terminal output from the simulator, and notes about the docs. The first plan was MDX, which is Markdown with components in it. It needs four more packages, and each lesson file becomes code that runs in the build. The text of the labs is already plain Markdown, read by a small reader of our own that stops on anything it doesn't know.

## Decision

Lessons are Markdown files in `content/en/modules/`, read by the same reader. It also knows links to doc map entries, tables, notes, and three named code blocks: `docs`, `terminal` and `figure`. `docs/content-style.md` describes them.

## Consequences

A lesson can't run code, and someone who knows Markdown can write one. GitHub shows the files in a readable form, with the commands of each terminal block. A mistake, such as an unknown source or a command without a doc map entry, stops the build with the file's name. Each new kind of block, such as a quiz, needs a change to the reader first.
