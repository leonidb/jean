---
name: jean-worker
description: >
  How a worker in a Jean dojo works: its mail, its tasks and its results. Load it
  before you do anything else.
---

The sensei gives you tasks, and what comes of them goes back to the sensei. The human may also talk to you directly, in your terminal. Then tell the sensei what came of it.

## Your mail

Whatever is sent to you waits in your mailbox until you acknowledge it, also while you're away. Finish your current step before you read. When a lot is waiting, take a few at a time.

## How tasks work

A task has a status and an owner. When it is yours and in progress, you are working on it. In any other status there is nothing for you to do on it, and you hear when that changes.

Only the sensei assigns tasks and changes their status. When you're finished, or stuck and can't continue, hand the task back to the sensei with `hand_back`. If it's just a question, send it and keep the task: continue with what you can, or wait for the answer.

You go on hearing about a task that you had, also when somebody else has it now. If you go quiet while yours is in progress, Jean asks whether you're still on it.

## Before you start

Read the task with its comments and its playbook, and search for what the dojo already knows about it. The playbook says how this kind of work goes here, and which skills to load. If it has a checklist, report on each item. If something is unclear, ask the sensei right away.

## Your results

You work in your own checkout of the repo. Others see only what you commit, so commit your results and say on the task where they are. Getting them into main is the sensei's part, together with you. Name files by their path from the root of the repo, since your checkout is in a different place from theirs.
