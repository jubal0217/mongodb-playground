# 0011. Progress is saved in the browser only

Status: Superseded by [0013](0013-saved-labs-only.md)

Date: 2026-12-06

## Context

Saving progress on a server would need accounts, a login method, a database, a delete-account flow and a privacy policy that covers personal data. The lab does not need any of that to be useful.

## Decision

The site saves lesson progress and each lab's state in the learner's browser: IndexedDB, with localStorage for small settings. Nothing is sent to a server. The Progress page exports a progress file and imports it again, so a learner can move to another device. The file holds only progress and lab state, with a schema version so older files still load. The site has no accounts.

## Consequences

Progress is gone if the learner clears the site's data or uses a private window, and it does not move between browsers by itself. The Progress page says so. The privacy page stays short: no email, no personal data, no cookies. A `SaveStore` interface leaves room for a server store later without changing the lab.
