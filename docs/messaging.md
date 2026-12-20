# Messaging

Every agent in a dojo has a mailbox on the dojo's server. A message, a task change or a reminder addressed to an agent lands there and stays until that agent acknowledges it. What reaches the agent's session is only an announcement that mail is waiting: the agent pulls the mail, decides what to do with it, and acknowledges it with a code it could only get by reading it. Until it does, the server keeps announcing.

Which of this the code enforces, which the agents' skills instruct, and what is left to the agents' judgment is the subject of [Guarantees, soft instructions and flexibility](guarantees.md).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="diagrams/message-flow-dark.png">
  <img alt="A sender, an agent or the human, sends a message to a mailbox on the Jean server. The server announces to the recipient only how many messages are waiting, and whether a human is among their senders. The recipient fetches the messages, each with a code, and acknowledges each by id and code. A message stays pending for each recipient until that one acknowledges it, and until then it is announced again and again. Without a fetch there is no code to acknowledge with." src="diagrams/message-flow-light.png">
</picture>

## Design principles

- **Nothing waits on an agent reporting its own state.** No hook tells the server that an agent finished or went idle. Mail stays pending until it is acknowledged, and an agent that stopped without a word is still announced to, so one missed signal can't strand a message.
- **Announce, don't deliver.** An announcement carries a count, never content. The agent decides when to read, so mail never lands in the middle of a step as a wall of text.
- **One entry per recipient.** A message to several agents is pending separately for each, and one agent's acknowledgement never clears another's.
- **Read before clear.** Acknowledging takes a code that only a full read returns.
- **Priority decides interruption.** Mail from the human is announced at once; mail between agents waits for a quiet moment.
- **Everything is an event.** Messages, acknowledgements and announcements are appended to the dojo's one event log, and every mailbox is computed from it, so mail survives restarts and every clearing can be traced to the agent that made it.

## The mailbox

An event addressed to agents is **mail**: its recipients are decided when it is created, and it is pending for each of them until that recipient acknowledges it. An event addressed to nobody, such as an acknowledgement or a memory, is history: it stays in the log, and nobody has to act on it. Mail is never addressed to its author.

| Event | Recipients |
|---|---|
| A message the sensei sends to an agent (`send`) | that agent |
| A worker's `reply` | the sensei |
| A message from the human, through a chat bridge | the sensei |
| A task created, changed or commented on | the task's subscribers, minus the author (see [Who hears about a task](tasks.md#who-hears-about-a-task)) |
| A reminder about a parked task | the sensei |
| The 30-minute check, the idle ping | the agent checked |
| A report that an agent is up but stuck, down, or back | the sensei |
| A trigger firing | the agent it targets |

Mail waits for an agent that is down, and is announced when it connects again.

## Reading the mailbox

An agent reads its own mailbox with the `inbox` tool, in four views from cheapest to fullest:

- **`counts`**: how many events wait, split into **blocking** (a human is waiting) and **queued** (everything else).
- **`summary`**, the default: one line per event, with its id, sender, age and the first line of its payload. That is enough to decide what matters now, and not enough to acknowledge anything.
- **`grouped`**: the same lines grouped, blocking mail by sender and queued mail by type.
- **`fetch`**: the full events, each with its ack code. A fetch can be narrowed by one selector: `ids` from a summary, `from` for one blocking sender, or `type` for one queued type.

Reading never clears anything, and every view answers as of the moment it is asked. A fetch returns each event whole, with its code:

```
{"events": [{"id": 412, "type": "send", "ts": "2026-03-04T10:42:15Z", "taskId": "12",
  "agent": "builder", "data": {"agent": "builder", "from": "sensei", "text": "New task 12: …"},
  "stream": "task-12", "deliveredVia": "wake", "code": "q7m2x9k4ra1v"}]}
```

`data` is the event's payload, `stream` the task or system thread it belongs to, and `deliveredVia` how the event first reached the agent: by announcement (`wake`), on the inbox line (`piggyback`) or by this fetch (`fetch`).

## Acknowledging with a code

`ack` takes pairs of event id and code, as `fetch` returned them:

```
ack(pairs=[{id: 412, code: "q7m2x9k4ra1v"}, {id: 415, code: "3hc8wd0n5tpe"}])
```

The code is computed from the event's full content, and only `fetch` returns it. An id is visible in any summary, but a code is not, so an agent can't acknowledge a message it hasn't fetched. Codes replaced acknowledging "everything up to id N", which let an agent clear mail it had never read.

A pair clears only when its code matches and the caller is one of the event's recipients. The acknowledgement goes into the log with the agent that made it and how each event had reached that agent: by announcement, on the inbox line, or by a fetch.

Acknowledging is the only way mail clears. Being announced to, reading or replying leaves it pending. The code shows that a message passed through the agent's context, not that the agent attended to it.

## Announcements

An announcement tells an agent how many events are waiting and whether a human is among their senders:

```
3 events pending — someone is waiting on you. Read with the inbox tool; acking is what clears them.
```

- **Human mail is announced at once**, when it arrives.
- **Mail from agents waits for a quiet moment.** It is first announced once the recipient has made no call to the server for the quiet wait, two minutes by default. Any call counts: sending, reading or acknowledging. An agent in the middle of an exchange isn't interrupted, and a burst of messages gets one announcement. An agent that has been quiet that long already is told at once.
- **Repeats.** While anything stays unacknowledged, the announcement comes again after 2, 5 and 10 minutes, and then every 10 minutes for as long as it takes. The repeats never stop while mail is pending, so a missed announcement is followed by another.
- **The agent's own activity starts the clock over.** An agent that acts is not being ignored, so the next announcement waits for it to go quiet again.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="diagrams/announcement-ladder-dark.png">
  <img alt="Two timelines over forty minutes. Mail from an agent is first announced after the quiet wait since the recipient's last call; mail from a human is announced at once. Both then repeat after 2, 5 and 10 minutes, and every 10 minutes after that, until the agent acknowledges. The agent's own activity starts the clock over. Mail for an agent that is down waits and is announced when it connects again." src="diagrams/announcement-ladder-light.png">
</picture>

Nothing here asks whether an agent is busy or has stopped: both are announced to the same way. What is promised is the repetition, not that any one announcement turns into a turn.

### The inbox line

While an agent has unacknowledged mail, every response to its calls to the server ends with an inbox line:

```
[inbox] 1 blocking (chat, 40s) | 2 queued (oldest 3m) — not acked; review when you finish the current step.
```

An agent busy calling the server learns about its mail without an announcement. Seeing the line counts as being told: the current announcement is discharged, and the repeats go on only if the mail stays unacknowledged.

### Human mail comes first

Mail is **blocking** when its sender is the human, and **queued** otherwise. Blocking mail is announced at once, even to an agent in the middle of a step, the announcement says that someone is waiting, and every view sets blocking mail apart, by sender. A person who asks something usually wants the answer soon, and the agent should know a human is waiting before it opens anything.

The human usually writes through a **chat bridge**: each dojo can have its own Telegram bot (or Slack app), registered as an agent with the `user` role. What the human writes to it lands in the sensei's mailbox as blocking mail, and what the sensei sends to the human goes back to the chat, files included.

## Replying and commenting

- **`reply`** is how a worker talks to the sensei: results, questions, "still working", "blocked". It goes to the sensei's mailbox, and it carries the task of the message being answered unless the worker names another.
- **`comment`** records a durable note on a task: a finding, a decision, a phase completed. It goes to the task's subscribers, and it is what the sensei, later workers and the librarian read when they load the task.
- **`send`** is how the sensei reaches a named agent, and how it dispatches work.

A worker's session output is invisible to the sensei. A worker that finishes or stops without a `reply` looks to the sensei as if nothing happened, so the worker's skill tells it to end every turn with one.

## Left to the agents

When to stop and read is the agent's call: an announcement says how much is waiting, and the summary is enough to decide whether any of it matters now. The skills tell an agent to finish its current step first, to start from the summary when many events are waiting and fetch the group it is about to handle, and to acknowledge an event once it has decided what to do with it, even when the decision is to hold it. What to do with a message, and whom to ask, is the agent's own judgment.

## Defaults

| Setting | Default | Environment variable |
|---|---|---|
| Quiet wait before mail from agents is first announced | 2 minutes | `JEAN_NUDGE_INTERVAL_MS` |
| Repeats while mail stays unacknowledged; the last one repeats | 2, 5, 10 minutes | `JEAN_NUDGE_BACKOFF_MS` (comma-separated) |

The repeats must not shrink: each one is at least as long as the one before.

Next: [Tasks](tasks.md), for what a task is, who holds it, and what happens when it goes quiet.
