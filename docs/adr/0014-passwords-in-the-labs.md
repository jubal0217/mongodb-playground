# 0014. A lab keeps no password a learner types at a question

Status: Accepted

Date: 2026-12-28

## Context

The lab on access control has the learner choose passwords for MongoDB users. A lab is saved in the browser with what was typed and shown ([0013](0013-saved-labs-only.md)). People reuse passwords, even when a page asks them not to.

## Decision

An answer to a question for a password goes to the simulator and nowhere else. It shows as stars or not at all, and it isn't in the history, the transcript, the steps or the saved lab. Ctrl+Y doesn't bring back what was deleted from one. For a MongoDB user the simulator keeps a random salt and a key made from it and the password in 15,000 rounds, as mongod does for SCRAM-SHA-256. The steps of that lab say so where the learner chooses the password, and so does the Privacy page.

A password inside a command, such as `-p secret`, is part of a line the terminal shows. It is saved with the rest of the screen, and the Privacy page says that too. The steps only use the question.

## Consequences

A login costs the browser the 15,000 rounds, as it costs mongosh. The lab can't remind anyone of a password, so its hints lead to a new one after two wrong tries. New commands that ask for a password must use the same kind of question, and a test looks for the typed text in everything the browser keeps.
