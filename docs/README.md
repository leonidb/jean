# Jean docs

## Start

- [Running Jean](running.md): install, and your first session
- [Agents](agents.md): roles, and adding and starting agents
- [CLI reference](cli-reference.md): every command's syntax

## How it works

- [Guarantees, soft instructions and flexibility](guarantees.md): the approach, what the code guarantees, what the skills instruct and what is left to the agents
- [Messaging](messaging.md): mailboxes, acknowledging with a code, announcements, sending and commenting
- [Tasks](tasks.md): statuses, owners and escalation, the daily list, and what happens when a task goes quiet
- [Knowledge](knowledge.md): the kinds of memory a dojo keeps, and one search across them
- [The wiki](wiki.md): memorizing, the nightly librarian, corrections and the weekly sweep
- [Playbooks](playbooks.md): recipes for a kind of task in a given dojo
- [Runtime neutrality](runtime-neutrality.md): why agents aren't assumed to be Claude, and where the boundary sits

## Contributors

- The contracts in [`src/domain/contracts/`](../src/domain/contracts/) are the ground truth for every mechanism: each module's obligations in prose beside its types, with a conformance suite. Where a doc and a contract disagree, the contract is right.
- [The event log](event-log.md): the format of the events, how it changes, and how older events are read
- [Decisions](decisions.md): design choices, the alternatives considered, and why they were rejected

## History

- [How we got here](history/README.md): the initial design and the core redesign, with the docs of each stage
