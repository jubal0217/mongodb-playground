# 0013. Only labs are saved, in one browser

Status: Accepted

Date: 2026-12-27

## Context

Record [0011](0011-progress-in-the-browser.md) planned to save which lessons were read as well as the labs, and a Progress page with a file to move both to another device. The site is a playground with a tutorial. It isn't a course, so nobody needs to tick off its lessons. No learner has asked to move a lab yet, and an import has to check a file that anyone could have changed.

## Decision

The site saves the labs in the learner's browser, in IndexedDB. localStorage has the settings and the step each lab is at, because a page can read it before it is drawn. Nothing is sent to a server, and there are no accounts. Lessons have no ticks. Labs can't be exported or imported. The Playground page lists the labs, and no separate page shows progress.

## Consequences

A lab stays in the browser it was started in. It is gone when the learner clears the site's data or closes a private window, and in Safari after seven days without using the site. The Privacy page says so, and the Playground page names the browser and Safari's seven days. A saved lab is plain JSON with a version, so a file to move it can be added when learners ask for one.
