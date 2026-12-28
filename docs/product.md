# Product

<!-- impeccable:product-schema 1 -->

This file is the product record that impeccable, the design tool in `.impeccable/`, reads before design work. `docs/design.md` holds the visual system.

## Platform

web

## Users

People learning to install and run MongoDB Community on Linux servers. They want to try the steps from the MongoDB 9.0 documentation, and get them wrong, before they do it on a real machine. They work on a laptop or desktop with a keyboard.

## Product Purpose

mongodb-playground is an unofficial practice lab for MongoDB Community 9.0. A learner works through the install and deploy steps from the MongoDB documentation in a simulated terminal on simulated RHEL 9.8 servers. Four labs use one server: they install MongoDB, change its settings, create users and turn on access control, and tune the operating system. The fifth deploys a three-member replica set. The labs belong to modules, whose lessons explain what the steps set up. A lab is done when the servers are in the state the docs describe, checked from the lab's own state.

## Positioning

The steps follow the official 9.0 pages in their order, and every step links to the section it comes from. The terminal answers from the lab's state in the real tools' own formats, so a skipped firewall rule or a wrong `bindIp` gives the error a real server gives. Each command shown to a learner says where it comes from: the MongoDB docs, another named source, or a shortcut the lab takes on purpose.

## Operating Context

The site is a static export on Vercel. Learners use it in a desktop browser. The browser saves a lab after each command, and a reload brings it back. Its servers keep running in between, as real ones would. The Playground page lists the labs with the step each one is at, and the home page leads back to the unfinished one used last. The settings in the Guide, the answer to the offer of the tour, and whether the message about the Notes tab is still needed stay in the browser's storage too. The site has no accounts and sends nothing to a server.

## Capabilities and Constraints

- The terminal is xterm.js with the lab's own line editor, history and Tab completion. Commands run against a simulator, not a real machine.
- Laptops and desktops only. Nothing is designed, tested or reviewed at phone size.
- English only. The lessons and the text of the steps live in content files. Step titles, hints and lab notes are in the code, next to the checks they belong to.
- Commands, file contents and config values a learner types are copied exactly from the MongoDB 9.0 docs. The text around them is our own.
- Content in `content/` is under CC BY-NC-SA 3.0 US, and code under the MIT License.
- Terms: a _lab_ is one guided exercise, and the _playground_ is the part of the site with the labs: the list, and a page for each lab. _Scenario_ is the code's word for a lab and never appears on screen. A _step_ is one section of the docs. A _lesson_ is a page to read, and a _module_ is a lab with its lessons. _Not in docs_ marks a command from another named source; _Lab only_ marks a deliberate shortcut and says what the docs recommend.

## Brand Commitments

- The name is mongodb-playground. The home page's tagline, the About page and the footer of every page say that the project is unofficial, and our name stays larger than any MongoDB mark.
- "MongoDB®" at first mention. Taglines say "an unofficial practice lab for MongoDB Community", never "MongoDB Lab" or "MongoDB Training".
- MongoDB green only as an accent (ADR 0005). The site has no leaf shape, no MongoDB fonts and no LeafyGreen components, and must not look like MongoDB's own docs.
- The footer notice says the project isn't produced, sponsored or endorsed by MongoDB, Inc., and names Red Hat's trademarks.

## Evidence on Hand

- The doc map in `content/docmap/9.0/`: every command a step shows, with its page, anchor and the date it was last checked.
- Recorded output from real MongoDB 9.0.9, mongosh 2.14.3 and RHEL 9.8 tools in `packages/sim-core/fixtures/reference/`, each with its source.
- The scenarios in `packages/scenarios/`, and the lessons in `content/en/modules/`, whose terminal output comes from them.
- The project has no users yet, so it has no testimonials, usage numbers or reviews. Don't invent any.

## Product Principles

1. The docs lead. Steps follow the official pages, and the lab says plainly where it differs.
2. Show the source. Every command carries its provenance icon and a link.
3. The terminal tells the truth. Output follows the real tools; anything without a source is marked illustrative.
4. Unofficial, and every page says so.
5. Nothing leaves the browser.

## Accessibility & Inclusion

WCAG 2.2 AA. Everything works from the keyboard. Each command's output is announced once to screen readers, and a Transcript shows the session as plain text, because xterm.js's own screen reader mode reads output twice. The operating system's reduce-motion setting turns animation off, and so does the Guide's. The tour and the Guide work with the mouse, the keyboard and touch. The icon tips do too, except that a tap on a linked icon opens its page.
