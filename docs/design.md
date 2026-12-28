---
name: mongodb-playground
description: An unofficial practice lab for MongoDB® Community 9.0
colors:
  bg: '#f1f0eb'
  surface: '#faf9f7'
  panel: '#e6e4dd'
  fg: '#211c12'
  muted: '#5d584b'
  line: '#d0ccc3'
  line-strong: '#8a8475'
  accent: '#2f5f8f'
  accent-ink: '#24527f'
  accent-soft: '#dce7f2'
  official: '#00684a'
  official-soft: '#d9f0e7'
  ok: '#498613'
  ok-ink: '#35650b'
  ok-soft: '#e5f1da'
  err: '#b2362c'
  err-soft: '#f4d8d4'
  warn-line: '#b17f23'
  warn-soft: '#faeed4'
  warn-ink: '#7a4c00'
  session: '#ad7711'
  led-off: '#a8b4af'
  next-bg: '#00684a'
  next-bg-hover: '#00593f'
  next-fg: '#ffffff'
  next-ring: '#009150'
  term-bg: '#15130f'
  term-fg: '#dedbd3'
  term-dim: '#928b7c'
  term-cmd: '#ffffff'
  term-ok: '#5fdc98'
  term-err: '#f28d83'
  term-warn: '#eab75e'
  term-focus: '#8fb3e0'
  term-line: '#2f2b23'
  term-selection: '#43505e'
  term-black: '#2c2821'
  term-blue: '#8fb3e0'
  term-magenta: '#e8a6c5'
  term-cyan: '#7fd3d0'
  term-bright-blue: '#a9c6ec'
  term-bright-magenta: '#f0bdd5'
  term-bright-cyan: '#9fe3e0'
  term-bright-white: '#ffffff'
  bg-dark: '#13110c'
  surface-dark: '#1b1912'
  panel-dark: '#27241b'
  fg-dark: '#e5e2db'
  muted-dark: '#a7a39a'
  line-dark: '#3b362b'
  line-strong-dark: '#716b5e'
  accent-dark: '#8fb3e0'
  accent-ink-dark: '#9ec0ea'
  accent-soft-dark: '#16263a'
  official-dark: '#00ed64'
  official-soft-dark: '#0e3121'
  ok-dark: '#9bcf6e'
  ok-ink-dark: '#b5df90'
  ok-soft-dark: '#233215'
  err-dark: '#f27e72'
  err-soft-dark: '#3a1d1a'
  warn-line-dark: '#a87a26'
  warn-soft-dark: '#2e2412'
  warn-ink-dark: '#f1b95c'
  session-dark: '#e4a23d'
  led-off-dark: '#3b4943'
  next-ring-dark: '#00ed64'
  term-bg-dark: '#0b0a07'
  term-line-dark: '#37332a'
  term-selection-dark: '#3d4a59'
typography:
  display:
    fontFamily: "'Barlow Semi Condensed', 'Arial Narrow', system-ui, sans-serif"
    fontSize: 'clamp(2rem, 4.2vw, 2.8rem)'
    fontWeight: 700
    lineHeight: 1.15
  headline:
    fontFamily: "'Barlow Semi Condensed', 'Arial Narrow', system-ui, sans-serif"
    fontSize: '1.5rem'
    fontWeight: 700
    lineHeight: 1.15
  subtitle:
    fontFamily: "'Barlow Semi Condensed', 'Arial Narrow', system-ui, sans-serif"
    fontSize: '1.25rem'
    fontWeight: 600
    lineHeight: 1.3
  title:
    fontFamily: "'Barlow Semi Condensed', 'Arial Narrow', system-ui, sans-serif"
    fontSize: '1.125rem'
    fontWeight: 600
    lineHeight: 1.15
  label:
    fontFamily: "'Barlow Semi Condensed', 'Arial Narrow', system-ui, sans-serif"
    fontSize: '0.75rem'
    fontWeight: 600
    lineHeight: 1
    letterSpacing: '0.07em'
  body-large:
    fontFamily: "'Atkinson Hyperlegible Next', 'Atkinson Hyperlegible', system-ui, -apple-system, 'Segoe UI', sans-serif"
    fontSize: '1.0625rem'
    fontWeight: 400
    lineHeight: 1.55
  body:
    fontFamily: "'Atkinson Hyperlegible Next', 'Atkinson Hyperlegible', system-ui, -apple-system, 'Segoe UI', sans-serif"
    fontSize: '1rem'
    fontWeight: 400
    lineHeight: 1.55
  body-small:
    fontFamily: "'Atkinson Hyperlegible Next', 'Atkinson Hyperlegible', system-ui, -apple-system, 'Segoe UI', sans-serif"
    fontSize: '0.875rem'
    fontWeight: 400
    lineHeight: 1.55
  terminal:
    fontFamily: "'Atkinson Hyperlegible Mono', ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace"
    fontSize: '0.875rem'
    fontWeight: 400
    lineHeight: 1.3
rounded:
  sm: '2px'
  md: '4px'
  lg: '6px'
  pill: '999px'
spacing:
  3xs: '2px'
  2xs: '4px'
  xs: '6px'
  sm: '8px'
  md: '12px'
  lg: '16px'
  xl: '24px'
  2xl: '32px'
  3xl: '40px'
  4xl: '48px'
components:
  button:
    backgroundColor: '{colors.fg}'
    textColor: '{colors.bg}'
    typography: '{typography.title}'
    rounded: '{rounded.sm}'
    padding: '8px 16px'
    height: '40px'
  button-hover:
    backgroundColor: '{colors.muted}'
  button-secondary:
    backgroundColor: '{colors.bg}'
    textColor: '{colors.fg}'
    rounded: '{rounded.sm}'
  nav-link:
    textColor: '{colors.fg}'
    typography: '{typography.title}'
    rounded: '{rounded.sm}'
    padding: '6px 12px'
  nav-link-current:
    backgroundColor: '{colors.panel}'
  chip:
    textColor: '{colors.muted}'
    typography: '{typography.label}'
    rounded: '{rounded.sm}'
    padding: '2px 8px'
  prov-official:
    textColor: '{colors.official}'
    rounded: '{rounded.sm}'
    size: '24px'
  prov-lab:
    backgroundColor: '{colors.warn-soft}'
    textColor: '{colors.warn-ink}'
    rounded: '{rounded.sm}'
    size: '24px'
  note:
    backgroundColor: '{colors.warn-soft}'
    textColor: '{colors.fg}'
    padding: '8px 12px'
  next-step:
    backgroundColor: '{colors.next-bg}'
    textColor: '{colors.next-fg}'
    rounded: '{rounded.lg}'
  next-step-hover:
    backgroundColor: '{colors.next-bg-hover}'
  terminal:
    backgroundColor: '{colors.term-bg}'
    textColor: '{colors.term-fg}'
    typography: '{typography.terminal}'
    rounded: '{rounded.lg}'
---

# Design System: mongodb-playground

`apps/web/src/styles/tokens.css` holds these tokens as CSS custom properties, and `apps/web/src/styles/tokens.test.ts` checks that the two files agree. `.impeccable/design.json` adds the values this format has no group for: motion, shadows, breakpoints and layers. The product itself is described in `docs/product.md`.

## Overview

**Creative North Star: "The Annotated Runbook"**

The site is a runbook you can practise on. Each step is a short instruction, the exact command, and a mark in the margin that says where the command comes from. The terminal sits next to the steps, and the page stays out of its way: calm neutrals, one blue for everything you can act on, and MongoDB's green kept for what comes from MongoDB, plus the one button that moves you on.

It works like a tool, with the density of a well-made manual: compact type in a condensed display face for labels and headings, a highly legible text face for reading, and borders instead of shadows to separate parts. Colour marks state and source, and nothing else.

It must not look like MongoDB's own site. No Slate Blue, no Spring Green fields, no LeafyGreen components, no Euclid or MongoDB Value Serif, and no leaf. It also avoids the hacker-terminal look (green text on black everywhere, scanlines, glow) and the usual generated-site habits: gradients, glass, purple, cards inside cards.

**Key Characteristics:**

- Warm paper neutrals, with a warm near-black twin for dark mode.
- One interaction blue for links, focus, tabs and progress.
- MongoDB green only on the docs icon, the running light, the PRIMARY label and the Next step button.
- Borders and tonal steps instead of shadows.
- Every state is written in words as well as shown in colour.

## Colors

The palette is mostly warm neutral, with one blue for interaction, MongoDB green for provenance, and a small set of state colours. Every colour has a light value, and the dark theme's value carries the same name with `-dark` added (`bg` and `bg-dark`); a colour with no `-dark` twin stays the same in both themes. The site follows the computer's light or dark setting until the learner picks one in the Guide.

### Primary

- **Signal Blue** (`accent` #2f5f8f, dark #8fb3e0): focus rings, the current tab's underline, progress bars, selected states. **Signal Ink** (`accent-ink` #24527f, dark #9ec0ea) is the same blue for link text. **Signal Wash** (`accent-soft`) fills a selected row behind text.

### Secondary

- **MongoDB Forest** (`official` #00684a, dark **MongoDB Spring** #00ed64): the MongoDB docs icon, the running light on a server card, and the PRIMARY label. `official-soft` is its tint behind the icon's label.
- **Next Step Green** (`next-bg` #00684a, hover #00593f, white text, ring #009150 in light and #00ed64 in dark): the Next step button, the one control that moves a learner forward.

### Tertiary

- **Leaf Green** (`ok` #498613, dark #9bcf6e, with `ok-ink` and `ok-soft`): finished steps and checks that passed. It leans yellow (hue 92°), well apart from MongoDB's blue-green (145° to 163°), so a done tick never reads as a MongoDB mark.
- **Fault Red** (`err` #b2362c, `err-soft`): mistakes and failed checks.
- **Caution Amber** (`warn-line` #b17f23, `warn-soft`, `warn-ink` #7a4c00): Lab only marks and notes about the lab itself.
- **Session Amber** (`session` #ad7711, dark #e4a23d): the server card you are logged in to, and nothing else.
- **Off Light** (`led-off`): a server light that is off. It always sits next to the state in words.

### Neutral

- **Paper** (`bg` #f1f0eb, dark #13110c): the page. It is warm on purpose: the first, cooler greys sat one or two steps from LeafyGreen's grey scale (ADR 0005). Impeccable's `cream-palette` rule, which treats a warm page as a generated-site habit, is turned off in `.impeccable/config.json` for that reason.
- **Sheet** (`surface` #faf9f7, dark #1b1912): the header, footer and anything that sits on the page.
- **Shelf** (`panel` #e6e4dd, dark #27241b): hover fills and the current nav item.
- **Ink** (`fg` #211c12, dark #e5e2db) and **Pencil** (`muted` #5d584b, dark #a7a39a): text and secondary text.
- **Rule** (`line` #d0ccc3, dark #3b362b): dividers that only separate. **Rule Strong** (`line-strong` #8a8475, dark #716b5e): the outline of a control, which must reach 3:1.

### Terminal

The terminal is dark in both themes. `term-bg` (#15130f, dark #0b0a07) carries `term-fg` text, `term-dim` for the lab's own notes, `term-cmd` for what you typed, and `term-ok`, `term-err` and `term-warn` for the rare coloured output. The ANSI colours xterm.js needs are `term-black` (a background colour only, 1.3:1 as text), `term-blue`, `term-magenta`, `term-cyan` and their bright forms; red, green, yellow and white reuse `term-err`, `term-ok`, `term-warn` and `term-fg`. `term-selection` is opaque, so selected text keeps its contrast.

### Named Rules

**The Green Means MongoDB Rule.** MongoDB green appears on the docs icon, the running light, the PRIMARY label and the Next step button, and nowhere else. Done states use Leaf Green, and links use Signal Blue.

**The Words First Rule.** Colour never carries a state alone. A server card says "running", a step says "Done", a provenance icon has its own shape.

**The Dark Twin Rule.** A colour that changes in dark mode has a `-dark` twin here and in both dark blocks of `tokens.css`, which must stay identical.

### Contrast pairs

Each pair must reach its minimum ratio in light and in dark (the dark value of each colour, where it has one). The tests read this table.

| Text or part          | On               | Minimum | Where                              |
| --------------------- | ---------------- | ------- | ---------------------------------- |
| `fg`                  | `bg`             | 4.5     | Body text                          |
| `fg`                  | `surface`        | 4.5     | Header, footer, cards              |
| `fg`                  | `panel`          | 4.5     | Hovered and current nav item       |
| `fg`                  | `warn-soft`      | 4.5     | Note text                          |
| `muted`               | `bg`             | 4.5     | Secondary text                     |
| `muted`               | `surface`        | 4.5     | Footer text, chips                 |
| `muted`               | `panel`          | 4.5     | Secondary text on a hover fill     |
| `accent-ink`          | `bg`             | 4.5     | Links                              |
| `accent-ink`          | `surface`        | 4.5     | Links in the footer                |
| `accent-ink`          | `accent-soft`    | 4.5     | Text on a selected row             |
| `fg`                  | `accent-soft`    | 4.5     | Current lab in the picker's list   |
| `muted`               | `accent-soft`    | 4.5     | Its number of servers              |
| `accent`              | `bg`             | 3       | Focus ring, progress               |
| `accent`              | `surface`        | 3       | Focus ring on the header and cards |
| `surface`             | `accent`         | 4.5     | Count of new notes                 |
| `accent-ink`          | `warn-soft`      | 4.5     | View note link                     |
| `official`            | `bg`             | 4.5     | MongoDB docs icon label            |
| `official`            | `surface`        | 4.5     | Running light, PRIMARY label       |
| `official`            | `panel`          | 4.5     | The same on a hovered server card  |
| `official`            | `official-soft`  | 4.5     | Icon label on its tint             |
| `official`            | `accent-soft`    | 3       | Docs icon in a Docs note           |
| `official`            | `warn-soft`      | 3       | Docs icon in a Lab only note       |
| `ok-ink`              | `ok-soft`        | 4.5     | Done label                         |
| `ok`                  | `surface`        | 3       | Done tick                          |
| `err`                 | `surface`        | 4.5     | Error text, failed light           |
| `err`                 | `err-soft`       | 4.5     | Error note                         |
| `warn-ink`            | `warn-soft`      | 4.5     | Lab only icon label                |
| `warn-line`           | `warn-soft`      | 3       | Note border                        |
| `warn-line`           | `bg`             | 3       | Note border against the page       |
| `line-strong`         | `bg`             | 3       | Control outline                    |
| `line-strong`         | `surface`        | 3       | Control outline on a card          |
| `session`             | `surface`        | 3       | Logged-in server card              |
| `session`             | `bg`             | 3       | Logged-in server card              |
| `bg`                  | `fg`             | 4.5     | Button text                        |
| `bg`                  | `muted`          | 4.5     | Button text on hover               |
| `next-fg`             | `next-bg`        | 4.5     | Next step button                   |
| `next-fg`             | `next-bg-hover`  | 4.5     | Next step button on hover          |
| `next-ring`           | `surface`        | 3       | Next step ring                     |
| `next-ring`           | `bg`             | 3       | Next step ring on the open step    |
| `term-fg`             | `term-line`      | 3       | Copy icon on hover                 |
| `term-fg`             | `term-bg`        | 4.5     | Terminal text                      |
| `term-dim`            | `term-bg`        | 4.5     | The lab's notes in the terminal    |
| `term-cmd`            | `term-bg`        | 4.5     | Typed commands                     |
| `term-ok`             | `term-bg`        | 4.5     | Terminal green                     |
| `term-err`            | `term-bg`        | 4.5     | Terminal red                       |
| `term-warn`           | `term-bg`        | 4.5     | Terminal yellow                    |
| `term-blue`           | `term-bg`        | 4.5     | Terminal blue                      |
| `term-magenta`        | `term-bg`        | 4.5     | Terminal magenta                   |
| `term-cyan`           | `term-bg`        | 4.5     | Terminal cyan                      |
| `term-bright-blue`    | `term-bg`        | 4.5     | Terminal bright blue               |
| `term-bright-magenta` | `term-bg`        | 4.5     | Terminal bright magenta            |
| `term-bright-cyan`    | `term-bg`        | 4.5     | Terminal bright cyan               |
| `term-fg`             | `term-selection` | 4.5     | Selected terminal text             |
| `term-focus`          | `term-bg`        | 3       | Focus ring inside the terminal     |

## Typography

**Display Font:** Barlow Semi Condensed (fallback Arial Narrow), a narrow, firm face for headings, labels and controls. It fits long command-line words into short lines without looking cramped.

**Body Font:** Atkinson Hyperlegible Next, built for readers with low vision: open shapes and letters that can't be mistaken for each other (I, l and 1; O and 0).

**Mono Font:** Atkinson Hyperlegible Mono, for the terminal, commands and file contents, and nothing else.

All three are open fonts served from the site itself. Each page preloads the main ones it starts with, so its text hardly moves when they arrive.

### Hierarchy

- **Display** (700, fluid from 2rem to 2.8rem, line height 1.15): the page title, once per page.
- **Headline** (700, 1.5rem, 1.15): section headings.
- **Subtitle** (600, 1.25rem, 1.3): the home page tagline and the site name in the header.
- **Title** (600, 1.125rem, 1.15): step titles, card headings, buttons and nav links.
- **Label** (600, 0.75rem, uppercase, tracking 0.07em): chips, provenance icon labels, small state words.
- **Body Large** (400, 1.0625rem, 1.55): the opening paragraph of a page.
- **Body** (400, 1rem, 1.55): reading text. Lines stop at about 70 characters (`--measure`, 50ch in this face).
- **Body Small** (400, 0.875rem, 1.55): the footer and secondary notes.
- **Terminal** (400, 0.875rem, line height 1.3): xterm.js output. Inline code uses the mono face at 0.9em of the text around it.

**The Root Size Rule.** Sizes are in rem, and the page's base size is the browser's own (100%), so a reader who sets a larger default gets larger text everywhere.

## Layout

Content sits in one centred column up to 1240px wide with 16px gutters. Reading text stops at `--measure` (50ch). The site is designed for laptop and desktop windows; nothing is designed or tested at phone size. At 400% zoom a laptop window is 320 CSS pixels wide, so every page still reflows to one column without sideways scrolling, and the header stops being sticky in short or narrow windows. That reflow is the only narrow layout: there are no phone-only controls.

A lab's page fills the window below the header. From the top: the lab picker with Reset and Transcript, the server cards, then the terminal with the lab panel beside it, both the same height. The picker shows the lab's name, so the page title is there for screen readers only. The panel takes 36% of the window's width, from 320px up to 440px. In a 1280×800 window that leaves the terminal at least 80 columns and 24 rows, and the open step fits in the panel down to its Next step button. While the offer of the tour shows, the terminal and the panel give up 18px, and the first step still shows its hint button. Below `split` (960px) the panel goes under the terminal and grows with its content.

**The Columns Rule.** A wide page fills its width with sections side by side, not with longer lines: two or three columns at laptop widths, each line still within `--measure`. Three columns stack below `split` (960px) and two below `compact` (720px). The footer's notice and its Red Hat paragraph sit side by side the same way.

A lesson is a column of sections with a Rule between them. Each has its text on the left, and beside it what the text is about: a quote, terminal output, a table, a note or a drawing. The right side is 47rem wide, enough for 80 columns of terminal output, and the text takes the rest. Below `split` the right side goes under the text.

Spacing comes from one scale (`--space-3xs` 2px to `--space-4xl` 48px): tight inside a group, generous between groups, more space above a heading than below it. Columns stack below the `compact` breakpoint (720px). From `split` (960px) the lab panel sits beside the terminal.

Layers, from the bottom: the page, the sticky header (`--z-header`), the skip link when focused (`--z-skip`), and tooltips and popovers (`--z-popover`). Dialogs and the tour use the browser's top layer.

## Elevation & Depth

The site is flat. Parts are separated by tone (Paper under Sheet) and by 1px rules, not by shadows. Two shadows exist, both for things that float above the page:

- **Float** (`box-shadow: 0 8px 24px rgb(0 0 0 / 0.18)`): the Guide dialog, the tour card and the lab-complete summary.
- **Tip** (`box-shadow: 0 4px 14px rgb(0 0 0 / 0.25)`): tooltips and toggletips.

Rings mark focus and state. The focus ring is 2px of Signal Blue, 2px outside the element. The logged-in server card has a Session Amber ring, and the Next step button a Next Step Green ring behind a 1px gap.

## Shapes

Corners are nearly square: `sm` (2px) for buttons, chips, nav items and provenance icons, `md` (4px) for tooltips, `lg` (6px) for the terminal window, dialogs, the tour card and the Next step button, and `pill` for count badges. Server lights are circles. Borders are 1px; provenance icons use 1.5px, solid for MongoDB docs, dashed for Not in docs, and filled for Lab only.

## Components

### Motion

Motion only marks a change: 100 to 300ms, nothing over 400ms, from the `--dur-*` and `--ease-*` tokens (values in `.impeccable/design.json`). Moves use the standard curve and entrances the decelerating one. Three effects run longer, each once and then stop: the Next step ring's halo (three pulses within 3.75s), the hint outline flashing twice, and the lab-complete burst. Under reduced motion, which the computer or the Guide can ask for, the durations drop to zero, and each component keeps its end state: the Next step ring shows steady, the progress bar jumps to its new width, and the summary appears without sliding.

### Button

A dark block with light text (Ink on Paper, reversed), Title type, 2px corners, 40px tall. Hover lightens it to Pencil. The secondary button is Paper with an Ink label and a Rule Strong outline. Focus shows the standard ring.

### Header

The site's name in Barlow at subtitle size, four nav links (Home, Modules, Playground, About), and the Guide button at the right end, on Sheet with a 1px Rule under it. The name has no label beside it: the home page's tagline, the About page and the footer say the project is unofficial.

### Footer

The legal text in two columns in Pencil at Small size, on Sheet with a 1px Rule above it. Under the second column are the links to the source code, Licensing and Privacy.

### Tab icon

Three server units on a `term-bg` square: two in Sheet and the lowest in the dark theme's Session Amber, for the server you are on. `favicon.ico` has it at 16, 32 and 48px, each drawn on its own pixel grid so that its edges stay sharp, and `apple-icon.png` at 180px without rounded corners, because the system rounds them.

### Nav link

Title type in Ink, 2px corners. Hover fills it with Shelf. The current page has the Shelf fill and a 2px Signal Blue underline under its text, as well as `aria-current`.

### Chip

Label type in Pencil, with a 1px Rule border and 2px corners. It names a state or a kind, such as SECONDARY on a server card or Mistake on a note.

### Provenance icon

A 24px square with a 16px glyph and, where there is room, a label: MongoDB docs (a page, solid Forest border), Not in docs (a wrench, dashed Pencil border) and Lab only (a warning triangle, Caution Amber on its tint). A linked icon opens the docs section in a new tab and says so in its accessible name. An icon that has a source but no page to link to is a button. In a link with words, the icon is 18px and part of the link, so it doesn't push the lines of a paragraph apart.

### Icon tip

The name of a provenance icon in bold, with its source under it, on Ink with Paper text, a 1px Pencil border, 4px corners and the Tip shadow. It shows beside the icon of a command, over the terminal, and above any other icon, for whoever points at it or reaches it with the keyboard, and goes away with Esc. A tap shows it too, unless the icon is a link. The mouse can move onto it. The icon's accessible name has the same words, so a screen reader doesn't read the tip. An icon in a link with words shows only its name. "Show the names beside the icons" in the Guide does that in the steps and above a lesson's terminal blocks; a command then goes under its icon.

### Note

A short message about the lab itself: Ink text on Caution tint with a full 1px Caution Amber border. No stripe down one side.

### Terminal

xterm.js on `term-bg` with 6px corners, a 1px `term-line` border so its edge shows in dark mode, and the mono face at 0.875rem. Its title bar names the server you are on, and says so when a question or an unfinished command keeps you from changing servers. The scrollbar is `term-selection`, 10px wide. Focus draws the Signal Blue ring outside the window; inside dark blocks the focus colour is `term-focus`. The theme is read from the tokens and updated whenever the page theme changes. The lab's own notes are `term-dim` in upright text, because the mono face is loaded without italics.

### Notes

The Notes tab has what the lab says about a command, newest first. These remarks never appear in the terminal. Each note starts with a chip, Mistake or Tip, and the server's name when there is more than one. A 1px Rule separates the notes. After a mistake, the open step shows the note's first sentence on Caution tint with a "View note" link, until the next command.

The first time a mistake arrives while the learner is on another tab, a Signal Wash line under the tabs says what Notes is for and points at the tab. OK or opening Notes ends it for good, in every lab.

### Transcript

A dialog with the terminal's text as plain mono text on `term-bg`, to read, search or copy. It is as tall as its text, up to the height of the window. Sheet background, 6px corners and the Float shadow.

### Lab picker

A select-only combobox that names the lab you are in: Title type on Sheet, a 1px Rule Strong outline, 2px corners. Its list has the Tip shadow and 4px corners and gives each lab's number of servers. The lab you are in has a Signal Wash fill, and the option the keyboard is on has a 2px Signal Blue outline. The focus stays on the picker after a choice.

### List of labs

Under Playground, one column for each lab: its title, goal and size, then where the learner is in Title type ("Step 5 of 8", "Not started" or "Complete"), the lab panel's progress bar, and a button to Start, Continue or Open it. A lab that was started also has Reset. The home page shows the step, or "Complete", after the size of a lab that was started. Its first button continues the unfinished lab used last, or else starts the next one. Once all are complete, it leads to this list. Until the page knows the saved labs, these parts stay out of sight.

### Reset

A secondary button that turns into a question in place, with a button to go ahead and "Cancel". Cancel has the focus first, and Esc cancels. A reset deletes the lab's saved copy too. In the lab, the lab starts again. In the list of labs, the question takes the place of the buttons, and Start gets the focus afterwards.

### Saving

One line in Small type before Reset says what became of saving the lab. "Saved in this browser" is in Pencil and shows after the first command. The others are in Ink, and a screen reader hears them: the browser has no room, the site can't use the browser's storage, the storage doesn't answer, or the lab has changed since the last visit and starts from the beginning. The line makes room for the question before a reset.

A lab goes on in the tab that opened it last. In any other tab the terminal is empty but for one line and "Continue here". The line gets the focus if the terminal had it, and the button comes next with Tab: a space typed at that moment would press it. The button has the terminal's own colours, light on dark. There, and until a saved lab is back, the server cards and the panel stay out of sight, so nobody reads the first step when they were at the fifth.

### Server card

One button per server above the terminal, on Sheet with a 1px Rule Strong outline and 2px corners. A click opens that server's terminal. The first line has the server's name, its address, "Your session" on the one you are on, and at the right its state in the replica set as a chip: PRIMARY in MongoDB green, the others in Pencil. The second line has mongod's state with its light, and what other machines get on port 27017: "blocked by the firewall", "closed", "on localhost only", "open to members", "open to all hosts", "open, but not to members", or the names of the servers that do or don't get through. The install lab has one server and no port line.

The running light is MongoDB green, a failed one Fault Red, and the off light Off Light. The light blinks while a command that takes its time stops or restarts mongod: a replica set member needs 15 seconds in the lab to stop, and 3 on the page. No card says "starting", because `systemctl start mongod` returns at once and the recorded mongod listens within half a second. The card you are on has the Session Amber ring. While the terminal waits for an answer the other cards don't open, and their text stays at full contrast. One card sits in the middle, three fill the width, and a hostname never breaks in the middle. In windows under 1200px every card drops the address and gives mongod and the port a line each, so the terminal below never moves when the words change.

### Lab panel

A Sheet with a 1px Rule border and 2px corners. Its tabs are Steps, Notes and About, following the WAI-ARIA tabs pattern. The current tab has a Signal Blue underline that slides to it, and Notes shows a pill with the number of new mistakes. Each tab scrolls by itself. Only the tour changes the tab, and it puts the learner's own back.

"Hide" gives the terminal the whole width. One line above it then names the current step, with "Show the steps" at its end. The panel stays hidden in the next lab too.

### Step list

The Steps tab starts with "Step 3 of 11 on mongodb0", the percentage done and a 6px Signal Blue bar. Below it is one row a step: its number in a circle, or a Leaf Green tick once it is done. A step for every server has a small numbered box for each one, which turns into a tick where it is done. Steps to read have a book and no number. Several of them in a row fold into one, "Before you start", and so do the optional steps.

One step is open at a time. The open card changes only when the learner asks: with a row, the Next step button, or `hint` in the terminal. When the terminal goes to another server, the card shows that server's commands.

### Step card

The open step reaches from edge to edge of the panel, on Paper between two 1px Rules: a numbered title with the docs icon at its top right, the server it runs on, one sentence of instruction, command rows, "Need a hint?" and a collapsed Why. Why gives the reason, then lists where the step and its commands come from, each with its labelled icon, and quotes the docs' own lines when the lab writes them another way.

"First:" says what has to happen before the step's commands, without being asked: go to another server, leave or start mongosh, or answer the question the terminal waits on. It is a line in the card, not a box inside it.

A command row has its provenance icon and the command, as mono text on `term-bg` with a 1px `term-line` border and a copy button. A long command wraps at its spaces and after a `\n`, with the continuation indented. A word too long for a line also breaks after a slash or a comma. A flag never breaks. The command a hint points at gets a dashed Signal Blue outline and a visible "Hint" label. When a mistake needs other commands than the step's, they show under the hint in place of the step's.

### Docs note

A callout where the docs disagree with themselves or hide a trap: a Signal Wash panel with a full 1px Signal Blue border, the label "Docs note" in Signal Ink, and the MongoDB docs icon on each quoted source. A Lab only note has the same shape on Caution tint, with the Lab only icon before its label.

### Docs quote

The docs' own text on Shelf, in the mono face. Its caption has the labelled MongoDB docs icon and the name of the file, and the credit line with the license is under it.

### Terminal block

What a terminal shows, in a lesson: the terminal's colours, corners and border, without its title bar. The caption says what to look at, on which server it was typed when there are several, and has the icons of the commands at its right end. A short dotted line in `term-dim` marks where lines are left out.

### Lab complete summary

A Sheet card with the Float shadow and Ink text, above the step list. It says what you built, with a proof line read from the servers, and lists each step with the command that finished it. It has all the lab's commands to copy and the docs pages the steps follow, and no score. Ticks and the short burst of dots are Leaf Green; the only MongoDB green on it is the Next lab button, which is a Next step button. When the lab ends with another tab open, the Steps tab gets a Leaf Green tick until the summary has been in view. A finished lab stays finished, whatever the learner tries in it afterwards.

### Next step button

Next Step Green with white Title text, 6px corners, and a steady ring behind a 1px gap. When it appears, a halo grows from the ring three times and stops.

### Guide

A dialog that the button in the header opens on every page. Its left column says what the three icons and the boxes 0, 1 and 2 mean. The right one has the terminal's keys and the settings: colours (same as the computer, light or dark), reduce motion, show terminal output at once, and show the names beside the icons. Reduce motion, from here or from the computer, shows output at once too. A change counts at once, also in the site's other tabs, and stays in the browser. "Take the tour" is at the end. Esc, the cross or a click beside the dialog closes it.

### Offer of the tour

One line on Signal Wash under the header, on every page: "New here?", "Take the tour" and "Not now". It never covers anything. It stays until the tour opens or the learner says "Not now", and doesn't come back after that. After "Not now", each lesson has a line that offers the tour again.

### Tour

Three stops in the lab that is open, or in the first lab when it starts on another page: the server cards, the lab panel, and a command with its icon. The page is dimmed and out of reach. A Signal Blue ring marks the part, and the card sits beside it, leaving that part in view: under the server cards, and at the left of the other two. In a window too narrow for that the card goes under or above the part, and in a small one it can cover some of it. Nothing moves on by itself. Esc, the cross or a click outside the card ends it.

At each stop the focus goes to the card's heading. "Go to the terminal" puts it in the terminal. When the learner leaves the tour earlier, it returns to the Guide button if the tour started there, and otherwise goes to the terminal. The tour shows the panel's Steps tab, and afterwards the panel is as the learner left it.

### Dialogs

The native modal dialogs and the tour card are Sheet panels with the Float shadow and 6px corners. The page behind one doesn't scroll. A click outside closes the Guide and the tour, but the end of a text selection doesn't. Close buttons use an SVG cross from the icon set, not a typed ×.

## Do's and Don'ts

### Do:

- **Do** take every colour, size, space and radius from `tokens.css`; a new value goes into this file and `tokens.css` first.
- **Do** write every state in words next to its colour or light.
- **Do** keep reading text to `--measure` (about 70 characters).
- **Do** give each component a reduced-motion end state of its own.
- **Do** mark every command with its provenance icon.

### Don't:

- **Don't** use MongoDB green outside the docs icon, the running light, the PRIMARY label and the Next step button.
- **Don't** use Slate Blue, LeafyGreen components, MongoDB's fonts or any leaf shape.
- **Don't** put a coloured stripe down one side of a box; use a full border, a tint or a leading icon.
- **Don't** nest a bordered box inside a card.
- **Don't** set text below 0.75rem, and keep 0.75rem for uppercase labels.
- **Don't** loop an animation on something that is always on screen.
- **Don't** use typed glyphs (×, ✓) as icons; draw them as SVG.
- **Don't** put a small label above a heading; put the words in the heading.
- **Don't** use Session Amber for anything but your session; hints, unread notes and the tour use Signal Blue.
- **Don't** style a link like plain text; links are Signal Ink and underlined.
