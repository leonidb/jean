# Messaging

Every agent in a dojo has a mailbox on the dojo's server. A message, a task change or a reminder addressed to an agent lands there and stays until that agent acknowledges it. What reaches the agent's session by itself is only an announcement that mail is waiting, and every answer to a call of its own says in a sentence what each new message is about. The agent fetches the mail in full, decides what to do with it, and acknowledges it with a code it could only get by reading it. Until it does, the server keeps announcing.

Which of this the code enforces, which the agents' skills instruct, and what is left to the agents' judgment is the subject of [Guarantees, soft instructions and flexibility](guarantees.md).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="diagrams/message-flow-dark.png">
  <img alt="A sender, an agent or the human, sends a message to a mailbox on the Jean server. The server announces to the recipient only how many messages are waiting, and whether a human is among their senders. The recipient fetches the messages, each with a code, and acknowledges each by id and code. A message stays pending for each recipient until that one acknowledges it, and until then it is announced again and again. Without a fetch there is no code to acknowledge with." src="diagrams/message-flow-light.png">
</picture>

## Design principles

- **Nothing waits on an agent reporting its own state.** No hook tells the server that an agent finished or went idle. Mail stays pending until it is acknowledged, and an agent that stopped without a word is still announced to, so one missed signal can't strand a message.
- **Announce, don't deliver.** An announcement carries a count, and an answer to the agent's own call adds Jean's sentence about each new message. What somebody wrote comes only when the agent fetches it, so mail never lands in the middle of a step as a wall of text.
- **An agent reads messages, not events.** Each event becomes one message that says in plain words what happened.
- **One entry per recipient.** A message to several agents is pending separately for each, and one agent's acknowledgement never clears another's.
- **Read before clear.** Acknowledging takes a code that only a full read returns.
- **Priority decides interruption.** Mail from the human is announced at once; mail between agents doesn't interrupt an agent that is making calls to the server.
- **Everything that has to last is an event.** What agents write and what they acknowledge is appended to the dojo's one event log, and every mailbox is computed from it, so mail survives restarts and every clearing can be traced to the agent that made it.

## The mailbox

An event addressed to agents is **mail**: its recipients are decided when it is created, and it is pending for each of them until that recipient acknowledges it. An event addressed to nobody, such as an acknowledgement or a memory, is history: it stays in the log, and nobody has to act on it. Mail is never addressed to its author.

| Event | Recipients |
|---|---|
| A message the sensei sends to an agent (`send`) | that agent |
| A worker's message | the sensei |
| A message from the human, through a chat bridge | the sensei |
| A task created, assigned, changed or commented on | the task's subscribers, the sensei among them, minus the author (see [Who hears about a task](tasks.md#who-hears-about-a-task)) |
| The [daily list](tasks.md#the-daily-list) of tasks | the sensei |
| The time a [waiting task](tasks.md#waiting) was given has come | the sensei |
| An agent subscribed to a task by the sensei | that agent |
| The check on a quiet task, the idle ping | the agent checked |
| An agent connecting or disconnecting | the sensei |
| The sensei connecting | the sensei, as a greeting that says where to look: the open tasks, and what happened last |
| A report on a worker that has gone quiet with a task | the sensei |
| The librarian's report on a wiki update | the sensei |
| A trigger firing | the agent it targets |

Mail waits for an agent that is down, and is announced when it connects again.

## What a message says

An agent acts with a tool, and the dojo tells it something with a message. The log holds events, the same for everybody. A message is made from one event each time it is shown to an agent, and isn't stored. So an agent doesn't have to know which kinds of events there are.

**One event, one message, and it says what happened**: what, by whom and when. When a task got another owner or its time came, it also names the status, and when the status changed, the owner, each as it was at that moment. It never says how things stand now: that is the answer of `get_task` and `list_tasks`. So a message reads the same whenever it is opened and whatever else is unread. And it doesn't guess: Jean knows what was recorded and who was connected, not whether an agent is working.

```
{"id": 412, "time": "2026-03-04T10:42:15.120Z", "taskId": 12, "code": "q7m2x9k4ra1v",
 "text": "builder handed task 12 back to you: \"Faster login page\". Status: in progress.",
 "quote": "The form shows in 0.6 seconds, and the tests pass. The task can be closed."}
```

- **`text`** is Jean's sentence. Names in it are exact, so the sensei can answer to them with `send`. It can add what to do, such as "Load task 12 and start." A sentence that asks something or says what to do names the task by its number, never only "it". A task's title is the one it has when the message is read, since that is how the reader finds the task.
- **`quote`** holds somebody else's words, unchanged: a message, a comment, a worker's note, the prompt of a trigger. They are never part of the text, so nobody's words can pass for Jean's.
- **`time`** is when it happened, or when the human sent it. `files` lists the files that came with it.

| What happened | What the reader sees |
|---|---|
| A worker wrote to the sensei | builder wrote, about task 12: "Faster login page". |
| The human wrote to the sensei | The human wrote, through chat. Answer there, with `send`. |
| Someone commented on a task | architect commented on task 12: "Faster login page". |
| A worker with a task went quiet | Are you still working on task 12, "Faster login page"? It was in progress with you, and you made no call to Jean for 30 minutes. If you are still working, acknowledge this message and go on. If you are waiting for an answer, send your question again. If the task is finished or you can't go on with it, hand task 12 back to the sensei with `hand_back`. |
| Nothing happened to some tasks for a day | 2 open tasks had no change and no comment for a day: 12 "Faster login page", 15 "Dark mode". `list_tasks` shows how they stand. |
| An agent disconnected | builder disconnected. |

[Who hears about a task](tasks.md#who-hears-about-a-task) has the messages about its owner and status.

The events themselves can still be looked up in the log.

## Reading the mailbox

An agent reads its own mailbox with the `inbox` tool, in two views:

- **`summary`**, the default: one line per message, with its id, sender, age and how it starts. That is enough to decide what matters now, and not enough to acknowledge anything.
- **`full`**: the whole messages, each with its ack code. With `ids` from the summary, only those. Ids that aren't in the mailbox come back in `missing`.

Reading never clears anything, and both views answer as of the moment they are asked. An answer never stops in the middle of a message. It holds as many whole ones as fit and says how many more there are. Mail from the human comes first, then the rest, and the oldest first within each:

```
{"messages": [{"id": 412, …, "code": "q7m2x9k4ra1v", …}, {"id": 415, …, "code": "3hc8wd0n5tpe", …}], "more": 3}
```

## Acknowledging with a code

`ack` takes the messages to clear, each with its id and its code, as `full` returned them:

```
ack(messages=[{id: 412, code: "q7m2x9k4ra1v"}, {id: 415, code: "3hc8wd0n5tpe"}])
```

The code is computed from the full content of the event behind the message, and only `full` returns it. An id is visible in any summary, but a code is not, so an agent can't acknowledge a message it hasn't fetched. Codes replaced acknowledging "everything up to id N", which let an agent clear mail it had never read.

A message clears only when its code matches and the caller is one of its recipients. The right ones of a call count whatever the others are, and the answer names each id that didn't clear. With 412 right, a wrong code for 415, and 398 acknowledged an hour ago:

```
{"cleared": 1, "remaining": 1, "notCleared": [{"id": 415, "why": "wrong code"}, {"id": 398, "why": "not in your mailbox"}]}
```

A message with a wrong code is still waiting, and `full` gives its code. One that isn't in the mailbox needs nothing more: it was acknowledged before, or was never this agent's.

The acknowledgement goes into the log with the agent that made it and how each message had reached that agent: by announcement, on the inbox line, or by a fetch.

Acknowledging is the only way mail clears. Being announced to, reading or replying leaves it pending. The code shows that a message passed through the agent's context, not that the agent attended to it.

## Announcements

An announcement tells an agent how many messages are waiting and whether the human is among their senders:

```
3 messages pending, at least one from the human. Read with the inbox tool; acking is what clears them.
```

- **Human mail is announced at once**, when it arrives.
- **Mail from agents is announced at once if the recipient has made no call to the server for a minute**, and otherwise as soon as it has been quiet that long. Any call counts: sending, reading or acknowledging. An agent in the middle of an exchange isn't interrupted, and a burst of messages gets one announcement. The minute is the default quiet wait.
- **Repeats.** While anything stays unacknowledged, the announcement comes again after 2, 5 and 10 minutes, and then every 10 minutes for as long as it takes. The repeats never stop while mail is pending, so a missed announcement is followed by another.
- **The agent's own activity starts the clock over.** An agent that acts is not being ignored, so the next announcement waits for it to go quiet again.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="diagrams/announcement-ladder-dark.png">
  <img alt="Two timelines over forty minutes. Mail from an agent is first announced after the quiet wait since the recipient's last call; mail from a human is announced at once. Both then repeat after 2, 5 and 10 minutes, and every 10 minutes after that, until the agent acknowledges. The agent's own activity starts the clock over. Mail for an agent that is down waits and is announced when it connects again." src="diagrams/announcement-ladder-light.png">
</picture>

Nothing here asks whether an agent is busy or has stopped: both are announced to the same way. What is promised is the repetition, not that any one announcement turns into a turn. What an agent received, and when, can be [looked up later](event-log.md#what-an-agent-received).

### The inbox line

While an agent has unacknowledged mail, every answer to its calls to the server ends with an inbox line, whatever the call and also if it was refused. A message that is new to the agent comes with its text, and after that only the number is left:

```
[inbox] 3 messages pending, 1 from the human. New:
- The human wrote, through chat.
- The time set for task 12 has come: "Faster login page". Status: waiting for something outside.
Read them with the inbox tool when you finish the current step; acking is what clears them.
```

So an agent that is busy with calls to the server learns about new mail with the next one, and an agent that makes none from the announcement. Somebody else's words and the ack code come only with `full`, so the line clears nothing. New texts that don't fit come with the next answer. Seeing the line counts as being told: the current announcement is discharged, and the repeats go on only if the mail stays unacknowledged.

### Human mail comes first

Mail is **blocking** when its sender is the human. It is announced at once, even to an agent in the middle of a step, the announcement says that it is there, and both views of the mailbox show it before everything else. A person who asks something usually wants the answer soon, and the agent should know that the human wrote before it opens anything.

The human usually writes through a **chat bridge**: each dojo can have its own Telegram bot (or Slack app), registered as an agent with the `user` role. What the human writes to it lands in the sensei's mailbox as blocking mail, and what the sensei sends to the human goes back to the chat, in Telegram with files.

## Sending and commenting

- **`send`** carries a message. The sensei names whom it is for: an agent, the human's chat, or another dojo. A worker's always goes to the sensei, so its tool has no recipient to choose: a question, an interim result, an answer. It is found with a task only if the sender names the task. A message changes nothing about a task, neither who has it nor its status ([How a task changes hands](tasks.md#how-a-task-changes-hands)). When the sensei writes to a worker about a task, the answer says who has it.
- **`comment`** records a durable note on a task: a finding, a decision, a phase completed. It goes to the task's subscribers, the sensei among them, so it needs no message beside it, and the answer says who they are. It is what the sensei, later workers and the librarian read when they load the task.
- **`hand_back`** is how a worker gives its task back to the sensei when it is finished, or when an answer alone wouldn't get it further. Its note is the worker's report and reaches the sensei's mailbox, so it needs no message beside it either.

Each of them is a call to the server and gets its answer. A comment on a task that doesn't exist is refused, not lost.

The sensei doesn't see a worker's session, so what it should know has to be sent, commented or handed back. There is no rule for how a turn ends: a worker with nothing to tell the sensei sends nothing, and one that goes quiet with a task in progress is [asked about it](tasks.md#when-a-task-goes-quiet).

## Left to the agents

When to stop and read is the agent's call: an announcement says how much is waiting, the inbox line what is new, and the summary is enough to decide whether any of it matters now. The skills tell an agent to finish its current step first, to start from the summary when many messages are waiting and fetch those it is about to handle, and to acknowledge a message once it has decided what to do with it, even when the decision is to hold it. What to do with a message, and whom to ask, is the agent's own judgment.

## Defaults

| Setting | Default | Environment variable |
|---|---|---|
| Quiet wait before mail from agents is first announced | 1 minute | `JEAN_NUDGE_INTERVAL_MS` |
| Repeats while mail stays unacknowledged; the last one repeats | 2, 5, 10 minutes | `JEAN_NUDGE_BACKOFF_MS` (comma-separated) |

The repeats must not shrink: each one is at least as long as the one before.

Next: [Tasks](tasks.md), for what a task is, who owns it, and what happens when it goes quiet.
