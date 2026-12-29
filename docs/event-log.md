# The event log

Everything that happens in a dojo is appended to `.jean/history.jsonl`, one event per line, and the board, the mailboxes and each task's history are computed from it. What that guarantees is in [Guarantees](guarantees.md#the-event-log). This page is about the format of the events: how it changes, and how older events are read.

## The format number

Every event carries `format`, one number for the format of all events. An event without one is format 1. The number goes up only when older events need translating, or when an older Jean would misread the new ones.

The current format is **2**.

An event's `id` gives the order, and its `ts` the time. A field that holds a time has the same form everywhere, in an answer or a message too: UTC with milliseconds, such as `2026-03-04T10:42:15.120Z`.

Format 1 is everything before the number existed. What changed in format 2:

- **`task-handed` is new**: who got a task, if anybody, who had it, and a note. It alone sets the owner, and `task-created` no longer names a `queue`. The status `assigned` is gone, since the owner says it.
- **`task-status` is every change of a status or a park.** Changing whom a waiting task waits for, its note or its time goes from `waiting` to `waiting`. The three are called `waitingFor`, `waitingNote` and `waitingUntil`, and were `blockedOn`, `blockedNote` and `resumeAt`. `task-blocked` and `task-reverted` are no longer written.
- **`task-updated` is what the task says**: its title, description or playbook.
- **`task-due` is new**: the time that a waiting task was given has come.
- **Only `task-subscribed` and `task-unsubscribed` change who is subscribed** to a task.
- **`send` is every message**, whoever writes it and whoever it is for. `reply` is no longer written.
- **`task-reminder` is one list a day**, with the numbers of the tasks on it. It, a check and a report on an agent hold only facts, no text.
- **`worker-status` is every report on a worker.** `agent-down` is no longer written.
- **`nudge` is no longer written.** What an agent received is in [a file of its own](#what-an-agent-received).
- **A `memory` no longer has a `scope`.** Nothing reads the one in an older event.
- **A task's number is a number**, in `taskId` and `taskIds`, and its stream is `task-12`. It was text, and below 100 it had zeros in front, such as "012".
- **A time has one form.** `sentAt` was a number of milliseconds, and the time of a waiting task and the `at` of a trigger stood as somebody had given them, with any offset or none.

How older events are read:

| Format 1 | Is read as |
|---|---|
| `task-updated` that names an agent | `task-handed`, without the previous agent, which it doesn't say |
| `blockedOn`, `blockedNote`, `resumeAt` | `waitingFor`, `waitingNote`, `waitingUntil` |
| `task-blocked` | `task-status` from `waiting` to `waiting` |
| `task-reverted` | `task-status` from the one status to the other |
| `reply` | `send` without a recipient, which means the sensei |
| `agent-down` | `worker-status` |
| a task that was `assigned` | a task in `todo` |
| `task-created` whose queue names an agent | the same, and that agent is the owner. It and a new agent still subscribe by themselves, as they did then |
| a reminder, a check or a report | the same. Nothing reads the sentence it held, so one that is still unread says only what kind it is |
| a task's number as text, in any event | the number, and the stream `task-012` as `task-12` |
| a time in another form | the same moment in UTC. One without an offset is in this machine's time zone, as it was read then. Text that is no time is left out |

## What an agent received

From the event log and `.jean/activity.jsonl` next to it, the exact sequence of what happened and what each agent received can be reproduced. What it reacted to can't. The file has one JSON object per line, of three kinds:

```
{"time": "2026-03-04T10:42:20.113Z", "after": 415, "kind": "announced", "agent": "builder", "ids": [412, 415]}
{"time": "2026-03-04T10:42:31.870Z", "after": 416, "kind": "answered", "agent": "builder", "call": "GET /tasks/12", "result": 200, "ids": [416]}
{"time": "2026-03-04T10:43:02.006Z", "after": 418, "kind": "answered", "agent": "builder", "call": "POST /commands/comment", "result": 200, "wrote": [418]}
{"time": "2026-03-04T10:43:40.318Z", "after": 418, "kind": "answered", "agent": "builder", "call": "POST /commands/comment", "result": 404, "fields": {"taskId": 21}, "error": "There is no task 21."}
{"time": "2026-03-04T11:15:44.521Z", "after": 431, "kind": "started", "version": "1.4.0"}
```

- **`announced`**: the agent's session took an announcement about the messages in `ids`.
- **`answered`**: an answer to a call of the agent, with the HTTP status as `result`. `wrote` are the events that the call wrote, and `ids` the messages whose text came with the answer. A command that wrote nothing, such as a refused one, has its `fields` here. If the call went wrong, `error` is the reason, in the words the agent got.
- **`started`**: Jean's server started, in this version.

**`after` is the last event in the state that the line's announcement or answer was made from**: Jean had taken in every event up to it, and none after it. So a line comes after that event and before the next one, and lines with the same number stand in their order. The time doesn't give the order, since several things can happen in one millisecond.

Apart from the reason for an error, no line holds the text of a message or an answer: that follows from the call and the events before it. What comes from outside the two files can't be reproduced, such as the wiki, whether another dojo can be reached, or what the agent's session says by itself. Nor do they show which of two sessions with the same name made a call, a call without a name, such as one from the terminal, or what was handed over just before a crash.

Jean only writes this file. Nothing is computed from it, and if it is deleted or a line can't be written, nothing else changes. It is kept as long as the event log, and goes along when the dojo moves to another machine.

## A line cut short

One event is one line. If a crash cuts the end of the file, the server removes the unfinished line when it starts. Nobody had been told of it.

An operation that takes two events writes them one after the other, in an order in which a stop in between does no harm ([Operations](tasks.md#operations)).

## Reading older events

Events in the log are never changed. They are translated as the log is read, in one place in front of everything else, so everything that reads the log through Jean, `/history` too, shows the current names. The one exception is the old status `assigned`: a task's history shows it as it was written, while the board shows `todo`. Only the file itself holds all the older names and forms: a script that reads the file has to know both.

The translation turns each older event into one current event and fills in only what that event says. The event keeps its number, so a rule that changed with the format can still tell which one applies. The board, who gets which event, and what is still unread are the same before and after, with two exceptions. A task that was in an agent's queue and not yet started now shows that agent as its owner. And a comment that named task 012 as "12" used to reach nobody: it is now on the task, and unread.

Two things an agent can notice. If it read an event before an update and acknowledges it afterwards, the code may no longer fit: the event stays pending, and reading it again gives the new code. And after the update to format 2, the sensei gets a message for each waiting task whose time has already passed, all at once.

## A log from a newer Jean

If the log holds a higher number than the installed Jean knows, the server doesn't start, and says that the log was written by a newer Jean and that updating Jean is the way out. It would otherwise misread the board and go on writing by it. That also covers a dojo imported from a machine with a newer Jean. What only reads the log shows what it can and says the same.

So once a newer Jean has written events in a new format, there is no way back to an older one. Versions from before format 2 don't check the number: they start, miss whatever has happened since to tasks 1 to 99, show the wrong agent for others that have changed hands, and don't deliver those changes.

## Changing the format

1. Before changing an event, check that the older ones can still be translated.
2. Raise the number, extend the translation, and add the change and its translation above.
3. Add unit tests on made-up events, for every older form the new format translates. Real logs never go into the repository or its tests.
4. Then check by hand, on the dojos you have: replay their logs with the old and the new reading. The board, the recipients and the unread mail have to be the same.
