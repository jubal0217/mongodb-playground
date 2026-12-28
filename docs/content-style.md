# Content style

How to write a lesson, and the format its file has. The text of a lab follows the same voice, and `CONTRIBUTING.md` describes its file.

## What a lesson is for

A lab says what to type and why the step is there. A lesson explains what the steps set up: what the parts are, how to read the output, and what an error means. If a sentence would fit in a step's Why, it belongs there and not in the lesson.

Someone may read a lesson before the lab, after it, or without it. Don't write "as you saw", and don't count on the reader having typed a command.

## Voice

- Write to one person, as "you". Say what the program does, not what "we" do.
- Keep to plain words and short sentences, and put one idea in a paragraph. Many readers don't have English as their first language.
- Explain a term in the sentence that first uses it, or link to the docs section that does.
- Say what happens, then what to do about it. Leave out praise, promises and words like "simply" or "just".
- Write names as their makers do: MongoDB, mongod, mongosh, RHEL, firewalld. Commands, paths, settings and output are `code`.

## Facts

- The lesson follows the MongoDB 9.0 docs. Link each claim that isn't obvious to the section it comes from.
- Say it in your own words. Text of the docs goes in a `docs` block, which copies it from the doc map.
- What the docs don't say needs another source: a man page, the project's own documentation, or a recording in `packages/sim-core/fixtures/reference/`.
- When two pages of the docs disagree, or a page can mislead someone on RHEL 9, write a Docs note. Name both pages, and say what the lab does.
- Where the lab goes against the docs' advice, write a Lab only note that says what the docs recommend.

## A module

Each module is a folder in `content/en/modules/`. Its `module.md` names the module's place in the list, its labs, and its lessons in the order to read them. A title and a short description follow. Each lab belongs to one module, and at least one lesson explains it.

```yaml
---
order: 1
labs: [install, mongod-conf, create-user]
lessons: [install, settings, access-control]
---
```

## A lesson's file

It starts with a summary for the lists, the lab it explains, and the doc map ids of the pages it follows. Then come the title, a short introduction, and sections with `##` headings. Four to six sections is a good length.

A section has text and at least one thing that shows what the text is about. On a wide screen the page puts the text on the left and the rest beside it, so don't write "above" or "below".

The files use a small part of Markdown: paragraphs, lists with `-`, tables, `code` and links. Anything else stops the build, and the message names the file. Leave an empty line before and after each of them, also between two notes. A list has one level, a note one paragraph, and a heading only words.

| To write             | Use                                                                           |
| -------------------- | ----------------------------------------------------------------------------- |
| A link to a source   | `[the words](docs:rs-hostnames)`, with the id of a doc map entry              |
| A link to a lesson   | `[the words](lesson:replica-set/prepare)`                                     |
| A link to a lab      | `[the words](lab:install)`                                                    |
| A note               | A paragraph that starts with `> Docs note:` or `> Lab only:`                  |
| Text of the docs     | A code block named `docs` and a doc map id, with the name of the file inside  |
| Output of a terminal | A code block named `terminal` and a lab's id (see the next section)           |
| A drawing            | A code block named `figure` and the drawing's name, with a description inside |

An entry that only lessons use goes in `content/docmap/9.0/lessons.yaml`.

## Terminal output

Don't type output. The simulator runs the commands while the site is built, so a lesson always shows what the lab shows.

````text
```terminal replica-set
#title: The bindIp step was skipped on mongodb1
#after: restart
#without: bind-ip on mongodb1
mongosh --host mongodb1.example.net --port 27017
#only: Error
```
````

- `#title` says what the block shows. Every block needs one.
- `#after` plays the lab's steps first, up to and including that one. Without it, the block starts with a new lab.
- `#without` leaves out one of those steps on one server, to show the mistake.
- `#server` goes to another server, `#wait` lets that many seconds pass, and `#enter` presses Enter. `#password` answers a question for a password, and the block shows stars. A prompt changes only after a command or Enter, as it does in a real terminal.
- `#only` keeps the lines of the last command's output that have one of these words, with `|` between them. The page marks where lines are missing.

Every command needs a doc map entry, which gives the block its icon. `apps/web/src/lessons/terminal-blocks.txt` has what all the blocks show. When a change to the simulator changes that file, read the text beside those blocks again.
