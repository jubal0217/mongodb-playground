# 0004. xterm.js for the terminal

Status: Accepted

Date: 2026-12-06

## Context

The playground needs a terminal that feels real. xterm.js only draws the terminal. It does not run commands, edit the line or pace output, and `write()` shows text as soon as the parser reads it. Real programs pace their own output, for example yum printing each download as it finishes.

## Decision

Use xterm.js 6.0.0 with three parts of our own: a line editor (arrow keys, history, Tab completion, Ctrl+A, E, U, K, W, C and L, paste), a pacer that prints slow commands line by line, and type-ahead, so keys pressed while output prints run afterwards. Screen reader mode in xterm.js stays off because it reads output twice in NVDA, JAWS and VoiceOver. Each command's output is announced once, and a Transcript button shows the session as plain text.

## Consequences

xterm.js adds about 120 kB gzipped on the playground page. The project is built for laptops and desktops with a keyboard. xterm.js's maintainers describe mobile support as minimal, so phones stay usable but are not a target.
