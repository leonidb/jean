# Tasks

The sensei hands out work as tasks. A task holds both the state of a piece of work (its status, who has it, and whom it waits on) and the record of how it was done: its comments, messages and status changes, which the librarian later distills into the [wiki](wiki.md). Messages reach agents through the mailbox described in [Messaging](messaging.md); tasks add the other half of the guarantee, that work isn't forgotten. An agent that goes quiet with a task in progress is asked about it, and once a day the sensei gets a list of the tasks that nothing has happened to.

Which of this the code enforces, which the agents' skills instruct, and what is left to the agents' judgment is the subject of [Guarantees, soft instructions and flexibility](guarantees.md).

## Design principles

- **A task has one owner at a time, or none.** The owner is the agent the task is with, a worker or the sensei. In progress means that the owner is working on it; in every other status the sensei looks after it. A parked task also names whom it waits on, and the code refuses a park that doesn't.
- **Owner and status are separate.** Assigning a task never changes its status, and a change of status never changes the owner.
- **Nothing waits on an agent reporting its own state.** An agent that goes quiet with a task in progress is asked about it, and the sensei hears if a worker doesn't answer. No signal from the agent is needed for either.
- **Reminders go to the sensei:** one list a day, and a message when the time set for a waiting task comes. Whether and when the human hears about one of them is the sensei's call.
- **Escalation is explicit.** A question goes up only as far as it needs to, and the board always shows which level a task is on.
- **The board stays in one hand.** The sensei moves tasks through their statuses and closes them. A worker can change one thing about a task: hand its own back, which makes the sensei the owner.
- **Everything is an event.** Every change to a task is an event in the dojo's log, and the board is computed from them. Creating a task, assigning it and changing its status are separate operations with separate events.
- **Only the sensei changes a status.** It names the current one each time, and if that's wrong, nothing changes.

## Status and owner

A task has a title, a description, an optional playbook, an owner, and a status:

| | Status | Can go to |
|---|---|---|
| Open | `todo`, `in-progress`, `waiting` | any other status |
| Closed | `done`, `cancelled` | `todo` or `in-progress`: it can only be opened again |

Two of them need something: `in-progress` an owner, and `waiting` whom the task waits for. Only the sensei changes the status, and it names the current one each time. If that's wrong, nothing changes, and the answer says how the task stands: "Task 12 isn't in todo. It is done since 3 November, and builder owns it." So nobody moves a task by an outdated memory of it. There is no undo: a wrong move is corrected by another one.

The sensei creates tasks, assigns them, and changes their status. A worker can change one thing about a task: hand its own back, which makes the sensei the owner. The server refuses a worker every other change, so it can't park a task or close one, not even its own. Commenting isn't a change: every agent can comment on any task.

The **owner** is the agent the task is with, a worker or the sensei, never the human. There is one at a time, or none, and **assigning** a task means setting its owner. The two are separate: assigning never changes the status, and a change of status never changes the owner. In progress means that the owner is working on the task, so it needs one. In every other status the sensei looks after it:

| Status | Owner | Who acts next |
|---|---|---|
| `todo` | the agent it is next for, or nobody if it is for some day | the sensei, who says when to start |
| `in-progress` | the worker it was assigned to, or the sensei, who got it back or took it | the owner |
| `waiting` | whoever had it when it was parked | the sensei, whoever the task waits on |
| `done`, `cancelled` | whoever had it last, if anybody | nobody |

The server refuses `in-progress` for a task without an owner. Only an agent that has connected before can be the owner, since any other name has no mailbox. A task in `todo` can lose its owner again, when it goes back to the backlog; in any other status the server refuses that.

## How a task changes hands

- **The sensei assigns it** by setting its owner, in any status. A task in progress goes on with the new owner at once. In `todo` the agent hears that the task is its next one, not to start yet. The agent that had it before hears who has it now ([Who hears about a task](#who-hears-about-a-task)).
- **The sensei puts it in progress** when its owner is to start. That is a change of status and never changes the owner. Neither does a message, so the sensei can ask one agent about another's task. The agent hears about both by itself; a message is needed only when there is something to add.
- **A worker asks something** with `send` and keeps the task, whether it can go on meanwhile or not. Asking is part of the work ([When there is a question](#when-there-is-a-question)).
- **A worker is finished, or an answer alone wouldn't get it further**: it hands the task back to the sensei with `hand_back` and a note. The note is its report: what it did, and what should happen next, for example that the task can be closed. The status doesn't change: a task in progress stays in progress and is now with the sensei, who closes it, assigns it to the next agent or to the same one again, or takes it higher. Handing back says that the worker's part is over, not that the task is. Assigning and handing back work the same in every status. The server takes a task back only from its owner, and only to the sensei; if the task isn't the worker's, the refusal says who has it.
- **The sensei takes a task** by assigning it to itself.

Two agents working in parallel have two tasks, one each. The code only sees to it that a task has no more than one owner; splitting the work is the sensei's.

## When there is a question

A question doesn't change a task by itself, whoever it is for:

1. **A worker has a question.** It writes it to the sensei and keeps the task, whether it can go on meanwhile or not. The sensei answers it or asks the human. The task stays in progress with the worker.
2. **The answer takes a while,** and nobody can go on without it. Only then the sensei sets the task to `waiting`.

If no answer comes, a worker that has stopped is [asked about the task after 30 quiet minutes](#when-a-task-goes-quiet), and it asks again or hands the task back. The sensei is asked in the same way about a task of its own, after 10. An agent that is busy with other tasks isn't quiet, and there the [daily list](#the-daily-list) catches a forgotten question.

## Waiting

A task that nobody in the dojo can move is **parked**: set to `waiting`, with these fields:

- **`waitingFor`**, required: `human` or `external`. `external` is something outside the dojo, such as a review or a delivery, which nobody in the dojo can hurry, only check on.
- **`waitingNote`**: what the task waits for, in words.
- **`waitingUntil`**: a time to come back to it, in 20 minutes or in three weeks. When it comes, the sensei gets a message, and the status stays. Until then the task isn't on the [daily list](#the-daily-list).

```
set_task_status(taskId=12, from="in-progress", to="waiting", waitingFor="external", waitingNote="The app store reviews the new version", waitingUntil="2027-01-15T09:00:00+01:00")
```

To change any of these, the sensei parks the task again, from `waiting` to `waiting`. Each park sets exactly what it names: a park without a time doesn't inherit an earlier one. Leaving `waiting` clears all the park fields.

While a task waits, the sensei looks after it, and its owner stays who it was. When it can go on, the sensei passes on what is new as a comment or a message and puts the task back in progress. The task goes on with its owner, unless the sensei first assigns it to another agent or to itself.

The time itself changes nothing: when it comes, the task still waits, and the sensei decides how it goes on. The server checks about once a minute, and after a restart it reports what came in between. If the task goes on before its time, there is no message.

## The escalation path

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="diagrams/escalation-dark.png">
  <img alt="A staircase of four levels: worker, sensei, human, outside. A worker holds a task in progress and escalates to the sensei what it cannot decide, and the sensei escalates to the human what it cannot decide. The human may say the task waits on something outside, such as a review or a reply. With the worker or the sensei, the task is in progress; the sensei parks it on the human or on something outside. Any level can resolve it and send it back down." src="diagrams/escalation-light.png">
</picture>

A task is always on one of four levels: in progress with the worker or with the sensei, or parked on the human or on something outside. A worker escalates to the sensei what it can't decide, the sensei escalates to the human what it can't decide, and the human may say the task now waits on something outside. Any level can resolve it, and the task goes back down to whoever does the work. A question alone doesn't move the task to another level: it stays with the worker that asked. The level says who can decide; the owner is whom the task is with. While a task waits on the human or on something outside, the sensei looks after it.

Moving a parked task between the human and something outside is another park: the sensei sets it from `waiting` to `waiting`, with the new `waitingFor` and a new note, since the old one describes a question that has been answered. The server accepts any such move; telling a real escalation from a ping-pong between levels is the sensei's judgment. Playbooks can add steps of their own before a question reaches the sensei, such as an architect and a builder settling it between them.

## The daily list

Once a day the sensei gets one message that lists the **open tasks that nothing has happened to for a day**, whatever their status and whoever owns them. It holds their numbers and titles. How they stand is what `list_tasks` shows.

"Happened" means one of the task's own events, by anybody: it was created, got another owner, another status or park, was corrected or commented on, or the time it waited for came. A message that names the task doesn't count, since it changes nothing about it.

Two kinds of task are left out:

- **In `todo` without an owner.** It is for some day, and the board shows it.
- **With a time that hasn't come.** It asks nothing of anyone until then. Once the sensei has the message that it came, the task is like any other.

Acknowledging the list means that the sensei has seen it for today. The next one comes a day after the last at the earliest, and not while one is unread, so they never pile up. If no task belongs on it, there is no message.

The list always goes to the sensei, never to the human directly. The sensei's skill tells it to do what is its own to do, and to tell the human in one message what waits for them, at a time that suits them.

## When a task goes quiet

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="diagrams/task-loop-dark.png">
  <img alt="The sensei gives a task, and the worker has it in progress. If the worker has been quiet for 30 minutes, the server asks it whether it is still working on task 12. The worker answers that it is still working, asks its question again, or hands the task back to the sensei. If the worker stays quiet five more minutes, the sensei is told that it made no call for 35 minutes. The worker hands the task back at any time, finished or stuck. It stays in progress, now with the sensei, who closes it, gives it to an agent, or parks it higher, and is asked about it after 10 quiet minutes. Only the sensei closes a task." src="diagrams/task-loop-light.png">
</picture>

The usual path is simple: the sensei assigns a task to a worker and puts it in progress, the worker does it and hands it back, and the sensei closes it. The checks cover the times that path goes quiet. They go by one clock, the time since an agent's last call to the server, whatever the call. It runs only for an agent that owns a task in progress, and starts at the earliest when the newest of them came to it:

| Quiet for | What happens |
|---|---|
| 30 minutes | The worker is asked whether it is still working on the task, and the question names it |
| 5 more minutes | The sensei is told, with the tasks the worker has in progress, and whether its session is connected |

- **The question.** Any call is an answer: the worker goes on, says that it is still working, asks its question again, or hands the task back. It is asked once for each silence, if it is connected.
- **The report.** It comes 5 minutes after a question that got no answer, however long the worker had been quiet before. A worker that isn't connected can't be asked, and is reported after 35 quiet minutes. The report comes once for each silence. The worker's next call ends it, and the sensei hears of that too.
- **An agent that is gone.** The sensei also gets a message whenever an agent disconnects and whenever one connects, whether the agent has a task or not. So for a worker that is gone the report is the second message, and the one that it has connected ends it.
- **After a restart of the server** the clocks start when the sessions connect again. A silence that spans the restart is reported later, but it is reported.
- **The sensei's check.** The sensei is asked about a task in progress that is its own after 10 quiet minutes. It goes on with the task, closes it, assigns it to an agent, or lets it wait. Once it has answered and goes quiet again, it is asked again. Nobody is told if it doesn't answer; the question stays in its mailbox and is announced again like any mail. A sensei that is busy with other things isn't asked, so there only the daily list catches a forgotten task.
- **Idle workers.** A worker with no task in progress or waiting is pinged after a day of silence, once, if it is connected; acknowledging the ping is the answer. A task in `todo` doesn't count, since it isn't the worker's turn yet.

A task that waits, or is back with the sensei, puts no worker on a clock. A worker that waits for an answer keeps its task and stays on the clock, so a question that nobody answered comes up again. The worker's skill tells it to hand the task back when it's finished, or when an answer alone wouldn't get it further. The human watches the sensei.

## Operations

A task is event-sourced: every operation that changes or adds something appends an event to the dojo's log, and the board, each task's history and each mailbox are computed from those events.

| Operation | Tool | Events | Who |
|---|---|---|---|
| Create | `create_task` | `task-subscribed` for the sensei, `task-created` | the sensei |
| Assign, also to itself | `assign_task` with `owner` | `task-subscribed` for the new owner, unless it is subscribed already, and `task-handed` | the sensei |
| Take the owner away, only in `todo` | `assign_task` with `owner: null` | `task-handed` | the sensei |
| Hand back | `hand_back` with `note` | `task-subscribed` for the sensei, unless it is subscribed already, and `task-handed` with the note | the worker that owns the task |
| Change the status, or what a parked task waits for | `set_task_status` with `from` and `to` | `task-status` | the sensei |
| Correct the title, the description or the playbook | `update_task` | `task-updated` | the sensei |
| Comment | `comment` | `task-comment` | any agent |
| Subscribe or unsubscribe an agent | `subscribe_agent`, `unsubscribe_agent` | `task-subscribed`, `task-unsubscribed` | the sensei |
| Look at a task, or list them | `get_task`, `list_tasks` | none | any agent |

Whatever an agent does with a task has a tool of its own. Every tool goes over HTTP and gets a real answer: what was done, or why not and what to do instead. The route is `POST /commands/<name>` with the tool's fields as the body, and `GET /tasks/<id>` and `GET /tasks` for the two that only read. For the rest the sensei has `infra`, the general tool for the HTTP API. A wrong call is refused with the reason, there too, and never gets an answer that looks right: a field that doesn't exist, a value that a field can't have, a task or an agent that nobody knows. So an empty list always means that there is nothing. No tool asks who is calling, since the server knows.

**One lock for changes.** Every change to a task, from reading how it stands to writing its events, is one step under a lock. So two tasks created at the same moment get two numbers, and of two calls that change the same status only the first gets through. Comments and messages take no lock.

Each event records one thing. `task-created` says that the task exists. `task-status` says from which status the task went to which and, if it waits, for whom, the note and the time. `task-handed` says who got the task, if anybody, who had it, and the note. `task-updated` says what was corrected. `task-due`, which the server writes by itself, says that the time a task waited for has come. How events from before this split are read is in [The event log](event-log.md).

An operation with two events writes the subscription first. If the server stops in between, somebody is subscribed too much and nothing else has happened, and repeating the call puts it right.

**`get_task`** returns the task with its owner, everyone who owned it before, its playbook, its subscribers and its comments, among them the notes of workers that handed it back. With `messages` it also returns the messages that name the task. What doesn't fit is never cut off in the middle: the newest comments come whole, with the number of older ones, and `before` gets those. **`list_tasks`** returns one line per task: title, status and since when, owner, whom it waits for and until when, and when something last happened to it. It takes a `status` and an `owner`. Without a status it lists the open tasks, and says that it left out the closed ones. The task where something happened last comes first. If not all fit, the rest is left out from the end, and the answer says how many there are. Old, closed tasks are easier to find with [`search`](knowledge.md#search), which covers every task whatever its status.

## Who hears about a task

Each task has a set of **subscribers**. Whoever is subscribed when something happens to the task hears about it, and nobody else; nobody hears about their own change or comment. Only that the [time of a waiting task](#waiting) has come goes to the sensei alone, since nothing about the task has changed.

- **The sensei** is subscribed to every task from its creation.
- **Whoever gets a task** is subscribed, if it isn't already.
- **The sensei can subscribe any other agent**, for example because a playbook says so. That agent is told, since it wouldn't know the task otherwise.
- **An agent that had the task stays subscribed.** When one agent designs something and another builds it, each hears what the other did. The sensei can unsubscribe an agent if it thinks it's time, for example when that agent gets a different task, but it doesn't have to.

Every change of the list is a `task-subscribed` or a `task-unsubscribed` in the log, and nothing else changes it. The server refuses to unsubscribe the owner, who would otherwise not hear that the task went to someone else. Commenting doesn't subscribe.

What they read is a [message that says what happened](messaging.md#what-a-message-says):

| What happened | Who reads it | What it says |
|---|---|---|
| The sensei assigned the task, not started yet | the new owner | The sensei assigned task 12 to you: "Faster login page". Status: todo. Don't start until task 12 is in progress. |
| The same, while it is in progress | the new owner | The sensei assigned task 12 to you: "Faster login page". Status: in progress. Load task 12 and start. |
| The sensei assigned the task | the previous owner, and anyone else subscribed | The sensei assigned task 12 to architect: "Faster login page". Status: todo. |
| The sensei started it | the owner | The sensei set task 12 from todo to in progress: "Faster login page". Owner: you. Load task 12 and start. |
| | anyone else subscribed | The sensei set task 12 from todo to in progress: "Faster login page". Owner: builder. |
| The sensei parked it | anyone subscribed but the owner | The sensei set task 12 from in progress to waiting for something outside: "Faster login page". Owner: builder. |
| The time set for it came | the sensei | The time set for task 12 has come: "Faster login page". Status: waiting for something outside. |
| The worker handed it back | the sensei | builder handed task 12 back to you: "Faster login page". Status: in progress. |
| The sensei subscribed an agent | that agent | The sensei subscribed you to task 12: "Faster login page". You'll get a message when something happens to task 12. This didn't change its owner. |

The status and the owner in a message are the ones at that moment. How the task stands now, an agent sees when it loads the task with `get_task`.

## Defaults

| Setting | Default | Environment variable |
|---|---|---|
| Quiet time before a worker with a task in progress is asked | 30 minutes | `JEAN_STUCK_AFTER_MS` |
| How much longer until the sensei is told | 5 minutes | `JEAN_PROBE_TIMEOUT_MS` |
| Quiet time before the sensei is asked about its own task | 10 minutes | `JEAN_SENSEI_REMINDER_MS` |
| How long nothing has to happen to a task before it is on the list, and how far the lists are apart | a day | `JEAN_DAILY_REMINDER_MS` |
| Silence before an idle worker is pinged | a day | `JEAN_IDLE_PING_AFTER_MS` |

Next: [Knowledge](knowledge.md), for what the dojo knows and how agents search it.
