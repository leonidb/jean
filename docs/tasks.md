# Tasks

The sensei hands out work as tasks. A task holds both the state of a piece of work (its status, who holds it, and whom it waits on) and the record of how it was done: its comments, messages and status changes, which the librarian later distills into the [wiki](wiki.md). Messages reach agents through the mailbox described in [Messaging](messaging.md); tasks add the other half of the guarantee: a task is either being worked on, or it names whom it waits on and someone is reminded about it.

Which of this the code enforces, which the agents' skills instruct, and what is left to the agents' judgment is the subject of [Guarantees, soft instructions and flexibility](guarantees.md).

## Design principles

- **Every task is with someone.** A task in progress is held by the agent working on it. A parked task names whom it waits on, and the code refuses a park that doesn't.
- **Nothing waits on an agent reporting its own state.** A worker that goes quiet holding a task is asked about it, and the sensei hears if it doesn't answer. No signal from the worker is needed for either.
- **Reminders go to the sensei.** The server measures how long a task has waited; whether and when the human hears about it is the sensei's call.
- **Escalation is explicit.** A question goes up only as far as it needs to, and moving a parked task between levels is its own operation.
- **The board stays in one hand.** The sensei moves tasks through their statuses and closes them. A worker can make one move, parking its own task on the sensei.
- **Everything is an event.** Every change to a task is an event in the dojo's log, and the board is computed from them.

## Status and holder

A task has a title, a description, a queue, an optional playbook, the agent that holds it, and a status:

```
todo → assigned → in-progress ⇄ waiting
in-progress or waiting → done | cancelled
```

A task can also start directly (`todo → in-progress`) and be cancelled before it starts. It is closed from `in-progress`, or from `waiting` without being resumed. There is no move from `todo` or `assigned` to `waiting`: a task nobody has started has nobody to be blocked on. `done` and `cancelled` are final.

The sensei creates tasks, assigns them, and moves them through every status. A worker can read the board, comment on a task and reply to the sensei about it, and it can make one move: park its own in-progress task on the sensei, the next level up, when it is blocked. Parking on the human or on something outside is the sensei's, and so is closing a task: a worker can't close one, not even its own.

## Parking

A task that can't move is **parked**: set to `waiting`, with these fields:

- **`blockedOn`**, required: `sensei`, `human` or `external`. `external` is something outside the dojo, such as a review or a reply from someone, which nobody in the dojo can hurry, only check on.
- **`blockedNote`**: what the task waits for, in words.
- **`resumeAt`**: a date to wait for, a **snooze**. Until then the task's reminders slow to once a day; once the date passes, the blocker's own cadence returns. A snooze slows reminders down and never silences them.

```
PATCH /tasks/<id>/status  {"status": "waiting", "blockedOn": "human", "blockedNote": "Needs a decision on the schema", "resumeAt": "2027-01-15"}
```

Each park sets exactly what it names: a park without a snooze doesn't inherit an earlier one. Leaving `waiting` clears all the park fields, so a task that moves on is no longer reminding anyone about a blocker it doesn't have.

## The escalation path

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="diagrams/escalation-dark.png">
  <img alt="A staircase of four levels: worker, sensei, human, outside. A worker holds a task in progress and escalates to the sensei what it cannot decide, and the sensei escalates to the human what it cannot decide. The human may say the task waits on something outside, such as a review or a reply. A blocked task can be parked on any level above the worker: a worker parks on the sensei, or asks the sensei to park it higher. Any level can resolve it and send it back down." src="diagrams/escalation-light.png">
</picture>

A task is always on one of four levels: with the worker, in progress, or parked on the sensei, on the human or on something outside. A worker escalates to the sensei what it can't decide, the sensei escalates to the human what it can't decide, and the human may say the task now waits on something outside. Any level can resolve it, and the task goes back down to whoever does the work.

Moving a parked task up or down is the **handoff**, its own operation:

```
POST /tasks/<id>/handoff  {"blockedOn": "human", "note": "Which of the two schemas?"}
```

It is valid only while the task is waiting, and it replaces every park field: a note left by the previous blocker describes a question that has been answered. The handoff is also how the sensei changes a snooze after the park. The server accepts any handoff; telling a real escalation from a ping-pong between levels is the sensei's judgment. Playbooks can add steps of their own before a question reaches the sensei, such as an architect and a builder settling it between them.

## Reminders

Every parked task reminds the sensei on its blocker's clock, measured from when the current blocker took it:

- **every 10 minutes** while it waits on the sensei, since that wait is meant to be short;
- **once a day** while it waits on the human or on something outside, and while it is snoozed.

Reminders always go to the sensei, never to the human directly. The sensei's skill tells it to pass reminders about tasks waiting on the human on, but at times the human will see them: to hold them overnight, to fold the day's reminders into one message, and to snooze a task only to a date the human named, never to quiet the reminders. With nothing parked, there are no reminders.

## When a task goes quiet

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="diagrams/task-loop-dark.png">
  <img alt="The sensei assigns a task, and the worker holds it in progress. If the worker has been quiet for 30 minutes with no unacknowledged mail, the server asks it whether it is still on task 12. The worker answers that it is still working and goes on, or that it is blocked, and the task is parked on whoever owes the next step: by the worker on the sensei, or by the sensei higher. If the worker stays quiet five more minutes, the sensei is told it is up but stuck. When the work is done, the sensei hears it and closes the task. Finished or parked, the task goes back to the sensei." src="diagrams/task-loop-light.png">
</picture>

The usual path is simple: the sensei assigns a task, the worker does it and reports back, and the sensei closes it. The checks cover the times that path goes quiet.

- **The 30-minute check.** An agent that holds an in-progress task, has no unacknowledged mail, and has made no call to the server for 30 minutes is asked whether it is still on the task, and the check names the task. The agent answers that it is still working, picks the work up again, or says it is blocked; a blocked worker parks the task on the sensei, or asks the sensei to park it on whoever owes the next step. An agent with unacknowledged mail isn't checked, because the repeating announcements are already asking.
- **Up but stuck.** If the agent stays quiet five more minutes after the check, the sensei is told that the agent is up but stuck.
- **Down and back.** An agent whose session is gone while it holds assigned or in-progress work, and that has been quiet for 30 minutes, is reported to the sensei as down. When it comes back, the sensei gets a matching report that it has recovered.
- **Idle workers.** A worker with no task and no mail is pinged after a day of silence; acknowledging the ping is the answer. A ping is never sent again while one is unacknowledged, so nothing piles up in a down worker's mailbox.

A parked task puts its holder on no clock: the reminders go to the sensei instead. Getting the task parked is therefore how a worker gets out of the checks, and finishing does the same: either way, the task goes back to the sensei. The worker's skill tells it to get the task parked as soon as it is blocked, without waiting until its own part is done. The sensei itself is never checked; the human watches the sensei.

## Operations

A task is event-sourced: every operation appends an event to the dojo's log, and the board, each task's history and each mailbox are computed from those events.

| Operation | Through | Event | Who |
|---|---|---|---|
| Create | `POST /tasks` | `task-created` | the sensei |
| Reassign, or change the description | `PATCH /tasks/<id>` | `task-updated` | the sensei |
| Change status, including parking | `PATCH /tasks/<id>/status` | `task-status` | the sensei; a worker, to park its own task on the sensei |
| Hand off a parked task | `POST /tasks/<id>/handoff` | `task-blocked` | the sensei |
| Revert the last status change | `POST /tasks/<id>/revert` | `task-reverted` | the sensei |
| Comment | the `comment` tool | `task-comment` | any agent |
| Subscribe or unsubscribe an agent | `POST /tasks/<id>/subscribe`, `/unsubscribe` | `task-subscribed`, `task-unsubscribed` | the sensei |
| Remind | the server, on the blocker's clock | `task-reminder` | the server |

**Revert** steps a task back to the status it had before the current one, for a task closed or moved by mistake. It never lands on `waiting`, because a park needs a blocker only its parker can name; it steps past it to the status before, and a task that should be parked again is parked afresh.

Every agent reads tasks through `GET /tasks?status=&queue=` and `GET /tasks/<id>?include=comments,messages,playbook`, which returns the task with its curated comments, its full correspondence and its playbook. From the terminal, `jean board` lists the board and `jean task log <id>` shows a task's events.

## Who hears about a task

Each task has a set of **subscribers**, and every change and comment on the task (its creation, status changes, updates and comments) goes to each subscriber's mailbox, except its author's. On creation the server subscribes the task's owner and the sensei; on reassignment it subscribes the new owner. Nothing unsubscribes automatically, and commenting doesn't subscribe: any other change to the set is an explicit operation.

## Defaults

| Setting | Default | Environment variable |
|---|---|---|
| Quiet time before the check, and before an agent whose session is gone reads as down | 30 minutes | `JEAN_STUCK_AFTER_MS` |
| Time to answer the check before the sensei is told "up but stuck" | 5 minutes | `JEAN_PROBE_TIMEOUT_MS` |
| Reminders while a task waits on the sensei | every 10 minutes | `JEAN_SENSEI_REMINDER_MS` |
| Reminders while a task waits on the human | daily | `JEAN_HUMAN_REMINDER_MS` |
| Reminders while a task waits on something outside, or is snoozed | daily | `JEAN_DAILY_REMINDER_MS` |
| Silence before an idle worker is pinged | a day | `JEAN_IDLE_PING_AFTER_MS` |

Next: [Knowledge](knowledge.md), for what the dojo knows and how agents search it.
