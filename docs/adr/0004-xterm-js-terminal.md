# 0004. xterm.js for the terminal

Status: Accepted

Date: 2026-12-06

## Context

The playground needs a terminal that feels real. xterm.js only draws the terminal. It does not run commands, edit the line or pace output, and `write()` shows text as soon as the parser reads it. Real programs pace their own output, for example yum printing each download as it finishes.

## Decision

Use xterm.js 6.0.0 with two parts of our own, in `apps/web/src/terminal`:

- A line editor that does what RHEL 9's bash does: arrow keys, history, Tab completion, paste, and Ctrl+A, E, U, K, W, Y, C, D and L. The simulator works out what Tab finds, because it knows the server's files.
- A pacer. A command that takes no lab time prints at once. The others print line by line for as long as the real one would take, up to 3 seconds. Any key shows the rest, and what you type goes on the next line. That includes Ctrl+C: the simulator has run the whole line by the time its output starts, so nothing stops halfway.

xterm.js and the simulator load after the page has painted.

Screen reader mode in xterm.js stays off because it reads output twice in NVDA, JAWS and VoiceOver. Each command's output is announced once, and a Transcript button shows the session as plain text.

## Consequences

xterm.js adds 88 kB gzipped to the playground page. With the simulator, the scenarios and Next.js, the page loads about 430 kB of JavaScript. The project is built for laptops and desktops with a keyboard. xterm.js's maintainers describe mobile support as minimal, so phones stay usable but are not a target.
