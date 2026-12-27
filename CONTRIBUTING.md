# Contributing

Thanks for helping. This project is an unofficial practice lab for MongoDB Community 9.0 on simulated RHEL 9.8 servers. Please read this guide before you open an issue or a pull request, and follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## What never goes in the repository

The repository is public. Keep these out of every commit, issue and pull request:

- Planning notes, chat logs and session notes.
- Personal details, including names, email addresses and voice samples.
- Real infrastructure details: hostnames, IP addresses, usernames, internal URLs, and anything from a workplace.
- Secrets: `.env*` files, keys, tokens, `*.pem`, `gen.key`, `*.keytab`. gitleaks runs before each commit and in CI.
- MongoDB Enterprise or Ops Manager binaries, MongoDB logos, and screenshots of MongoDB products.

## Branches

`main` is protected and always deployable. Every change goes through a branch and a pull request. One branch holds one focused change and lives a short time.

Name branches `<type>/<issue-or-milestone>-<short-description>`.

| Type          | Use for                              | Example                           |
| ------------- | ------------------------------------ | --------------------------------- |
| `feat`        | A new feature or command             | `feat/m1-firewalld-internal-zone` |
| `fix`         | A bug fix                            | `fix/42-ssh-known-hosts`          |
| `content`     | Lessons, quizzes, doc map entries    | `content/m4-replica-set-lessons`  |
| `docs`        | Repository docs and decision records | `docs/adr-0008-doc-map`           |
| `test`        | Tests only                           | `test/m1-election-cases`          |
| `refactor`    | No change in behavior                | `refactor/sim-core-parser`        |
| `chore`, `ci` | Tooling, dependencies, workflows     | `ci/docs-drift-check`             |

Branch names never include the name of an AI or a tool. Merge `main` into your branch to stay current. Never force-push a shared branch. GitHub deletes merged branches.

## Issues first

Anything bigger than a small fix starts as an issue. Pick a template:

- Bug
- Sim fidelity: the real command prints X, the sim prints Y, with proof
- Docs change: the docs page changed, here is the new text
- Lesson or content
- Feature

Labels in use: `good first issue`, `help wanted`, `sim-core`, `scenario`, `content`, `docmap`, `fidelity`, `design`, `a11y`, `i18n`.

## Pull requests

- The title uses the Conventional Commits form, because it becomes the squash commit. Examples: `feat(sim-core): add firewall-cmd --add-source` and `content(docmap): add 9.0 THP unit file`.
- The description says `Closes #N`.
- We squash merge only.
- CI is green, the Vercel preview builds, and the owner approves (see CODEOWNERS).
- One feature or fix per pull request.
- No AI attribution in commit messages, PR titles or PR descriptions: no Co-Authored-By line for an AI, no "Generated with" footer, no session links. CI checks this with `pnpm check-attribution`. If an AI tool helped you, say so in the PR text in your own words. You answer for every line you submit.

## Definition of done

Copy this list into your pull request and tick each item.

- [ ] Tests are added or updated. A change to sim behavior needs a transcript test.
- [ ] Every command shown to learners has a doc map entry with a kind. Official entries have `url`, `anchor`, `exact` and `last_verified`.
- [ ] Copied doc text matches the page exactly. Our explanations are in our own words.
- [ ] Anything that is not from the docs has the "Not in docs" icon and a named source. Deliberate deviations have the "Lab only" icon, which says what the docs recommend.
- [ ] Conflicting doc pages are shown in a Docs note that quotes both.
- [ ] New terminal output has proof (a doc quote, the tool's own source or documentation, or Red Hat's published image data), or is marked illustrative.
- [ ] Prose files are read through for AI-sounding wording, and Vale passes.
- [ ] UI changes are checked on the preview URL: laptop size, keyboard only, light and dark.
- [ ] Nothing from the "What never goes in the repository" list is in the diff.
- [ ] If AI helped, the PR says so.

## Code and content rules

- TypeScript is strict. Any `any` needs a comment explaining why. `sim-core` uses no DOM APIs.
- ESLint and Prettier settle style.
- Commands, file contents and config values that a learner types are copied exactly from the MongoDB 9.0 docs, character for character. The text around them is written in our own words.
- Provenance icons say where something comes from. The "MongoDB docs" icon links to the exact page and section. The "Not in docs" icon names the real source (Red Hat docs, systemd, firewalld, a man page, or lab-authored). The "Lab only" icon marks a deliberate shortcut and says what the docs recommend.
- The doc map under `content/docmap/` is the single source for official commands, values and anchors. Lessons refer to it and do not repeat the text by hand.
- When the docs conflict, show both pages in a Docs note and say which one the lab follows.
- The text of a lab is in `content/en/labs/<lab>.md`: an instruction of one paragraph and a Why for each step, under the step's id. These files use only headings, paragraphs, lists and `code`, and the build stops when a step has no text.
- Lessons are in `content/en/modules/<module>/`. `docs/content-style.md` says how to write one and what its file can have.
- Learners' browsers hold saved labs. Every version of the site has to go on with the ones in `apps/web/src/terminal/fixtures/`, and the tests check that. When a change makes it impossible, raise `SCHEMA_VERSION` (the servers) or `FORMAT` (the rest of a lab), and learners read that the lab starts from the beginning. The old files can go then, and the next test run writes new ones to commit.

## Comments

The next person to edit the code will trust its comments, so a comment has to be true about the lines it sits on.

Write a comment when it says something the code can't:

- Why the code does something that looks wrong or redundant.
- Where a value, an output line or a behavior comes from: the package and version, the upstream file, the man page or the recording.
- That output is made up or illustrative.
- A real-world quirk the simulator copies on purpose.
- A license.

Leave a comment out, or remove it when you find one, if:

- It repeats what the name or the type already says.
- It narrates code that reads plainly.
- It describes code in another file. It goes stale when that file changes, so name the file instead.
- It tells the history of the code ("used to", "was added to replace"). That goes in the commit message.
- It points at something a reader can't open, such as a private note.
- It's a section divider.

When you change code, read the comments around it and fix the ones that no longer hold. Words like "every", "always" and "only" are claims: check them like code.

## Licensing of contributions

We have no CLA. Contributions come in under the license they go out under: code under the MIT License, and content in `content/docmap/` and `content/en/` under CC BY-NC-SA 3.0 US. See `LICENSE` and `LICENSE-content`. Signing off commits with `git commit -s` is welcome but not required.

## Local setup

You need Node 24 (see `.nvmrc`) and pnpm 10.28.0.

```sh
pnpm install
pnpm dev
```

Run these from the repository root before you push:

| Script                   | What it does                                                       |
| ------------------------ | ------------------------------------------------------------------ |
| `pnpm lint`              | ESLint                                                             |
| `pnpm format`            | Prettier check                                                     |
| `pnpm typecheck`         | TypeScript                                                         |
| `pnpm test`              | Unit tests                                                         |
| `pnpm test:coverage`     | Unit tests, failing under 90% of sim-core's lines, as CI runs them |
| `pnpm build`             | Static export                                                      |
| `pnpm docs-check`        | Doc map links and anchors, checked in a browser                    |
| `pnpm check-attribution` | Commit messages and PR text for AI attribution                     |

The playground has browser tests, which run on the built site: `pnpm build`, then `pnpm --filter @playground/web e2e`. They also fail when a page loads more JavaScript than its budget: 480 kB gzipped for the playground, 160 kB for every other page. A link in a lesson that leads nowhere fails them too.

`pnpm docs-check` and the browser tests need Chromium. Install it once with `pnpm --filter @playground/docs-check exec playwright install --with-deps chromium`.

## Prose checker

We use [Vale](https://vale.sh) on every Markdown and MDX file. The rules are in `.vale.ini` and `.vale/styles/`. They flag em dashes, "not just X, but Y" patterns, stock phrases and other habits that make text sound machine-written. Vale marks the problem and you fix it.

```sh
vale sync
vale README.md CONTRIBUTING.md docs
```

Install Vale from [vale.sh](https://vale.sh/docs/install). If a project word is flagged as a spelling problem, add it to `.vale/styles/config/vocabularies/Playground/accept.txt`.

## Design checks

UI changes get a pass with [Impeccable](https://github.com/pbakaus/impeccable), a design checker with a command line tool. Run it on the site source:

```sh
DO_NOT_TRACK=1 npx impeccable@4.13.16 detect apps/web/src
```

CI runs the same command, and any finding fails the check. The scan compares colours, fonts, font sizes and corner radii with `docs/design.md`, the design system. A new value goes into `docs/design.md` and `apps/web/src/styles/tokens.css` first, in the same pull request. If a finding does not apply, waive that rule for the one file with the comment syntax in Impeccable's documentation, and say why in the comment.
