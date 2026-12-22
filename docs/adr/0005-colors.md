# 0005. MongoDB green as an accent only

Status: Accepted

Date: 2026-12-06

## Context

MongoDB's official palette is Spring Green #00ED64, Forest Green #00684A, Evergreen #023430 and Slate Blue #001E2B. The trademark standards do not mention colors, but they forbid any use that suggests affiliation, directly or by omission. A site that copies MongoDB's look, or uses its design system LeafyGreen, would look like MongoDB's own docs.

## Decision

The site has its own identity. MongoDB green appears only on the official-docs icon, the running light and the PRIMARY label. Links, focus rings, tabs and progress use a blue of our own, and done states use a different green. Backgrounds are our own neutrals, and Slate Blue is not used. Fonts are open fonts. The site shows no leaf and uses no LeafyGreen component.

## Consequences

The site feels familiar to MongoDB users, and green means "this comes from MongoDB". Asking MongoDB for a ruling stays open if more certainty is needed. This is not legal advice.

## Amendment, 2026-12-22

The Next step button also uses MongoDB green: Forest Green (#00684A) with white text, and a ring of Spring Green in dark mode. It is the one control that moves a learner on to the next step, and the owner chose its colour on 2026-10-20, before this record was written. That makes four places in all: the official-docs icon, the running light, the PRIMARY label and the Next step button. Everything else on a lab-complete screen, including its ticks and its burst of dots, uses the site's own colours.

Done states now use a yellower green (#498613, dark #9BCF6E) instead of a green close to MongoDB's, so a done tick never reads as a MongoDB mark. The site's neutrals are warm greys of its own; the first set sat one or two steps from LeafyGreen's grey scale. `docs/design.md` lists every colour.
