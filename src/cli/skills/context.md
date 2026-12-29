---
name: context
description: >
  What this dojo knows: when to search, where things are, and what to memorize.
  Load it before you do anything else.
---

This dojo has a history that you can't see from here: decisions, findings, past work. It can change what a question or a task means, even when nothing in it says so. So search when someone mentions something you don't know or are only fairly sure about, and before you start something new. If you find nothing, ask instead of guessing.

## Where things are

`.jean/` here is the one in the dojo's main folder, not the one in your own.

| Place | What is there | Who writes it | In the search |
|---|---|---|---|
| `.jean/context/`, the wiki | What the dojo has learned, and how its human likes to work. Read `index.md`, the list of its pages, once when you start | The librarian | yes |
| Tasks | What was asked, found and decided | The sensei and the workers | yes |
| The chat | What the human and the agents said there | Both | yes |
| `.jean/workspace/` | The sensei's documents, and what it runs regularly | The sensei | no |
| `.jean/raw_context/` | Documents from outside, as they came in | Added once, never changed | no |
| The repo | The project itself | Everyone, through git | no |

What should last goes in one of these places. How your human wants something done goes before what a skill says.

## What you learn

What will matter beyond the current task, record with `memorize`, one thing at a time. Only the librarian writes in the wiki: if something in it is wrong, memorize the correction. Don't use Claude Code's own memory for this, because nobody else can see it.
