# mongodb-playground

An unofficial practice lab for MongoDB Community 9.0. You work through the install and deploy steps from the MongoDB documentation in a simulated terminal on simulated RHEL 9.8 servers, so you can make mistakes without a real machine. Every step links to the documentation page it comes from.

<!-- vale off -->

> mongodb-playground is an independent, unofficial community project. It is not produced, sponsored or endorsed by MongoDB, Inc., and is not affiliated with it. MongoDB, Mongo, and the leaf logo are registered trademarks of MongoDB, Inc. Commands, file contents and config values are copied or adapted from the MongoDB documentation, (c) 2026 MongoDB, Inc., used under CC BY-NC-SA 3.0 US. Adapted blocks say what changed. Each step links to its source page.
>
> Red Hat and Red Hat Enterprise Linux are trademarks of Red Hat, LLC in the United States and other countries. mongodb-playground has no affiliation with Red Hat; the names are used only to say which operating system the lab simulates.

<!-- vale on -->

## Status

Early. The playground has five labs: installing MongoDB, changing its settings, creating users and turning on access control, tuning RHEL 9, and deploying a three-member replica set. Eight lessons in three modules explain what the labs set up.

## Run it

You need Node 24 (the version is in `.nvmrc`) and pnpm 10.28.0.

```sh
pnpm install
pnpm dev
```

Other scripts, all run from the repository root:

| Script                   | What it does                                                    |
| ------------------------ | --------------------------------------------------------------- |
| `pnpm dev`               | Starts the development server                                   |
| `pnpm build`             | Builds the static site                                          |
| `pnpm lint`              | Runs ESLint                                                     |
| `pnpm format`            | Checks formatting with Prettier                                 |
| `pnpm typecheck`         | Runs the TypeScript compiler without emitting files             |
| `pnpm test`              | Runs the unit tests                                             |
| `pnpm test:coverage`     | Runs them and fails if sim-core's line coverage drops below 90% |
| `pnpm docs-check`        | Checks that every doc map link and anchor still exists          |
| `pnpm check-attribution` | Checks commit messages and PR text for AI attribution           |

## Repository layout

| Path        | Contents                                          |
| ----------- | ------------------------------------------------- |
| `apps/web/` | The Next.js site, exported as static files        |
| `packages/` | The simulator engine and the lab scenarios        |
| `content/`  | The doc map, the lessons and the text of the labs |
| `tools/`    | The docs check and the attribution check          |
| `docs/`     | Decision records and project documents            |
| `.github/`  | CI workflows, issue and PR templates, CODEOWNERS  |

## How labs are saved

A lab runs in the page you have open, and the browser saves it after each command. You can close the page and continue another day. There are no accounts and nothing is sent to a server. Safari deletes what a site saved when you haven't used the site for seven days. The Playground page lists the labs and the step you are at in each.

## Licenses

Code is under the MIT License (see `LICENSE`). The files in `content/docmap/` and `content/en/` are under CC BY-NC-SA 3.0 US (see `LICENSE-content`).

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) first. Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md). Report security problems as described in [SECURITY.md](SECURITY.md).
