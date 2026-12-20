# History: how we got here

The docs at the top of [docs/](../README.md) describe Jean as it works now. This folder keeps the earlier designs, by stage and unchanged apart from a banner at the top of each, because they show what was tried, what didn't work, and why the current design looks the way it does.

## 1. The initial design (March to August 2026)

[1-initial-design/](1-initial-design/)

Jean started from one validated finding: a Claude Code session can be woken by a channel, an MCP server that pushes messages into it. On that the first design built a sensei that is itself a Claude Code session, workers in their own worktrees, and a deterministic server between them with an event-sourced task board. Triggers, playbooks, a chat bridge (Slack, then Telegram) and the wiki with its nightly librarian followed through spring and summer.

Coordination was passive. A Claude Code hook told the server when an agent ended its turn, the server passed that to the sensei, and the sensei checked in with the agent. Pending events were first one queue for the sensei and later a mailbox per agent, cleared by acknowledgement.

What didn't hold up:

- **The idle signal.** When the hook's signal didn't arrive, whatever the reason, nothing else noticed: an agent would stop and stay stopped until someone looked.
- **Shared acknowledgement.** An event that reached two mailboxes had one acknowledgement between them, so the first agent to acknowledge it cleared it for the other.
- **Clearing without reading.** Agents with several events waiting sometimes acknowledged all of them to clear the queue, including ones they hadn't read.
- **Checking the wrong agents.** Supervision probed every silent agent, including busy ones with mail already waiting.

| Doc | What it was |
|---|---|
| [design.md](1-initial-design/design.md) | The original overview and the core ideas |
| [concepts.md](1-initial-design/concepts.md) | Architecture, components and communication |
| [milestone-2.md](1-initial-design/milestone-2.md) | The board, the event queue and the idle nudge |
| [roadmap.md](1-initial-design/roadmap.md) | Milestones from April to August |
| [llm-wiki-design.md](1-initial-design/llm-wiki-design.md) | The first design of the wiki and the librarian |
| [research.md](1-initial-design/research.md) | Findings on channels and CLI flags, and the reference code |

## 2. The core redesign (August 2026)

[2-core-redesign/](2-core-redesign/README.md)

The redesign started by writing down what the system must guarantee, and then rebuilt the core against it: decisions as pure domain modules, each with a contract written by a different hand from its implementation, behind a thin adapter that does the I/O. Messages and tasks became defined protocols, with a mailbox entry per recipient, acknowledgement by a code, repeating announcements, parks that name a blocker, and checks on quiet work. The hooks went: nothing waits on an agent reporting its own state. The design decisions are summarized in [decisions.md](../decisions.md#25-the-core-redesign-august-2026).

## Since

The current docs describe the system that came out of the redesign: [Guarantees, soft instructions and flexibility](../guarantees.md), [Messaging](../messaging.md), [Tasks](../tasks.md), [Knowledge](../knowledge.md) and [The wiki](../wiki.md).
