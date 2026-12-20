# Guarantees, soft instructions and flexibility

The agents in a dojo are language models. They follow instructions well but not always, they lose a turn now and then, and they are expected to keep getting better with new models. Jean is designed around that: every behaviour it relies on sits at one of three levels.

- **Guarantees** are enforced by the code, whatever an agent does or forgets to do.
- **Soft instructions** are text in an agent's skills or in a playbook. Agents follow them as a rule, and the system is designed on the expectation that they do; but nothing enforces them.
- **Flexibility** is everything else: what is left to the agents' judgment.

The guarantees are deliberately few and low-level, for two reasons. Jean runs very different projects, from coding to a personal assistant, so the code guarantees that nothing is lost or forgotten but imposes no particular flow of work; flows belong to skills and [playbooks](playbooks.md). And as agents get better, rules stricter than they need to be would only hold them back.

A behaviour goes into code when its failure would be silent and the code can check it: a message nobody read, a task nobody is asked about. It goes into a skill when it is a good default that an agent may need to weigh against the situation. It is left open when the right answer depends on the project or the moment. And no guarantee depends on an agent reporting its own state: the case the code must survive is the signal that never came.

## The event log

Everything that happens in a dojo, every message, acknowledgement, task change and memory, is appended to one event log. Nothing in it is edited or deleted, and every piece of state, the board, each agent's mailbox and each task's history, is computed from it. So a restart loses nothing, any state can be rebuilt by replaying the log, and every clearing and every change names the agent that made it. What agents do between their calls to the server (editing files, running commands) is not in the log, and nothing relies on it being there. See [operations on a task](tasks.md#operations) for task changes as events, and [Knowledge](knowledge.md) for the log as the dojo's memory.

## Messages

A message stays pending for each of its recipients until that recipient acknowledges it, and acknowledging takes a code that only a full read of the message returns. While anything is pending the server keeps announcing it, at once for mail from the human and after a quiet moment for mail between agents, then again at growing intervals with no end; mail for an agent that is down waits until it connects. Those are guarantees. That an agent finishes its current step before reading, starts from a summary when much is waiting, and acknowledges a message once it has decided what to do with it are soft instructions. When to stop and read, and what to do with what it read, is the agent's call. See [Messaging](messaging.md), from [acknowledging with a code](messaging.md#acknowledging-with-a-code) to [announcements](messaging.md#announcements).

## Tasks

A parked task must name whom it waits on, the sensei, the human or something outside, and the code refuses a park that doesn't. Every parked task reminds the sensei on its blocker's clock; a worker that goes quiet holding a task in progress, with no mail waiting, is asked about it after 30 minutes, and the sensei hears if it doesn't answer; and only the sensei closes a task. Those are guarantees. That a worker gets its task parked as soon as it is blocked, that the sensei passes reminders on to the human but holds them overnight, and that it snoozes a task only to a date the human named are soft instructions. Whom a task waits on, what the park note says, and when to bother the human are judgment. See [Tasks](tasks.md), in particular [parking](tasks.md#parking), [the escalation path](tasks.md#the-escalation-path) and [when a task goes quiet](tasks.md#when-a-task-goes-quiet).

## Knowledge

The librarian is the only writer of the wiki, and the code denies every other role the right to edit it. A memory is searchable the moment it is recorded, and an empty search across every source is definitive: nothing the search covers contains the terms. Those are guarantees. That an agent searches before it starts work, and memorizes what will matter beyond the current task, are soft instructions. What is worth memorizing, and how the librarian files and phrases it, are judgment. See [Knowledge](knowledge.md) and [The wiki](wiki.md).

## What is not promised

- **That an acknowledged message was attended to.** The code shows that a message passed through the agent's context; nothing can show that the agent took it in.
- **That any one announcement becomes a turn.** A session can miss any single announcement. What is promised is the repetition.
- **More than one machine and one human.** A dojo runs on one machine, for one person, with agents that person launched. Nothing defends against a hostile participant, and delivery to other dojos and to a chat bridge is outside these guarantees.
- **Supervision of the sensei.** The sensei supervises the workers; the human watches the sensei.
